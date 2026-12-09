/* Token Radar model, run twice: main.ts requires it to write board.json, the page loads it to rebuild
 * the same board, so every number on screen has this code behind it. Implied value, the rank:
 *   launch TVL  = TVL x carry      carry = (1 + change_7d / 100)^2 within 0.6..1.8: this week's growth for two more weeks
 *   if launched = e^a x launchTVL^b   Huber fit of ln(market cap) on ln(TVL) over the snapshot's trading peers
 *                 (x a category premium only if it lowers the held-out error; tested every run)
 *   odds        = logistic fit of "records a token"; each candidate term (TVL, days listed, chains,
 *                 no listing date, 7-day growth, category) is kept only if it lifts the held-out AUC
 *   implied     = if launched x odds, so TVL, 7-day growth and time listed with no token all enter through fits
 * Every run tests the curve against one flat multiple (5-fold and walk-forward) and the odds (held-out AUC,
 * Brier), and refits both on bootstrap draws for rank ranges. No protocol is named; exchanges are set aside by name. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RadarModel = api;
})(this, function () {
  'use strict';
  const DAY = 86400000;
  const SHRINK = 4;            // pseudo-peers pulling a category's premium toward zero
  const USER_SHARE = 0.10;     // share of launch value assumed to reach depositors, pro rata to TVL
  const HOURLY = 25;           // the farmer's time, in dollars an hour, that a plan must pay for
  const SET_ASIDE_CATEGORIES = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
  const VERSIONED = /\s(?:v|V)?\d+(?:\.\d+)?$/;
  const PRODUCT_WORD = /\b(?:wrapped|staked|staking)\b/i;
  // Rough cost of one transaction in US dollars, by chain. Unknown chains get 0.25.
  const GAS = { Ethereum: 4, Bitcoin: 3, Tron: 1, Binance: 0.1, Avalanche: 0.05, Polygon: 0.02, Solana: 0.01, Sui: 0.01,
    Aptos: 0.01, Stellar: 0.01, Monad: 0.02, 'Hyperliquid L1': 0.05, Base: 0.05, Arbitrum: 0.05, Optimism: 0.05,
    'OP Mainnet': 0.05, Ink: 0.05, Unichain: 0.05, Linea: 0.05, Scroll: 0.05, 'zkSync Era': 0.05, Blast: 0.05,
    Mantle: 0.05, Katana: 0.05, Plasma: 0.02, Sonic: 0.02, TON: 0.05, Flare: 0.05 };
  const FAMILIES = [
    ['vault', /curator|allocator|yield|liquidity manager|options vault|basis|farm|index/],
    ['lending', /lend|cdp/],
    ['dex', /dex|otc/],
    ['bet', /prediction/], ['trade', /deriv|perp/],
    ['rwa', /rwa|stable|cedefi/],
    ['pay', /payment|card/],
    ['btc', /btc/],
    ['stake', /stak/],
    ['chain', /^chain$/],
  ];

  const finite = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const usd = (v) => (v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : v > 0 && v < 10 ? '$' + v.toFixed(2) : '$' + Math.round(v).toLocaleString('en-US'));
  const median = (v) => { const s = [...v].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  function ageDays(asOf, listedAt) {
    if (!listedAt) return null;
    const d = (Date.parse(asOf + 'T00:00:00Z') - Date.parse(listedAt + 'T00:00:00Z')) / DAY;
    return Number.isFinite(d) ? Math.max(0, Math.floor(d)) : null;
  }

  /** trading: a market cap above zero; recorded: a CoinGecko id or symbol but no market cap; none: neither. */
  function tokenStatus(p) {
    if (finite(p.mcap_usd, 0) > 0) return 'trading';
    if (p.gecko_id !== null || p.symbol !== null) return 'recorded';
    return 'none';
  }

  /** The house watchlist's own exclusions, applied at every TVL: why a tokenless protocol is not ranked. */
  function setAsideReason(p) {
    if (SET_ASIDE_CATEGORIES.includes(p.category)) return p.category === 'CEX' ? 'Exchange (CEX)' : 'Staked or bridged product (' + p.category + ')';
    if (VERSIONED.test(p.name)) return 'Versioned deployment of another protocol';
    if (PRODUCT_WORD.test(p.name)) return 'Wrapped or staked product by name';
    if (EXCHANGES.some((x) => p.name.startsWith(x))) return 'Exchange product by name';
    return null;
  }

  function family(category) {
    const c = (category || '').toLowerCase();
    for (const [name, re] of FAMILIES) if (re.test(c)) return name;
    return 'other';
  }

  /** Huber regression of ys on xs by reweighted least squares: a peer far off the line counts less. */
  function huberLine(xs, ys) {
    let w = xs.map(() => 1), a = 0, b = 0;
    for (let it = 0; it < 40; it++) {
      let sw = 0, sx = 0, sy = 0, sxy = 0, sxx = 0;
      for (let i = 0; i < xs.length; i++) { sw += w[i]; sx += w[i] * xs[i]; sy += w[i] * ys[i]; }
      const mx = sx / sw, my = sy / sw;
      for (let i = 0; i < xs.length; i++) { sxy += w[i] * (xs[i] - mx) * (ys[i] - my); sxx += w[i] * (xs[i] - mx) ** 2; }
      b = sxy / sxx; a = my - b * mx;
      const abs = xs.map((x, i) => Math.abs(ys[i] - a - b * x));
      const c = 1.345 * 1.4826 * (median(abs) || 1);
      w = abs.map((r) => (r <= c ? 1 : c / r));
    }
    return { a, b };
  }

  /** The size curve and each category's shrunk residual, from one set of trading peers. */
  function fitModel(peers) {
    const xs = peers.map((p) => Math.log(p.tvl_usd)), ys = peers.map((p) => Math.log(p.mcap_usd));
    const { a, b } = huberLine(xs, ys);
    const byCat = {};
    peers.forEach((p, i) => {
      const c = byCat[p.category] || (byCat[p.category] = { n: 0, sum: 0 });
      c.n++; c.sum += ys[i] - a - b * xs[i];
    });
    for (const c of Object.values(byCat)) c.premium = Math.max(-1, Math.min(1, (c.n / (c.n + SHRINK)) * (c.sum / c.n)));
    return { a, b, byCat, xs, ys };
  }
  const catPremium = (m, category, use) => (use && m.byCat[category] ? m.byCat[category].premium : 0);
  const logFair = (m, p) => m.a + m.b * Math.log(p.tvl_usd) + catPremium(m, p.category, true);

  /** 5-fold held-out error (e^median|log error|) of a flat multiple, the curve, and curve plus category. */
  function crossValidate(peers) {
    const e = { flat: [], size: [], full: [], resSize: [], resFull: [] };
    for (let k = 0; k < 5; k++) {
      const train = peers.filter((_, i) => i % 5 !== k), m = fitModel(train);
      const flat = median(train.map((p) => Math.log(p.mcap_usd / p.tvl_usd)));
      for (const p of peers.filter((_, i) => i % 5 === k)) {
        const y = Math.log(p.mcap_usd), x = Math.log(p.tvl_usd);
        e.flat.push(Math.abs(y - x - flat)); e.size.push(Math.abs(y - m.a - m.b * x)); e.full.push(Math.abs(y - logFair(m, p)));
        e.resSize.push(y - m.a - m.b * x); e.resFull.push(y - logFair(m, p));   // signed, for the value band
      }
    }
    return { flat: Math.exp(median(e.flat)), size: Math.exp(median(e.size)), full: Math.exp(median(e.full)), resSize: e.resSize, resFull: e.resFull };
  }

  /** Candidate odds terms; fitOdds keeps each only if dropping it lowers the held-out AUC. */
  const ODDS_TERMS = ['TVL', 'days listed', 'chains', 'no listing date', '7-day growth', 'category'];
  const oddsRow = (p, days, keep, cats) => [1, Math.log(p.tvl_usd), Math.log(1 + (days === null ? 365 : days) / 30), Math.log(Math.max(1, p.chains.length)),
    days === null ? 1 : 0, Math.tanh(finite(p.change_7d, 0) / 20), cats[p.category] ?? cats._].filter((_, k) => !k || keep[k - 1]);
  const sigmoid = (z) => 1 / (1 + Math.exp(-z));
  const dot = (u, v) => u.reduce((s, x, i) => s + x * v[i], 0);

  /** Logistic regression by Newton steps: the chance a protocol of this size and age records a token. */
  function logistic(X, y) {
    let beta = X[0].map(() => 0);
    for (let it = 0; it < 30; it++) {
      const H = X[0].map(() => X[0].map(() => 0)), g = X[0].map(() => 0);
      X.forEach((row, i) => {
        const p = sigmoid(dot(row, beta)), w = p * (1 - p);
        for (let a = 0; a < row.length; a++) { g[a] += (y[i] - p) * row[a]; for (let b = 0; b < row.length; b++) H[a][b] += w * row[a] * row[b]; }
      });
      H.forEach((row, a) => { row[a] += 1e-3; });
      beta = beta.map((v, i) => v + solve(H, g)[i]);
    }
    return beta;
  }
  /** Area under the ROC curve: how often a protocol with a token scores above one without. */
  function auc(scores, labels) {
    let hit = 0, pairs = 0;
    scores.forEach((s, i) => { if (!labels[i]) return; scores.forEach((t, j) => { if (labels[j]) return; pairs++; hit += s > t ? 1 : s === t ? 0.5 : 0; }); });
    return pairs ? hit / pairs : 0.5;
  }
  /** Fitted on every protocol the watchlist rule admits (exchanges and staked or bridged products left out). */
  function fitOdds(protocols, asOf) {
    const U = protocols.filter((p) => p.tvl_usd > 0 && setAsideReason(p) === null);
    const y = U.map((p) => (tokenStatus(p) === 'none' ? 0 : 1)), days = U.map((p) => ageDays(asOf, p.listed_at));
    // Held out in 5 folds; the category term's rates come from each fold's training rows only.
    const heldOut = (keep) => {
      const held = [], lab = [];
      for (let k = 0; k < 5; k++) {
        const ty = y.filter((_, i) => i % 5 !== k), cats = catRates(U.filter((_, i) => i % 5 !== k), ty);
        const b = logistic(U.map((p, i) => oddsRow(p, days[i], keep, cats)).filter((_, i) => i % 5 !== k), ty);
        U.forEach((p, i) => { if (i % 5 === k) { held.push(dot(oddsRow(p, days[i], keep, cats), b)); lab.push(y[i]); } });
      }
      return { auc: auc(held, lab), brier: held.reduce((s, z, i) => s + (sigmoid(z) - lab[i]) ** 2, 0) / held.length };
    };
    const all = heldOut(ODDS_TERMS.map(() => true));
    const terms = ODDS_TERMS.map((name, j) => { const without = heldOut(ODDS_TERMS.map((_, k) => k !== j)).auc; return { name, without, kept: without < all.auc - 0.001 }; });
    const keep = terms.map((t) => t.kept), fin = heldOut(keep), share = y.filter(Boolean).length / y.length;
    const cats = catRates(U, y), X = U.map((p, i) => oddsRow(p, days[i], keep, cats));
    return { beta: logistic(X, y), keep, cats, terms, full: all.auc, X, y, n: U.length, withToken: y.filter(Boolean).length, auc: fin.auc, brier: fin.brier, base: share * (1 - share),
      noDate: [y.filter((t, i) => t && days[i] === null).length, days.filter((d) => d === null).length] };
  }
  /** Each category's token rate in `rows`, pulled toward the overall rate by two pseudo-protocols, as log-odds. */
  function catRates(rows, ys) {
    const base = ys.reduce((s, v) => s + v, 0) / ys.length, c = {}, out = { _: Math.log(base / (1 - base)) };
    rows.forEach((p, i) => { const e = c[p.category] || (c[p.category] = [0, 0]); e[0] += ys[i]; e[1]++; });
    for (const [k, [t, n]] of Object.entries(c)) { const r = (t + 2 * base) / (n + 2); out[k] = Math.log(r / (1 - r)); }
    return out;
  }

  /** Each row's rank range over 100 bootstrap refits of both the curve and the odds: the middle 90 draws. */
  function rankRanges(rows, fit) {
    let seed = 20261114;
    const next = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
    const draw = (n) => Array.from({ length: n }, () => Math.floor(next() * n));
    const ranks = rows.map(() => []), O = fit.odds;
    for (let d = 0; d < 100; d++) {
      const m = fitModel(draw(fit.n).map((i) => fit.peers[i]));
      const pick = draw(O.X.length), beta = logistic(pick.map((i) => O.X[i]), pick.map((i) => O.y[i]));
      rows.map((r, i) => ({ i, v: logIfLaunched(m, r.p, r.iv.launchTvl, fit.useCategory) + Math.log(sigmoid(dot(oddsRow(r.p, r.iv.days, O.keep, O.cats), beta))) }))
        .sort((u, v) => v.v - u.v || u.i - v.i).forEach((x, k) => ranks[x.i].push(k + 1));
    }
    rows.forEach((r, i) => { const s = ranks[i].sort((u, v) => u - v); r.rankLow = s[5]; r.rankHigh = s[94]; });   // draws 6 to 95 of 100 sorted: 90 of them
  }

  /** Peers, the fitted curve, its held-out test and the odds model, all from the snapshot. */
  function fitPeers(protocols, asOf) {
    const peers = protocols.filter((p) => tokenStatus(p) === 'trading' && p.tvl_usd > 0 && p.category !== 'CEX');
    const m = fitModel(peers);
    const resid = m.ys.map((y, i) => y - m.a - m.b * m.xs[i]);
    const n = peers.length;
    const my = m.ys.reduce((s, y) => s + y, 0) / n;
    const r2 = 1 - resid.reduce((s, r) => s + r * r, 0) / m.ys.reduce((s, y) => s + (y - my) ** 2, 0);
    for (const c of Object.values(m.byCat)) c.peers = [];
    peers.forEach((p) => m.byCat[p.category].peers.push({ slug: p.slug, name: p.name, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, multiple: p.mcap_usd / p.tvl_usd }));
    for (const c of Object.values(m.byCat)) c.peers.sort((u, v) => v.tvl_usd - u.tvl_usd);
    const cv = crossValidate(peers);
    // The value band: the middle half of held-out (5-fold) errors of the curve in use.
    const held = [...(cv.full < cv.size ? cv.resFull : cv.resSize)].sort((u, v) => u - v), hq = (f) => held[Math.round(f * (held.length - 1))];
    return { a: m.a, b: m.b, byCat: m.byCat, n, r2, low: hq(0.25), high: hq(0.75), peers, cv, wf: walkForward(peers), useCategory: cv.full < cv.size, odds: fitOdds(protocols, asOf) };
  }

  /** Walk-forward: fit on the 60% of dated peers DefiLlama listed first, test on the newer 40%. */
  function walkForward(peers) {
    const dated = peers.filter((p) => p.listed_at).sort((u, v) => (u.listed_at < v.listed_at ? -1 : 1));
    const cut = Math.floor(dated.length * 0.6), old = dated.slice(0, cut), m = fitModel(old);
    const flat = median(old.map((p) => Math.log(p.mcap_usd / p.tvl_usd)));
    const err = (f) => Math.exp(median(dated.slice(cut).map((p) => Math.abs(Math.log(p.mcap_usd) - f(Math.log(p.tvl_usd))))));
    return { size: err((x) => m.a + m.b * x), flat: err((x) => x + flat), train: cut, test: dated.length - cut, split: dated[cut].listed_at };
  }

  /** This week's TVL growth compounded for two more weeks: the TVL a launch would meet. */
  const carry = (change7d) => Math.min(1.8, Math.max(0.6, (1 + finite(change7d, 0) / 100) ** 2));
  /** ln of the value if the token launched: the fitted curve read at the launch TVL, plus any category premium. */
  const logIfLaunched = (m, p, launchTvl, use) => m.a + m.b * Math.log(launchTvl) + catPremium(m, p.category, use);

  /** Implied value = value if it launches x the fitted odds that a protocol like it records a token. */
  function impliedValue(p, fit, asOf) {
    const days = ageDays(asOf, p.listed_at), c = carry(p.change_7d), launchTvl = p.tvl_usd * c;
    const premium = Math.exp(catPremium(fit, p.category, fit.useCategory));
    const ifLaunched = Math.exp(logIfLaunched(fit, p, launchTvl, fit.useCategory));
    const odds = sigmoid(dot(oddsRow(p, days, fit.odds.keep, fit.odds.cats), fit.odds.beta));
    const value = Math.max(1, Math.round(ifLaunched * odds));
    const cat = fit.byCat[p.category];
    return { days, carry: c, launchTvl, premium, ifLaunched, odds, value, low: Math.round(value * Math.exp(fit.low)), high: Math.round(value * Math.exp(fit.high)), peers: cat ? cat.n : 0 };
  }

  /** The cheapest of the first three chains listed (DefiLlama lists the largest deployments first). */
  function farmChain(chains) {
    let best = chains[0] || 'its main chain';
    for (const c of chains.slice(0, 3)) if (finite(GAS[c], 0.25) < finite(GAS[best], 0.25)) best = c;
    return best;
  }

  // Per family: the entry action, the weekly action, the asset, and the risk to size against.
  const ACTIONS = {
    vault: (n, s, c) => ['Deposit ' + s + ' of USDC into ' + n + "'s largest USDC vault on " + c + ' and keep the vault shares in this wallet', 'top up the vault by a small amount', 'USDC', 'Curator vaults can queue withdrawals for days, so keep the gas money and any buffer outside the vault'],
    lending: (n, s, c) => ['Supply ' + s + ' of USDC to ' + n + ' on ' + c + ', then borrow a small amount of another asset (under 25% of the supply) so the wallet shows both sides', 'repay or extend the borrow once', 'USDC', 'At 25% loan-to-value the borrowed asset must rise about 3x before liquidation; repay the borrow before you withdraw'],
    dex: (n, s, c) => ['Add ' + s + ' to a stablecoin pair on ' + n + ' (' + c + ') to keep price risk low, then make one swap through its router', 'make one swap through ' + n + "'s router", 'USDC', 'A stable pair loses little to impermanent loss unless a coin leaves its peg; exit if either side trades under $0.99'],
    bet: (n, s, c) => ['Deposit ' + s + ' of USDC on ' + n + ' (' + c + ') and buy shares in two or three liquid markets with a tenth of it', 'make one small trade or redeem a settled market', 'USDC', 'Shares can resolve to zero and some lock until the market settles, so size them as a loss you accept'],
    trade: (n, s, c) => ['Deposit ' + s + ' of USDC as margin on ' + n + ' (' + c + ') and open one position at 1x leverage using under 10% of the margin', 'open and close one small position', 'USDC', 'An open position pays funding of roughly 0.01% to 0.1% a day, so close each one the same day and keep the rest of the margin idle'],
    rwa: (n, s, c) => ['Mint or buy ' + s + ' of ' + n + "'s yield asset on " + c + ' and hold it in this wallet; moving it through an exchange can break eligibility', 'claim or compound the yield once', 'USDC', 'Check the redemption window and any identity check before minting: some yield assets redeem only weekly'],
    btc: (n, s, c) => ['Deposit ' + s + ' of BTC (or its wrapped form on ' + c + ') into ' + n + ' and keep the receipt token in this wallet', 'check the receipt token is still accruing', 'BTC', 'Wrapped BTC adds a custodian or bridge on top of the protocol, so farm only BTC you would hold anyway'],
    stake: (n, s, c) => ['Stake ' + s + ' of the staking asset through ' + n + ' on ' + c + ' and keep the receipt token in this wallet', 'check the stake is still active', 'the staking asset', 'Unstaking can take days or weeks, so stake only what you will not need back early'],
    pay: (n, s, c) => ['Fund a ' + n + ' account or wallet on ' + c + ' with ' + s + ' of USDC and send two small payments through it', 'send one small payment', 'USDC', 'Payment rails hold balances with a custodian or in channels, so keep in it only what you would spend'],
    chain: (n, s, c) => ['Bridge ' + s + ' to ' + n + ' through its canonical bridge and use two of its native apps (one swap, one deposit)', 'make one transaction on a native app', 'USDC', 'Withdrawing over a canonical bridge can take hours or days, so start the exit early'],
    other: (n, s, c) => ['Deposit ' + s + ' of USDC into ' + n + ' on ' + c + ' and keep the position open', 'make one deposit or claim', 'USDC', 'Read its docs for lockups or withdrawal fees before depositing'],
  };

  /** A farm plan from the protocol's own record and the model: chain, size, gas, hours and what it pays an hour.
   *  `o` holds the snapshot day (day 0 of every timeline) and the two assumptions a reader may change in
   *  the page: the user share and the hourly rate. */
  function farmPlan(p, iv, o) {
    const USER_SHARE = o.userShare, HOURLY = o.hourly;
    const fam = family(p.category);
    const chain = farmChain(p.chains);
    const gasTx = finite(GAS[chain], 0.25);
    const firstGas = finite(GAS[p.chains[0]], 0.25);
    // Older protocols get a shorter hold only when the fitted days-listed coefficient says odds rise with age.
    const ageUp = (o.ageBeta || 0) > 0;
    const hold = iv.days === null || !ageUp ? 45 : iv.days < 180 ? 60 : iv.days < 365 ? 45 : 30;
    const weeks = Math.floor(hold / 7);   // weekly actions all fall before the exit day
    const split = finite(p.change_7d, 0) <= -5;   // two halves: one more approve and deposit
    const txs = 4 + weeks + (split ? 2 : 0);
    const gas = gasTx * txs, bridge = chain === 'Ethereum' ? 4 : 2, cost = gas + bridge;   // cash the plan spends besides capital
    const hours = (2 + 5 + 10 + 2 + (split ? 25 : 15) + weeks * 10 + Math.floor(hold / 14) * 5 + 15) / 60;   // the timeline's minutes, step by step
    const per1k = (iv.ifLaunched * USER_SHARE * 1000) / p.tvl_usd;   // if the token launches
    const exp1k = (iv.value * USER_SHARE * 1000) / p.tvl_usd;        // at the implied (odds-weighted) value
    const breakEven = (cost / exp1k) * 1000;
    const need = ((HOURLY * hours + cost) / exp1k) * 1000;        // capital that pays HOURLY an hour after gas and bridging
    const capital = Math.min(25000, Math.max(1000, Math.ceil(need / 250) * 250));   // rounded up, so it covers need
    const ev = (exp1k * capital) / 1000;
    const perHour = (ev - cost) / hours;
    const verdict = need <= 5000 ? 'Farm' : need <= 25000 ? 'Size up' : 'Watch';
    const why = verdict === 'Watch' ? 'it would take ' + usd(need) + ' to pay $' + HOURLY + ' an hour, so enter only with funds already on ' + chain
      : verdict === 'Size up' ? 'it needs ' + usd(capital) + ', more than the $5,000 a small wallet holds' : 'a ' + usd(capital) + ' deposit is enough, within a small wallet';
    const boostApr = (exp1k / 10) * (365 / hold);
    // On Bitcoin the asset is BTC, whatever the family's usual stablecoin.
    const [action, weekly, asset, risk] = ACTIONS[fam](p.name, usd(capital), chain).map((t) => (chain === 'Bitcoin' ? t.replace(/USDC/g, 'BTC') : t));
    const route = chain === p.chains[0] || p.chains.length < 2
      ? 'Get ' + usd(capital) + ' of ' + asset + ' onto ' + chain + (p.chains.length > 1 ? ' (the cheapest of its first ' + Math.min(3, p.chains.length) + ' listed chains)' : '') + ', straight from an exchange that withdraws there or over a bridge'
      : 'Farm on ' + chain + ', not ' + p.chains[0] + ': ' + p.name + ' runs on both and a transaction costs about $' + gasTx + ' here against $' + firstGas + ' there. Move ' + usd(capital) + ' of ' + asset + ' to ' + chain;
    const trend = finite(p.change_7d, 0);
    const entry = trend <= -5 ? 'TVL fell ' + Math.abs(trend).toFixed(1) + '% this week, so enter in two halves a week apart'
      : trend >= 5 ? 'TVL grew ' + trend.toFixed(1) + '% this week, so enter now while the pool is still small'
      : 'TVL held steady this week, so one entry is enough';
    // Calendar dates counted from the snapshot day, which is day 0 of every plan.
    const on = (n) => { const d = new Date(Date.parse(o.asOf + 'T00:00:00Z') + n * DAY); return 'JanFebMarAprMayJunJulAugSepOctNovDec'.substr(d.getUTCMonth() * 3, 3) + ' ' + d.getUTCDate(); };
    // A dated timeline: each step's day, cash besides capital (usd) and minutes (min).
    const steps = [
      { day: on(0) + ', first', text: 'Check the economics: at ' + usd(iv.value) + ' implied value (' + usd(iv.ifLaunched) + ' if it launches, at ' + Math.round(iv.odds * 100) + '% odds) and a ' + USER_SHARE * 100 + '% user share, each $1,000 held is worth ' + usd(exp1k) + ' expected (' + usd(per1k) + ' if it launches), so ' + usd(capital) + ' over ' + Math.round(hours * 60) + ' minutes of work earns about ' + usd(ev) + ', ' + usd(Math.max(0, perHour)) + ' an hour after ' + usd(cost) + ' of gas and bridging. Verdict ' + verdict + ': ' + why, cost: 'nothing; the break-even deposit is ' + usd(breakEven), time: '2 minutes', usd: 0, min: 2 },
      { day: on(0), text: 'Open a fresh wallet for ' + p.name + ' and fund it with only this plan: ' + usd(capital) + ' plus about ' + usd(gas) + ' of gas for ' + txs + ' transactions', cost: 'nothing to create', time: '5 minutes', usd: 0, min: 5 },
      { day: on(0), text: route, cost: 'about $' + bridge + ' if bridged, as counted here; nothing when an exchange withdraws there directly', time: '10 minutes', usd: bridge, min: 10 },
      { day: on(0) + ', before depositing', text: risk + '. Then, each week, exit early if ' + p.name + "'s TVL falls below " + usd(p.tvl_usd * 0.75) + ' (a quarter under today) or it pauses withdrawals', cost: 'nothing; an early exit costs the last step\'s gas', time: '2 minutes now, then part of the weekly 10 minutes', usd: 0, min: 2 },
      { day: split ? on(0) + ' and ' + on(7) : on(0), text: action + '; ' + entry, cost: usd(capital) + ' deposited and about ' + usd(gasTx * (split ? 4 : 2)) + ' of gas', time: split ? '15 minutes, then 10' : '15 minutes', usd: gasTx * (split ? 4 : 2), min: split ? 25 : 15 },
      { day: on(7) + ' to ' + on(weeks * 7), text: 'Once a week for ' + weeks + ' weeks, ' + weekly + ' so the wallet shows activity in every weekly snapshot', cost: 'about ' + usd(gasTx * weeks) + ' of gas in all', time: '10 minutes a week', usd: gasTx * weeks, min: weeks * 10 },
      { day: on(0) + ' to ' + on(hold), text: 'Keep the position for ' + hold + ' days' + (iv.days === null ? ' (listing date unknown, so a middle-length hold)' : !ageUp ? ' (a middle-length hold: in this fit the odds do not rise with days listed)' : ' (' + (hold === 30 ? 'a short' : hold === 45 ? 'a middle-length' : 'a long') + ' hold: ' + p.name + ' has gone ' + iv.days + ' days on DefiLlama with no token, and the fitted days-listed coefficient is +' + o.ageBeta.toFixed(2) + ', so odds rise with age)') + '; every two weeks note the points or rewards balance on its own site, and claim only from links it publishes', cost: 'the capital stays deployed; never pay a fee to claim', time: '5 minutes a fortnight', usd: 0, min: Math.floor(hold / 14) * 5 },
      { day: on(hold), text: 'Exit by withdrawing to the same wallet and back to ' + asset + '; keep a log of every transaction with dates for taxes and for a later claim', cost: 'about ' + usd(gasTx * 2) + ' of gas', time: '15 minutes', usd: gasTx * 2, min: 15 },
    ];
    // What the plan nets after gas and bridging if the token launches, across the band.
    const scenarios = [iv.low, iv.value, iv.high].map((v) => (per1k * capital * v) / iv.value / 1000 - cost);
    return { family: fam, chain, gasTx, hold, weeks, txs, gas, hours, per1k, exp1k, boostApr, breakEven, need, capital, ev, perHour, verdict, why, steps, scenarios };
  }

  /** A step as one board.json string (action, cost, time); stepText caps it at 600 characters. */
  const stepFull = (s) => s.text + '. Cost: ' + s.cost + '. Time: ' + s.time + '.';
  function stepText(s) {
    const t = stepFull(s);
    return t.length > 600 ? t.slice(0, 597) + '...' : t;
  }

  /** The whole radar from the snapshot: ranked rows, trading peers, recorded tokens and the set-aside list. */
  function buildRadar(snap, opts) {
    const o = { userShare: USER_SHARE, hourly: HOURLY, asOf: snap.as_of, ...opts };
    const fit = fitPeers(snap.protocols, snap.as_of);
    o.ageBeta = fit.odds.keep[1] ? fit.odds.beta[1 + (fit.odds.keep[0] ? 1 : 0)] : 0;   // the days-listed term's coefficient, if kept
    const watch = new Set(snap.watchlist);
    const rows = [], trading = [], recorded = [], aside = [];
    for (const p of snap.protocols) {
      const status = tokenStatus(p);
      if (status === 'trading') { trading.push(p); continue; }
      if (status === 'recorded') { recorded.push(p); continue; }
      const reason = watch.has(p.slug) ? null : setAsideReason(p);
      if (reason) { aside.push({ p, reason }); continue; }
      const iv = impliedValue(p, fit, snap.as_of);
      rows.push({ p, iv, plan: farmPlan(p, iv, o), watch: watch.has(p.slug), above: p.tvl_usd >= snap.floor_usd });
    }
    rows.sort((u, v) => v.iv.value - u.iv.value || (u.p.slug < v.p.slug ? -1 : 1));
    rows.forEach((r, i) => { r.rank = i + 1; });
    rankRanges(rows, fit);
    return { as_of: snap.as_of, source: snap.source, floor: snap.floor_usd, total: snap.protocols.length, watchlist: snap.watchlist.length, fit, rows, trading, recorded, aside, userShare: o.userShare, hourly: o.hourly, defaults: { userShare: USER_SHARE, hourly: HOURLY } };
  }

  /** FNV-1a over every row's rank, slug, value, rank range and farm steps; the page compares it with main.ts's. */
  function checksum(radar) {
    let h = 0x811c9dc5;
    const s = radar.rows.map((r) => [r.rank, r.p.slug, r.iv.value, r.rankLow, r.rankHigh, ...r.plan.steps.map(stepText)].join(':')).join('|');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  // The API (solve, below, is hoisted).
  return { buildRadar, checksum, stepText, stepFull, usd };

  /** Solves A x = g by Gaussian elimination with partial pivoting (A is small and square). */
  function solve(A, g) {
    const n = g.length, M = A.map((row, i) => [...row, g[i]]);
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      [M[c], M[piv]] = [M[piv], M[c]];
      for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
    return x;
  }

});
