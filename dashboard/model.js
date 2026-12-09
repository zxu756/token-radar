/* Token Radar model. One file, run twice: main.ts requires it to write board.json, and the page loads
 * it to rebuild the same board from the same snapshot, so every number on screen has this code behind it.
 *
 * Implied launch value of a protocol with no token on record:
 *   fair      = e^a x TVL^b        a, b: least squares of ln(market cap) on ln(TVL) over the snapshot's
 *                                  own protocols whose token trades (CEXs left out)
 *   premium   = e^(shrunk mean residual of its category)   n / (n + 4) of the category's own mean
 *   momentum  = 1 + 0.35 x tanh(change_7d / 20)           7-day TVL growth, bounded to 0.65..1.35
 *   record    = 0.7 + 0.3 x min(1, ln(1 + days/30) / ln(1 + 730/30))   time running with no token
 *   implied   = fair x premium x momentum x record
 * No protocol name appears anywhere in this file: the same functions score every row. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RadarModel = api;
})(this, function () {
  'use strict';
  const DAY = 86400000;
  const SHRINK = 4;            // pseudo-peers pulling a category's premium toward zero
  const USER_SHARE = 0.10;     // share of launch value assumed to reach depositors, pro rata to TVL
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
    ['trade', /deriv|perp|prediction/],
    ['rwa', /rwa|stable|cedefi|payment|card/],
    ['btc', /btc/],
    ['stake', /stak/],
    ['chain', /^chain$/],
  ];

  const finite = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const round = (v, step) => Math.round(v / step) * step;
  const usd = (v) => (v > 0 && v < 10 ? '$' + v.toFixed(2) : '$' + Math.round(v).toLocaleString('en-US'));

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

  /** Least squares of ln(mcap) on ln(TVL) over trading peers, plus each category's shrunk residual. */
  function fitPeers(protocols) {
    const peers = protocols.filter((p) => tokenStatus(p) === 'trading' && p.tvl_usd > 0 && p.category !== 'CEX');
    const xs = peers.map((p) => Math.log(p.tvl_usd));
    const ys = peers.map((p) => Math.log(p.mcap_usd));
    const n = peers.length;
    const mx = xs.reduce((s, x) => s + x, 0) / n;
    const my = ys.reduce((s, y) => s + y, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
    const b = sxy / sxx;
    const a = my - b * mx;
    const resid = ys.map((y, i) => y - (a + b * xs[i]));
    const sorted = [...resid].sort((u, v) => u - v);
    const q = (f) => sorted[Math.min(n - 1, Math.max(0, Math.round(f * (n - 1))))];
    const byCat = {};
    peers.forEach((p, i) => {
      const c = byCat[p.category] || (byCat[p.category] = { n: 0, sum: 0, peers: [] });
      c.n++; c.sum += resid[i];
      c.peers.push({ slug: p.slug, name: p.name, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, multiple: p.mcap_usd / p.tvl_usd });
    });
    for (const c of Object.values(byCat)) {
      // Shrunk toward zero by SHRINK pseudo-peers, then held to e^-1..e^1 so one outlier cannot carry a category.
      c.premium = Math.max(-1, Math.min(1, (c.n / (c.n + SHRINK)) * (c.sum / c.n)));
      c.peers.sort((u, v) => v.tvl_usd - u.tvl_usd);
    }
    const r2 = 1 - resid.reduce((s, r) => s + r * r, 0) / syy;
    return { a, b, n, r2, low: q(0.25), high: q(0.75), byCat, peers };
  }

  const momentum = (change7d) => 1 + 0.35 * Math.tanh(finite(change7d, 0) / 20);
  function trackRecord(days) {
    const d = days === null ? 365 : days;
    return 0.7 + 0.3 * Math.min(1, Math.log(1 + d / 30) / Math.log(1 + 730 / 30));
  }

  function impliedValue(p, fit, asOf) {
    const days = ageDays(asOf, p.listed_at);
    const fair = Math.exp(fit.a + fit.b * Math.log(p.tvl_usd));
    const cat = fit.byCat[p.category];
    const premium = Math.exp(cat ? cat.premium : 0);
    const mom = momentum(p.change_7d);
    const rec = trackRecord(days);
    const value = Math.max(1, Math.round(fair * premium * mom * rec));
    return { days, fair, premium, momentum: mom, record: rec, value, low: Math.round(value * Math.exp(fit.low)), high: Math.round(value * Math.exp(fit.high)), peers: cat ? cat.n : 0 };
  }

  /** The cheapest of the first three chains listed (DefiLlama lists the largest deployments first). */
  function farmChain(chains) {
    let best = chains[0] || 'its main chain';
    for (const c of chains.slice(0, 3)) if (finite(GAS[c], 0.25) < finite(GAS[best], 0.25)) best = c;
    return best;
  }

  const ACTIONS = {
    vault: (n, s, c) => ['Deposit ' + s + ' of USDC into ' + n + "'s largest USDC vault on " + c + ' and keep the vault shares in this wallet', 'top up the vault by a small amount', 'USDC'],
    lending: (n, s, c) => ['Supply ' + s + ' of USDC to ' + n + ' on ' + c + ', then borrow a small amount of another asset (under 25% of the supply) so the wallet shows both sides', 'repay or extend the borrow once', 'USDC'],
    dex: (n, s, c) => ['Add ' + s + ' to a stablecoin pair on ' + n + ' (' + c + ') to keep price risk low, then make one swap through its router', 'make one swap through ' + n + "'s router", 'USDC'],
    trade: (n, s, c) => ['Deposit ' + s + ' of USDC as margin on ' + n + ' (' + c + ') and open one position at 1x leverage using under 10% of the margin', 'open and close one small position', 'USDC'],
    rwa: (n, s, c) => ['Mint or buy ' + s + ' of ' + n + "'s yield asset on " + c + ' and hold it in this wallet; moving it through an exchange can break eligibility', 'claim or compound the yield once', 'USDC'],
    btc: (n, s, c) => ['Deposit ' + s + ' of BTC (or its wrapped form on ' + c + ') into ' + n + ' and keep the receipt token in this wallet', 'check the receipt token is still accruing', 'BTC'],
    stake: (n, s, c) => ['Stake ' + s + ' of the staking asset through ' + n + ' on ' + c + ' and keep the receipt token in this wallet', 'check the stake is still active', 'the staking asset'],
    chain: (n, s, c) => ['Bridge ' + s + ' to ' + n + ' through its canonical bridge and use two of its native apps (one swap, one deposit)', 'make one transaction on a native app', 'USDC'],
    other: (n, s, c) => ['Deposit ' + s + ' of USDC into ' + n + ' on ' + c + ' and keep the position open', 'make one deposit or claim', 'USDC'],
  };

  /** A farm plan from the protocol's own record: chain, category, age, growth and the model's value. */
  function farmPlan(p, iv) {
    const fam = family(p.category);
    const chain = farmChain(p.chains);
    const gasTx = finite(GAS[chain], 0.25);
    const firstGas = finite(GAS[p.chains[0]], 0.25);
    const hold = iv.days === null ? 45 : iv.days < 180 ? 60 : iv.days < 365 ? 45 : 30;
    const weeks = Math.ceil(hold / 7);
    const per1k = (iv.value * USER_SHARE * 1000) / p.tvl_usd;
    const txs = 4 + weeks;
    const gas = Math.max(0.5, gasTx * txs);
    const breakEven = (gas / per1k) * 1000;
    const capital = Math.min(10000, Math.max(1000, round(breakEven * 4, 250)));
    const ev = (per1k * capital) / 1000;
    const boostApr = (per1k / 10) * (365 / hold);   // the airdrop as a yearly rate on top of the position's own yield
    const [action, weekly, asset] = ACTIONS[fam](p.name, usd(capital), chain);
    const route = chain === p.chains[0] || p.chains.length < 2
      ? 'Get ' + usd(capital) + ' of ' + asset + ' onto ' + chain + ', straight from an exchange that withdraws there or over a bridge'
      : 'Farm on ' + chain + ', not ' + p.chains[0] + ': ' + p.name + ' runs on both and a transaction costs about $' + gasTx + ' here against $' + firstGas + ' there. Move ' + usd(capital) + ' of ' + asset + ' to ' + chain;
    const trend = finite(p.change_7d, 0);
    const why = trend <= -5 ? 'TVL fell ' + Math.abs(trend).toFixed(1) + '% this week, so enter in two halves a week apart'
      : trend >= 5 ? 'TVL grew ' + trend.toFixed(1) + '% this week, so enter now while the pool is still small'
      : 'TVL held steady this week, so one entry is enough';
    const verdict = ev >= gas * 3 ? 'worth farming at this size' : ev >= gas ? 'thin: only worth it if the wallet is already on ' + chain : 'below break-even at the model value: skip, or farm only with funds already deployed there';
    const steps = [
      { text: 'Open a fresh wallet for ' + p.name + ' and fund it with only this plan: ' + usd(capital) + ' plus about ' + usd(gas) + ' of gas for ' + txs + ' transactions', cost: 'nothing to create', time: '5 minutes' },
      { text: route, cost: chain === 'Ethereum' ? 'about $4 if bridged, nothing when withdrawn there directly' : 'about $1 to $3 if bridged, nothing when withdrawn there directly', time: '10 minutes' },
      { text: action + '; ' + why, cost: usd(capital) + ' of capital and about ' + usd(gasTx * 2) + ' of gas for approve and deposit', time: '15 minutes' },
      { text: 'Once a week for ' + weeks + ' weeks, ' + weekly + ' so the wallet shows activity in every weekly snapshot', cost: 'about ' + usd(gasTx * weeks) + ' of gas in all', time: '10 minutes a week' },
      { text: 'Keep the position for ' + hold + ' days' + (iv.days === null ? ' (listing date unknown)' : ', since ' + p.name + ' has run ' + iv.days + ' days with no token on record') + '; every two weeks note the points or rewards balance on its own site, and claim only from links it publishes', cost: 'the capital stays deployed; never pay a fee to claim', time: hold + ' days, 5 minutes a fortnight' },
      { text: 'Break-even check: at ' + usd(iv.value) + ' implied value and a ' + USER_SHARE * 100 + '% user share, each $1,000 held is worth about ' + usd(per1k) + ' (' + boostApr.toFixed(1) + '% a year over ' + hold + ' days), so ' + usd(capital) + ' earns about ' + usd(ev) + ' against ' + usd(gas) + ' of gas: ' + verdict, cost: 'break-even deposit ' + usd(breakEven), time: '2 minutes to recheck when TVL moves' },
      { text: 'Exit by withdrawing to the same wallet and back to ' + asset + '; keep a log of every transaction with dates for taxes and for a later claim', cost: 'about ' + usd(gasTx * 2) + ' of gas', time: '15 minutes' },
    ];
    return { family: fam, chain, gasTx, hold, weeks, txs, gas, per1k, boostApr, breakEven, capital, ev, verdict, steps };
  }

  /** A step as one board.json string: action, then cost and time; always 20..600 characters. */
  function stepText(s) {
    const t = s.text + '. Cost: ' + s.cost + '. Time: ' + s.time + '.';
    return t.length > 600 ? t.slice(0, 597) + '...' : t;
  }

  /** The whole radar from the snapshot: ranked rows, trading peers, recorded tokens and the set-aside list. */
  function buildRadar(snap) {
    const fit = fitPeers(snap.protocols);
    const watch = new Set(snap.watchlist);
    const rows = [], trading = [], recorded = [], aside = [];
    for (const p of snap.protocols) {
      const status = tokenStatus(p);
      if (status === 'trading') { trading.push(p); continue; }
      if (status === 'recorded') { recorded.push(p); continue; }
      const reason = watch.has(p.slug) ? null : setAsideReason(p);
      if (reason) { aside.push({ p, reason }); continue; }
      const iv = impliedValue(p, fit, snap.as_of);
      rows.push({ p, iv, plan: farmPlan(p, iv), watch: watch.has(p.slug), above: p.tvl_usd >= snap.floor_usd });
    }
    rows.sort((u, v) => v.iv.value - u.iv.value || (u.p.slug < v.p.slug ? -1 : 1));
    rows.forEach((r, i) => { r.rank = i + 1; });
    return { as_of: snap.as_of, source: snap.source, floor: snap.floor_usd, total: snap.protocols.length, watchlist: snap.watchlist.length, fit, rows, trading, recorded, aside, userShare: USER_SHARE };
  }

  /** board.json's rows: the gate's fields first, then the model and the plan behind them. */
  function boardRows(radar) {
    return radar.rows.map((r) => ({
      rank: r.rank, slug: r.p.slug, name: r.p.name, implied_value_usd: r.iv.value,
      farm_steps: r.plan.steps.map(stepText),
      token_status: 'no token on record', watchlist: r.watch, category: r.p.category, chains: r.p.chains,
      tvl_usd: r.p.tvl_usd, change_7d: r.p.change_7d, listed_at: r.p.listed_at, days_without_token: r.iv.days,
      model: { fair_usd: Math.round(r.iv.fair), category_premium: +r.iv.premium.toFixed(4), category_peers: r.iv.peers,
        momentum: +r.iv.momentum.toFixed(4), track_record: +r.iv.record.toFixed(4), low_usd: r.iv.low, high_usd: r.iv.high },
      farm: { chain: r.plan.chain, capital_usd: r.plan.capital, gas_usd: +r.plan.gas.toFixed(2), hold_days: r.plan.hold,
        per_1k_usd: +r.plan.per1k.toFixed(2), boost_apr_pct: +r.plan.boostApr.toFixed(2), break_even_usd: Math.round(r.plan.breakEven) },
    }));
  }

  /** FNV-1a over rank, slug and value: the page shows it beside the one main.ts wrote into data.js. */
  function checksum(radar) {
    let h = 0x811c9dc5;
    const s = radar.rows.map((r) => r.rank + ':' + r.p.slug + ':' + r.iv.value).join('|');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  return { buildRadar, boardRows, checksum, stepText, impliedValue, farmPlan, fitPeers, tokenStatus, setAsideReason, family, momentum, trackRecord, usd };
});
