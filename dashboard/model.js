/* Token Radar model, run twice: main.ts writes board.json with it and the page rebuilds the same board.
 *   if launched = Huber fit of ln(market cap) over the trading peers, on the value terms that pass two held-out tests
 *   odds        = logistic fit of "records a token", on the odds terms that pass the same two tests
 *   implied     = if launched x odds; its bands are quantiles of held-out errors, checked on peers they were built without
 * A term stays only if it lowers the error both 5-fold and walk-forward (fit on the peers DefiLlama listed first, test
 * on the newer); each list ends with a placebo. Bootstrap refits give rank ranges. No protocol is named; exchanges
 * are set aside by name, as the watchlist rule says. */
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
  const TBILL = 0.04;          // what the deposit would earn a year in T-bills instead: a cost every plan must also cover
  const SET_ASIDE_CATEGORIES = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
  const VERSIONED = /\s(?:[vV]\d+(?:\.\d+)*|\d+\.\d+)$/;   // V2, v3.1 or 2.0; a bare number is a name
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

  /** Huber regression by reweighted least squares: a peer far off the fit counts less. */
  function huber(X, y) {
    let w = y.map(() => 1), b;
    for (let it = 0; it < 40; it++) {
      const A = X[0].map(() => X[0].map(() => 0)), g = X[0].map(() => 0);
      X.forEach((r, i) => r.forEach((u, a) => { g[a] += w[i] * u * y[i]; r.forEach((v, c) => { A[a][c] += w[i] * u * v; }); }));
      A.forEach((r, a) => { r[a] += 1e-6; });
      b = solve(A, g);
      const abs = X.map((r, i) => Math.abs(y[i] - dot(r, b))), c = 1.345 * 1.4826 * (median(abs) || 1);
      w = abs.map((e) => (e <= c ? 1 : c / e));
    }
    return b;
  }

  /** Value terms, tried in this order on top of a flat multiple of TVL; category enters as a shrunk premium. */
  const VALUE_TERMS = ['size curve (TVL)', '7-day growth', 'category', 'days listed', 'chain count', 'placebo noise'];
  const noise = (slug) => { let h = 7; for (const c of slug) h = (h * 131 + c.charCodeAt(0)) % 100003; return h / 100003 - 0.5; };
  const growth = (p) => Math.max(-1, Math.min(1, finite(p.change_7d, 0) / 100));   // the 7-day change as a fraction, within ±100%
  const vCols = (p, asOf, keep) => [1, Math.log(p.tvl_usd), growth(p), 0, Math.log(1 + (ageDays(asOf, p.listed_at) ?? 365) / 30),
    Math.log(Math.max(1, p.chains.length)), noise(p.slug)].filter((_, k) => !k || (k !== 3 && keep[k - 1]));
  /** One value fit: ln market cap on the kept columns (TVL's slope held at 1 until the size curve is in), then each category's shrunk residual. */
  function fitValue(peers, keep, asOf) {
    const X = peers.map((p) => vCols(p, asOf, keep)), y = peers.map((p) => Math.log(p.mcap_usd) - (keep[0] ? 0 : Math.log(p.tvl_usd)));
    const b = huber(X, y), byCat = {};
    peers.forEach((p, i) => { const c = byCat[p.category] || (byCat[p.category] = { n: 0, sum: 0 }); c.n++; c.sum += y[i] - dot(X[i], b); });
    for (const c of Object.values(byCat)) c.premium = keep[2] ? Math.max(-1, Math.min(1, (c.n / (c.n + SHRINK)) * (c.sum / c.n))) : 0;
    return { b, byCat, keep };
  }
  /** ln value if launched under one value fit. */
  const lnCap = (m, p, asOf) => dot(vCols(p, asOf, m.keep), m.b) + (m.keep[0] ? 0 : Math.log(p.tvl_usd)) + (m.byCat[p.category] ? m.byCat[p.category].premium : 0);
  /** Signed errors in ln market cap: every peer held out once in 5 folds, or, given `test`, newer peers after a fit on `peers`. */
  function errors(peers, keep, asOf, test) {
    if (test) { const m = fitValue(peers, keep, asOf); return test.map((p) => Math.log(p.mcap_usd) - lnCap(m, p, asOf)); }
    const e = [];
    for (let k = 0; k < 5; k++) { const m = fitValue(peers.filter((_, i) => i % 5 !== k), keep, asOf); peers.forEach((p, i) => { if (i % 5 === k) e[i] = Math.log(p.mcap_usd) - lnCap(m, p, asOf); }); }
    return e;
  }
  const miss = (e) => Math.exp(median(e.map(Math.abs)));
  const quant = (v, f) => [...v].sort((x, y) => x - y)[Math.round(f * (v.length - 1))];
  const BANDS = [[0.25, 0.75], [0.1, 0.9]];   // printed as 50% and 80% bands
  const inside = (band, e) => BANDS.map(([lo, hi]) => e.filter((x) => x >= quant(band, lo) && x <= quant(band, hi)).length);
  /** The walk-forward split: the dated 60% DefiLlama listed first, and the newer 40%. */
  function split(rows) {
    const d = rows.filter((p) => p.listed_at).sort((u, v) => (u.listed_at < v.listed_at ? -1 : u.listed_at > v.listed_at ? 1 : u.slug < v.slug ? -1 : 1)), cut = Math.floor(d.length * 0.6);
    return [d.slice(0, cut), d.slice(cut)];
  }

  /** Peers, the value terms that pass both tests, the bands and how honest they are, and the odds model. */
  function fitPeers(protocols, asOf) {
    const peers = protocols.filter((p) => tokenStatus(p) === 'trading' && p.tvl_usd > 0 && p.category !== 'CEX');
    const [old, neu] = split(peers);
    const test = (keep) => ({ cv: miss(errors(peers, keep, asOf)), wf: miss(errors(old, keep, asOf, neu)) });
    let keep = VALUE_TERMS.map(() => false), best = test(keep);
    const terms = [{ name: 'flat multiple of TVL', ...best }];
    VALUE_TERMS.forEach((name, j) => {
      const k = keep.map((v, i) => v || i === j), t = test(k), kept = t.cv < best.cv && t.wf < best.wf;
      terms.push({ name, ...t, kept });
      if (kept) { keep = k; best = t; }
    });
    // Bands: quantiles of the chosen fit's 5-fold errors. Their honesty: each checked on peers its band was built without.
    const q = [0.1, 0.25, 0.75, 0.9].map((f) => quant(errors(peers, keep, asOf), f)), cvIn = [0, 0];
    for (let k = 0; k < 5; k++) {
      const tr = peers.filter((_, i) => i % 5 !== k);
      inside(errors(tr, keep, asOf), errors(tr, keep, asOf, peers.filter((_, i) => i % 5 === k))).forEach((n, b) => { cvIn[b] += n; });
    }
    const wfIn = inside(errors(old, keep, asOf), errors(old, keep, asOf, neu)), value = fitValue(peers, keep, asOf);
    for (const c of Object.values(value.byCat)) c.peers = [];
    peers.forEach((p) => value.byCat[p.category].peers.push({ name: p.name, tvl: p.tvl_usd, multiple: p.mcap_usd / p.tvl_usd }));
    for (const c of Object.values(value.byCat)) c.peers.sort((u, v) => v.tvl - u.tvl);
    return { asOf, value, keep, terms, best, q, honest: BANDS.map((_, b) => ({ cv: cvIn[b] / peers.length, wf: wfIn[b] / neu.length })),
      n: peers.length, old: old.length, neu: neu.length, split: neu[0].listed_at, peers, odds: fitOdds(protocols, asOf) };
  }

  /** Odds terms, added in this order on top of the base rate; no-token age carries a flag for an unknown listing day. */
  const ODDS_TERMS = ['TVL', 'no-token age', '7-day growth', 'category', 'chain count', 'placebo noise'];
  const oddsRow = (p, days, keep, cats) => [[1], [Math.log(p.tvl_usd)], [Math.log(1 + (days ?? 365) / 30), days === null ? 1 : 0], [growth(p)],
    [cats[p.category] ?? cats._], [Math.log(Math.max(1, p.chains.length))], [noise(p.slug)]].filter((_, k) => !k || keep[k - 1]).flat();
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
  /** Fitted on every protocol the set-aside rule admits; a term stays only if it lowers the Brier score 5-fold and walk-forward. */
  function fitOdds(protocols, asOf) {
    const U = protocols.filter((p) => p.tvl_usd > 0 && setAsideReason(p) === null);
    const lab = (p) => (tokenStatus(p) === 'none' ? 0 : 1), days = (p) => ageDays(asOf, p.listed_at);
    // Scores `rows` with a fit on `train`; category rates come from the training rows only.
    const score = (train, rows, keep) => {
      const ty = train.map(lab), cats = catRates(train, ty), b = logistic(train.map((p) => oddsRow(p, days(p), keep, cats)), ty);
      return rows.map((p) => sigmoid(dot(oddsRow(p, days(p), keep, cats), b)));
    };
    const grade = (s, rows) => ({ brier: s.reduce((t, v, i) => t + (v - lab(rows[i])) ** 2, 0) / s.length, auc: auc(s, rows.map(lab)) });
    const [old, neu] = split(U), past = U.filter((p) => !p.listed_at).concat(old);   // undated protocols count as older
    const test = (keep) => {
      const s = [];
      for (let k = 0; k < 5; k++) score(U.filter((_, i) => i % 5 !== k), U.filter((_, i) => i % 5 === k), keep).forEach((v, j) => { s[k + 5 * j] = v; });
      return { cv: grade(s, U), wf: grade(score(past, neu, keep), neu) };
    };
    let keep = ODDS_TERMS.map(() => false), best = test(keep);
    const terms = [{ name: 'base rate', ...best }];
    ODDS_TERMS.forEach((name, j) => {
      const k = keep.map((v, i) => v || i === j), t = test(k), kept = t.cv.brier < best.cv.brier && t.wf.brier < best.wf.brier;
      terms.push({ name, ...t, kept });
      if (kept) { keep = k; best = t; }
    });
    const y = U.map(lab), cats = catRates(U, y), X = U.map((p) => oddsRow(p, days(p), keep, cats)), w = y.filter(Boolean).length;
    return { beta: logistic(X, y), keep, cats, terms, best, X, y, n: U.length, withToken: w, neu: neu.length, noDate: [U.filter((p) => !p.listed_at && lab(p)).length, U.filter((p) => !p.listed_at).length] };
  }
  /** Each category's token rate, shrunk toward the overall rate by two pseudo-protocols, as log-odds. */
  function catRates(rows, ys) {
    const base = ys.reduce((s, v) => s + v, 0) / ys.length, c = {}, out = { _: Math.log(base / (1 - base)) };
    rows.forEach((p, i) => { const e = c[p.category] || (c[p.category] = [0, 0]); e[0] += ys[i]; e[1]++; });
    for (const [k, [t, n]] of Object.entries(c)) { const r = (t + 2 * base) / (n + 2); out[k] = Math.log(r / (1 - r)); }
    return out;
  }

  /** Each row's rank range over 100 bootstrap refits of both fits: the middle 90 draws. */
  function rankRanges(rows, fit) {
    let seed = 20261114;
    const next = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
    const draw = (n) => Array.from({ length: n }, () => Math.floor(next() * n));
    const ranks = rows.map(() => []), O = fit.odds;
    for (let d = 0; d < 100; d++) {
      const m = fitValue(draw(fit.n).map((i) => fit.peers[i]), fit.keep, fit.asOf);
      const pick = draw(O.X.length), beta = logistic(pick.map((i) => O.X[i]), pick.map((i) => O.y[i]));
      rows.map((r, i) => ({ i, v: lnCap(m, r.p, fit.asOf) + Math.log(sigmoid(dot(oddsRow(r.p, r.iv.days, O.keep, O.cats), beta))) }))
        .sort((u, v) => v.v - u.v || u.i - v.i).forEach((x, k) => ranks[x.i].push(k + 1));
    }
    rows.forEach((r, i) => { const s = ranks[i].sort((u, v) => u - v); r.rankLow = s[5]; r.rankHigh = s[94]; });   // draws 6 to 95 of 100 sorted: 90 of them
  }

  /** Implied value = value if it launches x the fitted odds. `base` and `parts` rebuild the if-launched value factor by factor. */
  function impliedValue(p, fit, asOf) {
    const days = ageDays(asOf, p.listed_at), m = fit.value, x = vCols(p, asOf, m.keep), cat = m.byCat[p.category];
    const ifLaunched = Math.exp(lnCap(m, p, asOf)), odds = sigmoid(dot(oddsRow(p, days, fit.odds.keep, fit.odds.cats), fit.odds.beta));
    const value = Math.max(1, Math.round(ifLaunched * odds)), band = fit.q.map((q) => Math.round(value * Math.exp(q)));
    const names = VALUE_TERMS.filter((_, k) => k !== 2 && m.keep[k]), parts = [];
    for (let j = m.keep[0] ? 2 : 1; j < x.length; j++) parts.push({ name: names[j - 1], f: Math.exp(m.b[j] * x[j]) });
    if (m.keep[2]) parts.push({ name: 'category', f: Math.exp(cat ? cat.premium : 0) });
    return { days, ifLaunched, odds, value, low80: band[0], low: band[1], high: band[2], high80: band[3], base: Math.exp(m.b[0] + (m.keep[0] ? m.b[1] * x[1] : Math.log(p.tvl_usd))), parts, peers: cat ? cat.n : 0 };
  }

  /** The cheapest of the first three chains, in DefiLlama's order. */
  function farmChain(chains) {
    let best = chains[0] || 'its main chain';
    for (const c of chains.slice(0, 3)) if (finite(GAS[c], 0.25) < finite(GAS[best], 0.25)) best = c;
    return best;
  }

  // Per family: entry action, weekly action, asset, risk.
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
   *  `o` holds the snapshot day (day 0 of every timeline) and the three assumptions a reader may change in
   *  the page: the user share, the hourly rate and the T-bill yield. */
  function farmPlan(p, iv, o) {
    const USER_SHARE = o.userShare, HOURLY = o.hourly;
    const fam = family(p.category);
    const chain = farmChain(p.chains);
    const gasTx = finite(GAS[chain], 0.25);
    const firstGas = finite(GAS[p.chains[0]], 0.25);
    // One hold for every plan: the odds say whether a token comes, not when, so the plan re-checks at the end.
    const hold = 45;
    const weeks = Math.floor(hold / 7);   // weekly actions all fall before the exit day
    const split = finite(p.change_7d, 0) <= -5;   // two halves: one more approve and deposit
    const txs = 4 + weeks + (split ? 2 : 0);
    const gas = gasTx * txs, bridge = chain === 'Ethereum' ? 4 : 2, cost = gas + bridge;   // cash the plan spends besides capital
    const hours = (2 + 5 + 10 + 2 + (split ? 25 : 15) + weeks * 10 + Math.floor(hold / 14) * 5 + 15) / 60;   // the timeline's minutes, step by step
    const per1k = (iv.ifLaunched * USER_SHARE * 1000) / p.tvl_usd;   // if the token launches
    const exp1k = (iv.value * USER_SHARE * 1000) / p.tvl_usd;        // at the implied (odds-weighted) value
    const bill1k = o.tbill * hold / 365 * 1000, edge = exp1k - bill1k;   // per $1,000 held: T-bill interest given up, and what is left
    const breakEven = edge > 0 ? (cost / edge) * 1000 : Infinity;
    const need = edge > 0 ? ((HOURLY * hours + cost) / edge) * 1000 : Infinity;   // capital that pays HOURLY an hour after gas, bridging and the T-bill
    const idle = need === Infinity, capital = idle ? 1000 : Math.min(25000, Math.max(1000, Math.ceil(need / 250) * 250));   // rounded up to cover need, within $1,000 to $25,000
    const ev = (exp1k * capital) / 1000, bill = (bill1k * capital) / 1000;
    const perHour = (ev - cost - bill) / hours;
    const verdict = need <= 5000 ? 'Farm' : need <= 25000 ? 'Size up' : 'Watch';
    const why = need === Infinity ? 'its expected ' + usd(exp1k) + ' per $1,000 is under the ' + usd(bill1k) + ' a T-bill pays in ' + hold + ' days, so no deposit pays; enter only with funds already on ' + chain
      : verdict === 'Watch' ? 'it would take ' + usd(need) + ' to pay $' + HOURLY + ' an hour, so enter only with funds already on ' + chain
      : verdict === 'Size up' ? 'it needs ' + usd(capital) + ', more than the $5,000 a small wallet holds' : 'a ' + usd(capital) + ' deposit is enough, within a small wallet';
    // On Bitcoin the asset is BTC, whatever the family's usual stablecoin.
    const [action, weekly, asset, risk] = ACTIONS[fam](p.name, usd(capital), chain).map((t) => (chain === 'Bitcoin' ? t.replace(/USDC/g, 'BTC') : t));
    const route = chain === p.chains[0] || p.chains.length < 2
      ? 'Get ' + usd(capital) + ' of ' + asset + ' onto ' + chain + (p.chains.length > 1 ? ' (the cheapest of its first ' + Math.min(3, p.chains.length) + ' listed chains)' : '') + ', straight from an exchange that withdraws there or over a bridge'
      : 'Farm on ' + chain + ', not ' + p.chains[0] + ': ' + p.name + ' runs on both and a transaction costs about $' + gasTx + ' here against $' + firstGas + ' there. Check that its app offers a pool on ' + chain + ', then move ' + usd(capital) + ' of ' + asset + ' there';
    const trend = finite(p.change_7d, 0);
    const entry = trend <= -5 ? 'TVL fell ' + Math.abs(trend).toFixed(1) + '% this week, so enter in two halves a week apart'
      : trend >= 5 ? 'TVL grew ' + trend.toFixed(1) + '% this week, so enter now while the pool is still small'
      : 'TVL held steady this week, so one entry is enough';
    // Calendar dates from the snapshot day (day 0).
    const on = (n) => { const d = new Date(Date.parse(o.asOf + 'T00:00:00Z') + n * DAY); return 'JanFebMarAprMayJunJulAugSepOctNovDec'.substr(d.getUTCMonth() * 3, 3) + ' ' + d.getUTCDate(); };
    // A dated timeline: each step's day, cash besides capital (usd) and minutes (min).
    const steps = [
      { day: on(0) + ', first', text: 'Check the economics. At ' + usd(iv.value) + ' implied value (' + usd(iv.ifLaunched) + ' if it launches, at ' + Math.round(iv.odds * 100) + '% odds) and a ' + Math.round(USER_SHARE * 1000) / 10 + '% user share, $1,000 held is worth ' + usd(exp1k) + ' expected (' + usd(per1k) + ' if it launches). ' + usd(capital) + ' over ' + Math.round(hours * 60) + ' minutes of work earns about ' + usd(ev) + ', ' + usd(Math.max(0, perHour)) + ' an hour after ' + usd(cost) + ' of gas and bridging and ' + usd(bill) + ' of T-bill interest given up. Verdict ' + verdict + ': ' + why, cost: breakEven === Infinity ? 'nothing; no deposit breaks even' : 'nothing; the break-even deposit is ' + usd(breakEven), time: '2 minutes', usd: 0, min: 2 },
      { day: on(0), text: (idle ? 'Only with funds already idle on ' + chain + ', since no new deposit beats T-bills: open a fresh wallet for ' + p.name + ' and move in at most ' : 'Open a fresh wallet for ' + p.name + ' and fund it with only this plan: ') + usd(capital) + ' plus about ' + usd(gas) + ' of gas for ' + txs + ' transactions', cost: 'nothing to create', time: '5 minutes', usd: 0, min: 5 },
      { day: on(0), text: route, cost: 'about $' + bridge + ' if bridged (counted here), none via an exchange', time: '10 minutes', usd: bridge, min: 10 },
      { day: on(0) + ', before depositing', text: risk + '. Then, each week, exit early if ' + p.name + "'s TVL falls below " + usd(p.tvl_usd * 0.75) + ' (a quarter under today) or it pauses withdrawals', cost: 'nothing; an early exit costs the last step\'s gas', time: '2 minutes now, then part of the weekly 10 minutes', usd: 0, min: 2 },
      { day: split ? on(0) + ' and ' + on(7) : on(0), text: action + '. ' + entry[0].toUpperCase() + entry.slice(1), cost: usd(capital) + ' deposited and about ' + usd(gasTx * (split ? 4 : 2)) + ' of gas', time: split ? '15 minutes, then 10' : '15 minutes', usd: gasTx * (split ? 4 : 2), min: split ? 25 : 15 },
      { day: on(7) + ' to ' + on(weeks * 7), text: 'Once a week for ' + weeks + ' weeks, ' + weekly + ' so the wallet shows activity in every weekly snapshot', cost: 'about ' + usd(gasTx * weeks) + ' of gas in all', time: '10 minutes a week', usd: gasTx * weeks, min: weeks * 10 },
      { day: on(0) + ' to ' + on(hold), text: 'Keep the position for ' + hold + ' days, then re-check this board: it gives odds, not a launch date' + '; every two weeks note the points or rewards balance on its own site, and claim only from links it publishes', cost: 'no cash; ' + usd(bill) + ' of T-bill interest given up; never pay to claim', time: '5 minutes a fortnight', usd: 0, min: Math.floor(hold / 14) * 5 },
      { day: on(hold), text: 'Exit by withdrawing to the same wallet and back to ' + asset + '; keep a log of every transaction with dates for taxes and for a later claim', cost: 'about ' + usd(gasTx * 2) + ' of gas', time: '15 minutes', usd: gasTx * 2, min: 15 },
    ];
    // What the plan nets after gas, bridging and the T-bill if the token launches, across the band.
    const scenarios = [iv.low, iv.value, iv.high].map((v) => (per1k * capital * v) / iv.value / 1000 - cost - bill);
    return { family: fam, chain, gasTx, hold, weeks, txs, gas, hours, per1k, exp1k, bill1k, bill, breakEven, need, capital, ev, perHour, verdict, why, steps, scenarios };
  }

  /** A step as one board.json string (action, cost, time); stepText caps it at 600 characters. */
  const stepFull = (s) => s.text + '. Cost: ' + s.cost + '. Time: ' + s.time + '.';
  function stepText(s) {
    const t = stepFull(s);
    return t.length > 600 ? t.slice(0, 597) + '...' : t;
  }

  /** The whole radar from the snapshot: ranked rows, trading peers, recorded tokens and the set-aside list. */
  function buildRadar(snap, opts) {
    const o = { userShare: USER_SHARE, hourly: HOURLY, tbill: TBILL, asOf: snap.as_of, ...opts };
    const fit = fitPeers(snap.protocols, snap.as_of);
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
    return { as_of: snap.as_of, source: snap.source, floor: snap.floor_usd, total: snap.protocols.length, watchlist: snap.watchlist.length, fit, rows, trading, recorded, aside, userShare: o.userShare, hourly: o.hourly, tbill: o.tbill };
  }

  /** FNV-1a over every row's rank, slug, value, rank range and farm steps; the page compares it with main.ts's. */
  function checksum(radar) {
    let h = 0x811c9dc5;
    const s = radar.rows.map((r) => [r.rank, r.p.slug, r.iv.value, r.rankLow, r.rankHigh, ...r.plan.steps.map(stepText)].join(':')).join('|');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  // The API (solve, below, is hoisted).
  return { buildRadar, checksum, stepText, stepFull, usd, lnCap };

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
