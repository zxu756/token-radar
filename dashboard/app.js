/* Token Radar page: rebuilds board.json's board with model.js, then draws the scope, the fit, the board,
 * the detail drawer, compare, pins, keys and the sandbox. State lives in the URL hash, so every view is a link. */
(function () {
  'use strict';
  const M = window.RadarModel;
  let R = M.buildRadar(window.SNAPSHOT);
  const SUM = M.checksum(R);
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const FAMILY = { vault: 'Vaults', lending: 'Lending', dex: 'DEX', trade: 'Perps, markets', rwa: 'RWA, stables', pay: 'Payments', btc: 'BTC', stake: 'Staking', chain: 'Chains', other: 'Other' };
  let BY_SLUG = new Map(R.rows.map((r) => [r.p.slug, r]));
  const FLOOR = '$' + Math.round(R.floor / 1e6) + 'M';   // the watchlist floor, read from the snapshot
  const VMAX = R.rows[0].iv.value, VMIN = R.rows[R.rows.length - 1].iv.value;
  // The scope's rings: the two largest powers of ten inside this board's value range, inner first.
  const RINGS = [1e9, 1e8, 1e7, 1e6, 1e5].filter((v) => v <= VMAX && v >= VMIN).slice(0, 2);
  const ringName = (v) => '$' + (v >= 1e6 ? v / 1e6 + 'M' : v / 1e3 + 'K');

  function money(v) {
    if (v === null || v === undefined) return 'n/a';
    const a = Math.abs(v);
    if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (a >= 1e4) return '$' + (v / 1e3).toFixed(0) + 'K';
    return M.usd(v);
  }
  const pct = (v) => (v === null ? '<span class="quiet">n/a</span>' : '<span class="num ' + (v >= 0 ? 'up' : 'down') + '">' + (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1) + '%</span>');
  const age = (d) => (d === null ? 'unknown' : d >= 365 ? (d / 365).toFixed(1) + ' yr' : d + ' d');
  const where = (p) => (p.category || 'Uncategorised') + ' on ' + (S.chain && p.chains.includes(S.chain) ? S.chain : p.chains[0]) + (p.chains.length > 1 ? ' +' + (p.chains.length - 1) : '');   // the filtered chain first
  const logPos = (v) => Math.max(0.03, (Math.log(v) - Math.log(VMIN)) / (Math.log(VMAX) - Math.log(VMIN)));
  const scopeOf = (r) => (r.watch ? 'watch' : r.above ? 'offlist' : 'early');

  /* State: parsed from and written to the hash. */
  const DEFAULTS = { tab: 'board', q: '', cat: '', chain: '', scope: 'all', trend: 'all', verdict: '', sort: 'rank', dir: 'asc', p: '', cmp: '', share: '10', hour: '25' };
  const VERDICTS = ['Farm', 'Size up', 'Watch'];
  let S = read();
  function read() {
    const h = new URLSearchParams(location.hash.slice(1));
    const s = {};
    for (const k of Object.keys(DEFAULTS)) s[k] = h.get(k) || DEFAULTS[k];
    return s;
  }
  function set(patch) {
    const next = Object.assign({}, S, patch);
    const h = new URLSearchParams();
    for (const k of Object.keys(DEFAULTS)) if (next[k] !== DEFAULTS[k]) h.set(k, next[k]);
    location.hash = h.toString();
  }
  window.addEventListener('hashchange', () => { const had = S.p; S = read(); render(had); });
  /** The sandbox: the user share and the hourly rate change every farm plan, never a value or a rank. */
  function applyAssumptions() {
    const share = Math.min(50, Math.max(1, +S.share || 10)) / 100, hourly = Math.min(500, Math.max(1, +S.hour || 25));
    if (share === R.userShare && hourly === R.hourly) return;
    R = M.buildRadar(window.SNAPSHOT, { userShare: share, hourly });
    BY_SLUG = new Map(R.rows.map((r) => [r.p.slug, r]));
  }
  const compared = () => S.cmp.split(',').filter((s) => BY_SLUG.has(s)).slice(0, 4);
  const toggleCmp = (s) => { const c = compared(); set({ cmp: (c.includes(s) ? c.filter((x) => x !== s) : [...c, s].slice(-4)).join(',') }); };
  /** Pins live in this browser only; with storage blocked they last for the visit. */
  let PINS = new Set();
  try { PINS = new Set(JSON.parse(localStorage.getItem('token-radar-pins') || '[]')); } catch (err) { /* no storage */ }
  function togglePin(s) {
    if (!PINS.delete(s)) PINS.add(s);
    try { localStorage.setItem('token-radar-pins', JSON.stringify([...PINS])); } catch (err) { /* no storage */ }
    render(S.p);
  }
  /** The rows on screen as a CSV file, downloaded from memory: no network. */
  function downloadCsv(rows) {
    const head = ['rank', 'slug', 'name', 'category', 'tvl_usd', 'change_7d', 'days_without_token', 'implied_value_usd', 'low_usd', 'high_usd', 'token_odds', 'verdict', 'farm_chain', 'capital_usd', 'expected_per_1k_usd', 'per_hour_usd'];
    const line = (r) => [r.rank, r.p.slug, r.p.name, r.p.category, r.p.tvl_usd, r.p.change_7d, r.iv.days, r.iv.value, r.iv.low, r.iv.high, r.iv.odds.toFixed(3), r.plan.verdict, r.plan.chain, r.plan.capital, r.plan.exp1k.toFixed(2), r.plan.perHour.toFixed(2)]
      .map((v) => (v === null ? '' : /[",]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v)).join(',');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([[head.join(','), ...rows.map(line)].join('\n')], { type: 'text/csv' }));
    a.download = 'token-radar-' + R.as_of + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* The board's rows after the filters, in the chosen order. */
  const SORTS = {
    rank: (r) => r.rank, name: (r) => r.p.name.toLowerCase(), tvl: (r) => r.p.tvl_usd, change: (r) => (r.p.change_7d === null ? -1e9 : r.p.change_7d),
    days: (r) => (r.iv.days === null ? -1 : r.iv.days), value: (r) => r.iv.value, odds: (r) => r.iv.odds,
    per1k: (r) => r.plan.exp1k, verdict: (r) => VERDICTS.indexOf(r.plan.verdict) * 1e6 + r.plan.need, chain: (r) => r.plan.chain.toLowerCase(),
  };
  function matches(r) {
    const q = S.q.trim().toLowerCase();
    if (q && !(r.p.name + ' ' + r.p.slug + ' ' + r.p.category + ' ' + r.p.chains.join(' ')).toLowerCase().includes(q)) return false;
    if (S.cat && r.p.category !== S.cat) return false;
    if (S.chain && !r.p.chains.includes(S.chain)) return false;
    if (S.scope === 'pinned' ? !PINS.has(r.p.slug) : S.scope !== 'all' && scopeOf(r) !== S.scope) return false;
    if (S.trend === 'up' && !(r.p.change_7d > 0)) return false;
    if (S.trend === 'down' && !(r.p.change_7d < 0)) return false;
    if (S.verdict && r.plan.verdict !== S.verdict) return false;
    return true;
  }
  function visible() {
    const key = SORTS[S.sort] ? S.sort : 'rank';
    const sign = S.dir === 'desc' ? -1 : 1;
    return R.rows.filter(matches).sort((a, b) => {
      const x = SORTS[key](a), y = SORTS[key](b);
      return (x < y ? -1 : x > y ? 1 : 0) * sign || a.rank - b.rank;
    });
  }

  /* Top bar: the snapshot, the board check and the views. */
  function renderBar() {
    $('meta').innerHTML =
      '<div><dt>Snapshot</dt><dd>' + esc(R.as_of) + '</dd></div><div><dt>Source</dt><dd>DefiLlama protocols, ' + R.total + ' tracked</dd></div>' +
      '<div><dt>Board check</dt><dd class="' + (SUM === window.BOARD_CHECKSUM ? 'ok">Matches board.json (' : 'down">Differs from board.json (') + SUM + ')</dd></div>';
    const tabs = [['board', 'Pre-token board'], ['compare', 'Compare ' + (compared().length || '')], ['live', 'Live tokens'], ['aside', 'Set aside']];
    $('tabs').innerHTML = tabs.map(([k, t]) => '<button role="tab" data-tab="' + k + '" aria-selected="' + (S.tab === k) + '">' + t + '</button>').join('');
  }

  /* The radar scope: centre is the highest implied value, sectors are protocol families. */
  function scopeSvg(shown) {
    const cx = 160, cy = 160, RAD = 140;
    const fams = Object.keys(FAMILY).filter((f) => R.rows.some((r) => r.plan.family === f));
    // A family's sector width follows √count + 1, so crowded ones get room.
    const weight = fams.map((f) => Math.sqrt(R.rows.filter((r) => r.plan.family === f).length) + 1);
    const total = weight.reduce((x, y) => x + y, 0);
    const start = weight.map((w, i) => (weight.slice(0, i).reduce((x, y) => x + y, 0) / total) * Math.PI * 2 - Math.PI / 2);
    const span = weight.map((w) => (w / total) * Math.PI * 2);
    const radius = (v) => 10 + (1 - logPos(v)) * (RAD - 14);
    let s = '<svg class="scope" viewBox="-30 -8 380 330" role="img" aria-label="Radar scope of ' + R.rows.length + ' protocols">';
    s += '<g fill="none" stroke="#2c3d4f">';
    for (const v of RINGS) s += '<circle cx="160" cy="160" r="' + radius(v).toFixed(1) + '"/>';
    s += '<circle cx="160" cy="160" r="' + RAD + '" stroke="#3d5166"/>';
    start.forEach((a) => { s += '<line x1="160" y1="160" x2="' + (cx + RAD * Math.cos(a)).toFixed(1) + '" y2="' + (cy + RAD * Math.sin(a)).toFixed(1) + '"/>'; });
    s += '</g><path class="sweep" d="M160 160 L160 20 A140 140 0 0 1 208 28.5 Z" fill="#a3245e"/><g>';
    fams.forEach((f, i) => {
      const a = start[i] + span[i] / 2, x = cx + (RAD + 5) * Math.cos(a), y = cy + (RAD + 5) * Math.sin(a);
      s += '<text x="' + x.toFixed(1) + '" y="' + (y + 3 + (Math.sin(a) > 0.8 ? 6 : 0)).toFixed(1) + '" text-anchor="' + (Math.cos(a) > 0.25 ? 'start' : Math.cos(a) < -0.25 ? 'end' : 'middle') + '" fill="#c3d0db" font-size="10">' + FAMILY[f] + '</text>';
    });
    s += '</g>';
    const colour = { watch: '#e0569a', offlist: '#f2b8d2', early: '#5f9be0' }, pts = [];
    for (const r of [...R.rows].reverse()) {
      const f = fams.indexOf(r.plan.family);
      let h = 0;
      for (const c of r.p.slug) h = (h * 31 + c.charCodeAt(0)) % 9973;
      const a = start[f] + span[f] * (0.1 + 0.8 * (h / 9973)), rad = radius(r.iv.value);
      const size = 2 + 5 * Math.sqrt(logPos(r.iv.value));
      pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a), size]);
      s += '<circle class="blip' + (shown.has(r) ? '' : ' dim') + '" data-slug="' + esc(r.p.slug) + '" tabindex="-1" cx="' + (cx + rad * Math.cos(a)).toFixed(1) + '" cy="' + (cy + rad * Math.sin(a)).toFixed(1) +
        '" r="' + size.toFixed(1) + '" fill="' + colour[scopeOf(r)] + '"><title>#' + r.rank + ' ' + esc(r.p.name) + ': ' + money(r.iv.value) + '</title></circle>';
    }
    for (const v of RINGS) {   // each ring's label sits where the ring is farthest from any blip
      const at = (d) => [cx + radius(v) * Math.cos(d / 57.3), cy + radius(v) * Math.sin(d / 57.3)], room = (d) => Math.min(...pts.map(([x, y, z]) => Math.hypot((x - at(d)[0]) / 1.6, y - at(d)[1]) - z));
      const [x, y] = at([...Array(120).keys()].map((k) => k * 3).reduce((b, d) => (room(d) > room(b) ? d : b)));
      s += '<text class="ring" text-anchor="middle" x="' + x.toFixed(1) + '" y="' + (y + 3).toFixed(1) + '">' + ringName(v) + '</text>';
    }
    return s + '</svg>';
  }

  /* The fit: trading peers (grey), the Huber line (magenta) and the ranked rows on it. */
  function fitSvg() {
    const W = 312, H = 132, x0 = 6.6, x1 = 10.6, y0 = 4.6, y1 = 11;
    const X = (v) => 36 + ((Math.log10(v) - x0) / (x1 - x0)) * (W - 42), Y = (v) => H - 18 - ((Math.log10(v) - y0) / (y1 - y0)) * (H - 26);
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="scope" role="img" aria-label="Market cap against TVL for trading peers, with the fitted line">';
    s += '<g stroke="#e6eaed">' + [1e7, 1e8, 1e9, 1e10].map((v) => '<line x1="' + X(v).toFixed(1) + '" x2="' + X(v).toFixed(1) + '" y1="6" y2="' + (H - 18) + '"/>').join('') + '</g>';
    s += '<g font-size="9" fill="#8b96a1">' + [1e7, 1e8, 1e9, 1e10].map((v) => '<text x="' + X(v).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + ['$10M', '$100M', '$1B', '$10B'][Math.round(Math.log10(v)) - 7] + '</text>').join('') +
      [1e6, 1e8, 1e10].map((v) => '<text x="32" y="' + (Y(v) + 3).toFixed(1) + '" text-anchor="end">' + ['$1M', '$100M', '$10B'][(Math.log10(v) - 6) / 2] + '</text>').join('') + '<text x="2" y="9">mcap ↑</text><text x="' + (W - 2) + '" y="' + (H - 22) + '" text-anchor="end">TVL →</text></g>';
    for (const p of R.fit.peers) if (p.mcap_usd > 3e4) s += '<circle cx="' + X(Math.max(4e6, p.tvl_usd)).toFixed(1) + '" cy="' + Y(Math.min(9e10, p.mcap_usd)).toFixed(1) + '" r="2.2" fill="#a5b0ba"/>';
    const line = (t) => Math.exp(R.fit.a + R.fit.b * Math.log(t));
    s += '<line x1="' + X(5e6).toFixed(1) + '" y1="' + Y(line(5e6)).toFixed(1) + '" x2="' + X(3e10).toFixed(1) + '" y2="' + Y(line(3e10)).toFixed(1) + '" stroke="#a3245e" stroke-width="1.5"/>';
    for (const r of R.rows) s += '<circle cx="' + X(Math.max(4e6, r.iv.launchTvl)).toFixed(1) + '" cy="' + Y(Math.max(5e4, r.iv.value)).toFixed(1) + '" r="1.6" fill="#a3245e" opacity=".7"/>';
    return s + '</svg>';
  }
  const x1 = (v) => '×' + v.toFixed(1);
  const pctOf = (v) => Math.round(v * 100) + '%';

  const oddsTerms = (kept) => R.fit.odds.terms.filter((t) => t.kept === kept).map((t) => t.name).join(', ');
  function renderRail(shown) {
    const n = (x) => x.length, F = R.fit, O = R.fit.odds;
    const parts = [['Ranked here: no token on record', n(R.rows), '#a3245e'], ['Token trades (market cap)', n(R.trading), '#1f5fa8'], ['Token recorded, no market cap', n(R.recorded), '#8fb0d4'], ['Set aside by the watchlist rule', n(R.aside), '#c3cad1']];
    const covered = R.rows.filter((r) => r.watch).length;
    $('rail').innerHTML =
      '<section class="panel dark"><h2>Scope: ' + shown.size + ' of ' + R.rows.length + ' on screen</h2>' + scopeSvg(shown) +
      '<div class="legend"><span><i style="background:#e0569a"></i>Watchlist</span><span><i style="background:#f2b8d2"></i>Over ' + FLOOR + ', off list</span><span><i style="background:#5f9be0"></i>Under ' + FLOOR + '</span></div>' +
      '<p>Nearer the centre is a higher implied value, and size follows it: ' + (RINGS.length > 1 ? 'the inner ring is ' + ringName(RINGS[0]) + ', the outer ' + ringName(RINGS[1]) : 'the ring is ' + ringName(RINGS[0])) + '. Select a blip to open the protocol.</p></section>' +
      '<section class="panel"><h2>All ' + R.total + ' protocols accounted for</h2><div class="ledger">' + parts.map((p) => '<span style="width:' + (100 * p[1] / R.total).toFixed(2) + '%;background:' + p[2] + '"></span>').join('') + '</div>' +
      '<dl class="keys">' + parts.map((p) => '<dt><i style="background:' + p[2] + '"></i>' + p[0] + '</dt><dd class="num">' + p[1] + '</dd>').join('') +
      '<dt><b>Watchlist covered</b></dt><dd class="num ok">' + covered + ' / ' + R.watchlist + '</dd></dl></section>' +
      '<section class="panel"><h2>Value model, fitted and tested on this snapshot</h2>' +
      '<div class="formula"><b>implied</b> = if launched × odds<br>if launched = e<sup>' + F.a.toFixed(2) + '</sup> × (TVL × 7-day carry)<sup>' + F.b.toFixed(2) + '</sup>, Huber fit on ' + F.n + ' trading peers<br>odds = logistic fit on ' + oddsTerms(true) + '</div>' +
      '<dl class="keys"><dt>5-fold held-out error, curve (flat multiple)</dt><dd class="num ok">' + x1(F.cv.size) + ' (' + x1(F.cv.flat) + ')</dd>' +
      '<dt title="Fitted on peers listed before ' + F.wf.split + ', tested on those listed after">Walk-forward: ' + F.wf.train + ' fit, ' + F.wf.test + ' tested</dt><dd class="num ok">' + x1(F.wf.size) + ' (' + x1(F.wf.flat) + ')</dd>' +
      '<dt>With category premium</dt><dd class="num">' + x1(F.cv.full) + (F.useCategory ? ', kept' : ', left out') + '</dd><dt>Token odds, held-out AUC</dt><dd class="num ok">' + O.auc.toFixed(3) + '</dd>' +
      '<dt>Token odds, held-out Brier (guess ' + O.base.toFixed(3) + ')</dt><dd class="num ok">' + O.brier.toFixed(3) + '</dd>' +
      '<dt>All ' + O.terms.length + ' terms: AUC ' + O.full.toFixed(3) + '</dt><dd class="num">baseline</dd>' + O.terms.map((t) => '<dt>Without ' + t.name + ': AUC ' + t.without.toFixed(3) + '</dt><dd class="' + (t.kept ? 'ok">kept' : 'down">dropped') + '</dd>').join('') + '</dl>' +
      fitSvg() + '<p>Grey: trading peers. Line: the fit, where a launch would land. Magenta: ranked protocols at their launch TVL and implied value, below the line by their token odds.</p></section>';
  }

  /* The board view. */
  function th(key, label, cls) {
    const on = S.sort === key;
    return '<th class="' + (cls || '') + '"' + (on ? ' aria-sort="' + (S.dir === 'desc' ? 'descending' : 'ascending') + '"' : '') + '><button data-sort="' + key + '">' + label + (on ? (S.dir === 'desc' ? ' ↓' : ' ↑') : '') + '</button></th>';
  }
  function options(values, current, all) {
    return '<option value="">' + all + '</option>' + values.map(([v, c]) => '<option value="' + esc(v) + '"' + (v === current ? ' selected' : '') + '>' + esc(v) + ' (' + c + ')</option>').join('');
  }
  function tally(list) {
    const m = new Map();
    for (const v of list) m.set(v, (m.get(v) || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  }
  const verdictChip = (pl) => '<span class="verdict v' + VERDICTS.indexOf(pl.verdict) + '">' + pl.verdict + '</span><div class="psub nw">' + esc(pl.chain) + ', ' + (pl.verdict === 'Watch' ? 'needs ' + M.usd(pl.need) : M.usd(pl.capital)) + '</div>';
  /** The evidence strip: each claim the board makes, checked in this page on every load. */
  function evidence(watch) {
    const lens = R.rows.flatMap((r) => r.plan.steps.map((s) => M.stepText(s).length));
    const gate = R.rows.length >= 100 && watch === R.watchlist && R.rows.every((r, i) => r.rank === i + 1 && (!i || r.iv.value <= R.rows[i - 1].iv.value)) && Math.min(...lens) >= 20 && Math.max(...lens) <= 600;
    const item = (ok, b, t) => '<li class="' + (ok ? 'ok' : 'down') + '"><b>' + b + '</b> ' + t + '</li>';
    return '<ul class="strip">' + item(watch === R.watchlist, watch + '/' + R.watchlist, 'watchlist') + item(R.rows.length + R.trading.length + R.recorded.length + R.aside.length === R.total, R.total, 'accounted for') +
      item(R.fit.cv.size < R.fit.cv.flat && R.fit.wf.size < R.fit.wf.flat, x1(R.fit.cv.size) + ' ' + x1(R.fit.wf.size), 'out of sample (flat ' + x1(R.fit.cv.flat) + ' ' + x1(R.fit.wf.flat) + ')') +
      item(R.fit.odds.auc > 0.5, 'AUC ' + R.fit.odds.auc.toFixed(2), 'Brier ' + R.fit.odds.brier.toFixed(3)) + item(gate, gate ? 'Gate passes' : 'Gate fails', R.rows.length + ' rows, ' + Math.min(...lens) + '–' + Math.max(...lens) + ' chars') + '</ul>';
  }
  function renderBoard(rows) {
    const watch = R.rows.filter((r) => r.watch).length, off = R.rows.filter((r) => scopeOf(r) === 'offlist').length;
    const seg = (key, val, label) => '<button data-' + key + '="' + val + '" aria-pressed="' + (S[key] === val) + '">' + label + '</button>';
    const filtered = S.q || S.cat || S.chain || S.scope !== 'all' || S.trend !== 'all' || S.verdict;
    let h = '<h1>' + R.rows.length + ' protocols with no token on record, ranked by implied value</h1>' +
      '<p class="lede">All ' + R.watchlist + ' watchlist protocols plus ' + (R.rows.length - watch) + ' more: ' + off + ' over the ' + FLOOR + ' floor that the house list leaves out and ' + (R.rows.length - watch - off) +
      ' early ones under it. Implied value is a model estimate, not a price. Keys: / search, j k move, Enter open, c compare, p pin.' + (S.chain ? ' A protocol matches ' + esc(S.chain) + ' if it lists that chain; its plan farms on the cheapest of its first three.' : '') + '</p>' + evidence(watch) +
      '<div class="filters"><label class="field">Search<input id="q" type="search" value="' + esc(S.q) + '" placeholder="Name or chain"></label>' +
      '<label class="field">Category<select id="cat">' + options(tally(R.rows.map((r) => r.p.category || 'Uncategorised')), S.cat, 'All categories') + '</select></label>' +
      '<label class="field">Chain<select id="chain">' + options(tally(R.rows.flatMap((r) => r.p.chains)).filter((c) => c[1] > 1), S.chain, 'All chains') + '</select></label>' +
      '<label class="field">7-day TVL<select id="trend">' + [['all', 'Any'], ['up', 'Growing'], ['down', 'Shrinking']].map(([v, t]) => '<option value="' + v + '"' + (S.trend === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
      '<label class="field">Farm verdict<select id="verdict">' + options(VERDICTS.map((v) => [v, R.rows.filter((r) => r.plan.verdict === v).length]), S.verdict, 'Any verdict') + '</select></label>' +
      '<div class="field">Scope<div class="seg">' + seg('scope', 'all', 'All') + seg('scope', 'watch', 'Watchlist') + seg('scope', 'offlist', 'Off list') + seg('scope', 'early', 'Under ' + FLOOR) + seg('scope', 'pinned', '★ ' + PINS.size) + '</div></div></div>';
    const sortName = { rank: 'rank', name: 'name', tvl: 'TVL', change: '7-day change', days: 'days listed with no token', value: 'implied value', odds: 'token odds', per1k: 'expected value per $1k held', verdict: 'farm verdict', chain: 'farm chain' }[S.sort] || 'rank';
    h += '<div class="sheet"><div class="caption"><span>Showing <b class="num">' + rows.length + '</b> of ' + R.rows.length + ', by ' + sortName + (S.dir === 'desc' ? ' ↓' : '') + '; ' + VERDICTS.map((v) => '<b class="num">' + rows.filter((r) => r.plan.verdict === v).length + '</b> ' + v).join(', ') +
      (filtered ? '. <button class="link" data-clear>Clear filters</button>' : '') + '</span><span>Assume <label><input id="share" type="number" min="1" max="50" value="' + esc(S.share) + '">% of value to users</label>, <label>$<input id="hour" type="number" min="1" max="500" value="' + esc(S.hour) + '"> an hour</label>' +
      (S.share !== DEFAULTS.share || S.hour !== DEFAULTS.hour ? ' <span class="down">(changed from board.json)</span>' : '') + '</span><button class="btn" data-csv>Download CSV</button></div><table><thead><tr>' + th('rank', 'Rank') + th('name', 'Protocol') + th('tvl', 'TVL', 'r') + th('change', '7d', 'r') + th('days', 'Listed', 'r hide-s') +
      th('value', 'Implied value and band') + th('odds', 'Odds', 'r hide-s') + th('per1k', 'Per $1k', 'r') + th('verdict', 'Farm verdict') + '</tr></thead><tbody>';
    if (!rows.length) h += '<tr><td colspan="9" class="empty">No protocol matches these filters. <button class="link" data-clear>Clear filters</button> to see all ' + R.rows.length + '.</td></tr>';
    for (const r of rows) {
      const tag = r.watch ? '<span class="tag w">Watchlist</span>' : r.above ? '<span class="tag o">Off list</span>' : '';
      const lo = logPos(Math.max(VMIN, r.iv.low)) * 100, hi = Math.min(100, logPos(r.iv.high) * 100);
      h += '<tr data-slug="' + esc(r.p.slug) + '" tabindex="0"' + (S.p === r.p.slug ? ' aria-current="true"' : '') + '><td class="rank num">' + r.rank + '<div class="psub">' + r.rankLow + '–' + r.rankHigh + '</div></td>' +
        '<td><div class="pname">' + (PINS.has(r.p.slug) ? '<span class="pin">★</span> ' : '') + esc(r.p.name) + tag + '</div><div class="psub where">' + esc(where(r.p)) + '</div></td>' +
        '<td class="r num">' + money(r.p.tvl_usd) + '</td><td class="r">' + pct(r.p.change_7d) + '</td><td class="r num hide-s">' + age(r.iv.days) + '</td>' +
        '<td><div class="value"><div class="track" title="Middle half of held-out size-curve errors, odds held fixed: ' + money(r.iv.low) + ' to ' + money(r.iv.high) + '"><span class="range" style="left:' + lo.toFixed(1) + '%;width:' + Math.max(1, hi - lo).toFixed(1) + '%"></span><span class="fill" style="width:' + (logPos(r.iv.value) * 100).toFixed(1) + '%"></span></div><b class="num">' + money(r.iv.value) + '</b></div></td>' +
        '<td class="r num hide-s">' + pctOf(r.iv.odds) + '</td><td class="r num">$' + r.plan.exp1k.toFixed(2) + '</td><td>' + verdictChip(r.plan) + '</td></tr>';
    }
    return h + '</tbody></table></div>';
  }

  /* Live tokens: every trading protocol (the fit's peers; exchanges marked) and the recorded-only count. */
  function simpleTable(cols, rows) {
    return '<div class="sheet"><table><thead><tr>' + cols.map((c) => '<th class="' + (c[2] || '') + '"><span class="th">' + c[0] + '</span></th>').join('') + '</tr></thead><tbody>' +
      (rows.length ? rows.map((r) => '<tr>' + cols.map((c) => '<td class="' + (c[2] || '') + '">' + c[1](r) + '</td>').join('') + '</tr>').join('') : '<tr><td class="empty" colspan="' + cols.length + '">Nothing matches the search.</td></tr>') + '</tbody></table></div>';
  }
  const hit = (p) => !S.q || (p.name + ' ' + p.category).toLowerCase().includes(S.q.toLowerCase());
  function renderLive() {
    const peers = R.trading.filter(hit).sort((a, b) => b.mcap_usd - a.mcap_usd);
    const resid = (p) => p.mcap_usd / Math.exp(R.fit.a + R.fit.b * Math.log(p.tvl_usd));
    return '<h1>' + R.trading.length + ' protocols whose token already trades</h1><p class="lede">Kept off the board. The ' + R.fit.n + ' that are not exchanges are the peers the value curve is fitted on.</p>' +
      simpleTable([['Protocol', (p) => '<b>' + esc(p.name) + '</b>'], ['Category', (p) => esc(p.category || '')], ['TVL', (p) => money(p.tvl_usd), 'r num'], ['Market cap', (p) => money(p.mcap_usd), 'r num'], ['Mcap / TVL', (p) => (p.mcap_usd / p.tvl_usd).toFixed(2) + '×', 'r num'], ['Cap against the fit', (p) => (p.category === 'CEX' ? 'exchange, not fitted' : x1(resid(p))), 'r num']], peers) +
      '<p class="quiet">Another ' + R.recorded.length + ' record a CoinGecko id or symbol but no market cap: they are not ranked and stay out of the size curve, but count as having a token in the odds fit.</p>';
  }
  function renderAside() {
    const list = R.aside.filter((x) => hit(x.p)).sort((a, b) => b.p.tvl_usd - a.p.tvl_usd);
    return '<h1>' + R.aside.length + ' tokenless protocols set aside</h1><p class="lede">No token on record, but the watchlist rule excludes their kind at any size (exchanges, staked or bridged products, versioned deployments), so the board lists them here with the reason.</p>' +
      simpleTable([['Protocol', (x) => '<b>' + esc(x.p.name) + '</b>'], ['Category', (x) => esc(x.p.category || '')], ['TVL', (x) => money(x.p.tvl_usd), 'r num'], ['Reason', (x) => esc(x.reason)]], list);
  }

  /* Detail drawer for one protocol. */
  function renderDrawer(r) {
    const iv = r.iv, pl = r.plan, p = r.p;
    const cat = R.fit.byCat[p.category];
    let run = p.tvl_usd;
    const factor = (label, x, note) => { run *= x; return '<tr><td>' + label + '<div class="psub">' + note + '</div></td><td class="r num">×' + x.toFixed(3) + '</td><td class="r num">' + money(run) + '</td></tr>'; };
    const inCmp = compared().includes(p.slug);
    return '<div class="close"><button class="btn" data-pin="' + esc(p.slug) + '">' + (PINS.has(p.slug) ? 'Unpin' : 'Pin') + '</button> <button class="btn" data-cmp="' + esc(p.slug) + '">' + (inCmp ? 'Remove from compare' : 'Add to compare') + '</button> <button class="btn" data-close>Close</button></div><div class="quiet num">Rank ' + r.rank + ' of ' + R.rows.length + (r.watch ? ' <span class="tag w">Watchlist</span>' : r.above ? ' <span class="tag o">Over ' + FLOOR + ', off list</span>' : ' <span class="tag a">Under ' + FLOOR + '</span>') + '</div>' +
      '<h2 id="d-title">' + esc(p.name) + '</h2><div class="chain-list">' + esc(p.category || 'Uncategorised') + ' on ' + esc(p.chains.join(', ')) + '</div>' +
      '<div class="big num">' + money(iv.value) + '</div><div class="quiet">Implied value (odds-weighted). The middle half of held-out size-curve errors, with the odds held at ' + pctOf(iv.odds) + ', puts it at ' + money(iv.low) + ' to ' + money(iv.high) + '; the rank range below also refits the odds. If it launches, ' + money(iv.ifLaunched) + ' (' + money(iv.ifLaunched * iv.low / iv.value) + ' to ' + money(iv.ifLaunched * iv.high / iv.value) + '). Listed ' + (iv.days === null ? 'on an unknown date' : age(iv.days) + ' ago') + ' with no token on record.</div>' +
      '<h3>How the value is built</h3><table class="mini"><thead><tr><th>Step</th><th class="r">Factor</th><th class="r">Value</th></tr></thead><tbody>' +
      '<tr><td>TVL in the snapshot</td><td></td><td class="r num">' + money(p.tvl_usd) + '</td></tr>' +
      factor('Carry', iv.carry, '7-day TVL ' + (p.change_7d === null ? 'not reported, so none' : (p.change_7d >= 0 ? '+' : '') + p.change_7d.toFixed(2) + '%, compounded for two more weeks')) +
      '<tr><td>If it launches: size curve at ' + money(iv.launchTvl) + '<div class="psub">e<sup>' + R.fit.a.toFixed(2) + '</sup> × launch TVL<sup>' + R.fit.b.toFixed(2) + '</sup>, Huber fit on ' + R.fit.n + ' trading peers' + (R.fit.useCategory ? ', category premium ×' + iv.premium.toFixed(2) : '') + '</div></td><td></td><td class="r num">' + money(iv.ifLaunched) + '</td></tr>' +
      '<tr><td>Token odds<div class="psub">logistic fit on ' + oddsTerms(true) + ': ' + (iv.days === null ? 'no listing date' : iv.days + ' days listed') + ', 7-day ' + (p.change_7d === null ? 'n/a' : p.change_7d.toFixed(1) + '%') + '</div></td><td class="r num">×' + iv.odds.toFixed(3) + '</td><td></td></tr>' +
      '<tr><td><b>Implied value</b><div class="psub">Rank ' + r.rankLow + ' to ' + r.rankHigh + ' in 90 of 100 bootstrap refits of both fits</div></td><td></td><td class="r num"><b>' + money(iv.value) + '</b></td></tr></tbody></table>' +
      '<p class="quiet">' + (cat ? cat.n + ' ' + esc(p.category) + ' peers trade, led by ' + cat.peers.slice(0, 2).map((q) => esc(q.name) + ' at ' + q.multiple.toFixed(2) + '× TVL').join(' and ') : 'No ' + esc(p.category || '') + ' protocol trades yet') + (R.fit.useCategory ? '; their premium is in the value.' : '; the category premium failed the held-out test, so they are context, not inputs.') + '</p>' +
      '<h3>Farm plan</h3><dl class="facts"><div><dt>Farm on</dt><dd>' + esc(pl.chain) + '</dd></div><div><dt>Capital</dt><dd class="num">' + M.usd(pl.capital) + '</dd></div>' +
      '<div><dt>Expected per $1,000</dt><dd class="num">' + M.usd(pl.exp1k) + ' (' + pl.boostApr.toFixed(1) + '% a yr)</dd></div></dl>' +
      '<p>' + verdictChip(pl).split('<div')[0] + ' ' + esc(pl.why[0].toUpperCase() + pl.why.slice(1)) + '. If it launches at ' + [iv.low, iv.value, iv.high].map((v) => money(iv.ifLaunched * v / iv.value)).join(' / ') + ' (the if-launched value and its middle-half band), the plan nets <b class="num">' + pl.scenarios.map((v) => (v < 0 ? '−' : '') + M.usd(Math.abs(v))).join(' / ') + '</b> after gas and bridging.</p>' +
      '<h3>Timeline: ' + pl.hold + ' days from the snapshot day</h3><table class="mini plan"><thead><tr><th>When</th><th>Step</th><th class="r">Cash</th><th class="r">Time</th></tr></thead><tbody>' +
      pl.steps.map((s, i) => '<tr><td class="num">' + esc(s.day) + '</td><td><b>' + (i + 1) + '.</b> ' + esc(s.text) + '.<div class="psub">' + esc(s.cost) + '; ' + esc(s.time) + '</div></td><td class="r num">' + (s.usd ? M.usd(s.usd) : '–') + '</td><td class="r num">' + (s.min ? s.min + ' min' : '–') + '</td></tr>').join('') +
      '<tr><td></td><td><b>Total</b>, with ' + M.usd(pl.capital) + ' deployed for ' + pl.hold + ' days</td><td class="r num"><b>' + M.usd(pl.steps.reduce((t, s) => t + s.usd, 0)) + '</b></td><td class="r num"><b>' + Math.round(pl.hours * 60) + ' min</b></td></tr></tbody></table>';
  }

  /** Up to four protocols side by side. */
  function renderCompare() {
    const list = compared().map((s) => BY_SLUG.get(s));
    if (!list.length) return '<h1>Compare protocols</h1><p class="lede">Open a protocol on the board and choose Add to compare. Up to four sit side by side here.</p>';
    const rows = [['Rank', (r) => r.rank + ' of ' + R.rows.length], ['Category', (r) => esc(r.p.category || '')], ['TVL', (r) => money(r.p.tvl_usd)], ['7-day TVL', (r) => pct(r.p.change_7d)],
      ['Listed, no token', (r) => age(r.iv.days)], ['Carry', (r) => '×' + r.iv.carry.toFixed(3)], ['Launch TVL', (r) => money(r.iv.launchTvl)], ['If it launches', (r) => money(r.iv.ifLaunched)],
      ['Implied value', (r) => '<b>' + money(r.iv.value) + '</b>'], ['Middle-half band', (r) => money(r.iv.low) + ' to ' + money(r.iv.high)], ['Token odds', (r) => pctOf(r.iv.odds)],
      ['Farm verdict', (r) => verdictChip(r.plan).split('<div')[0]], ['Farm on', (r) => esc(r.plan.chain)], ['Capital', (r) => M.usd(r.plan.capital)], ['Gas', (r) => M.usd(r.plan.gas) + ', ' + r.plan.txs + ' transactions'],
      ['Your time', (r) => Math.round(r.plan.hours * 60) + ' minutes over ' + r.plan.hold + ' days'], ['Expected per $1,000', (r) => M.usd(r.plan.exp1k)], ['Deposit for $' + R.hourly + ' an hour', (r) => M.usd(r.plan.need)], ['Break-even deposit', (r) => M.usd(r.plan.breakEven)]];
    const best = list.reduce((b, r) => (r.plan.capital < b.plan.capital || (r.plan.capital === b.plan.capital && r.plan.need < b.plan.need) ? r : b));
    return '<h1>Comparing ' + list.length + ' protocols</h1><p class="lede">' + esc(best.p.name) + ' needs the smallest deposit for $' + R.hourly + ' an hour: ' + M.usd(best.plan.need) + ', planned as ' + M.usd(best.plan.capital) + '.</p>' +
      '<div class="sheet"><table class="cmp"><thead><tr><th></th>' + list.map((r) => '<th>' + esc(r.p.name) + (r.watch ? '<span class="tag w">Watchlist</span>' : r.above ? '<span class="tag o">Off list</span>' : '') + '<div class="psub"><button class="link" data-cmp="' + esc(r.p.slug) + '">Remove</button></div></th>').join('') + '</tr></thead><tbody>' +
      rows.map(([label, f]) => '<tr><th scope="row">' + label + '</th>' + list.map((r) => '<td class="num">' + f(r) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  }

  let lastRow = null;
  function render(prevP) {
    applyAssumptions();
    renderBar();
    const rows = visible();
    renderRail(new Set(S.tab === 'board' ? rows : R.rows));
    $('main').innerHTML = S.tab === 'live' ? renderLive() : S.tab === 'aside' ? renderAside() :  S.tab === 'compare' ? renderCompare() : renderBoard(rows);
    const r = BY_SLUG.get(S.p);
    $('drawer').hidden = $('scrim').hidden = !r;
    if (r) {
      $('drawer').innerHTML = renderDrawer(r);
      if (prevP !== S.p) { $('drawer').scrollTop = 0; $('drawer').querySelector('.close').focus({ preventScroll: true }); }
    } else if (prevP && lastRow) {
      const back = document.querySelector('tr[data-slug="' + lastRow + '"]');
      if (back) back.focus();
    }
    const q = $('q');
    if (q && document.activeElement === document.body && S.q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  }

  /* One set of delegated listeners for every control the views draw. */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab],[data-sort],[data-scope],[data-clear],[data-close],[data-cmp],[data-pin],[data-csv],tr[data-slug],.blip');
    if (!t) { if (e.target.id === 'scrim') set({ p: '' }); return; }
    if (t.dataset.cmp) toggleCmp(t.dataset.cmp);
    else if (t.dataset.pin) togglePin(t.dataset.pin);
    else if ('csv' in t.dataset) downloadCsv(visible());
    else if (t.dataset.tab) set({ tab: t.dataset.tab, p: '' });
    else if (t.dataset.sort) set({ sort: t.dataset.sort, dir: S.sort === t.dataset.sort ? (S.dir === 'asc' ? 'desc' : 'asc') : ['rank', 'name', 'chain'].includes(t.dataset.sort) ? 'asc' : 'desc' });
    else if (t.dataset.scope) set({ scope: t.dataset.scope });
    else if ('clear' in t.dataset) set({ q: '', cat: '', chain: '', scope: 'all', trend: 'all', verdict: '' });
    else if ('close' in t.dataset) set({ p: '' });
    else if (t.dataset.slug) { lastRow = t.dataset.slug; set({ p: t.dataset.slug }); }
  });
  /** Keys: / search, j and k move between rows, Enter opens, c compares, p pins, Esc closes. */
  document.addEventListener('keydown', (e) => {
    const slug = S.p || (e.target.dataset && e.target.dataset.slug);
    if (e.key === 'Escape' && S.p) set({ p: '' });
    else if (/^(INPUT|SELECT)$/.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
    else if (e.key === 'Enter' && e.target.matches('tr[data-slug]')) { lastRow = e.target.dataset.slug; set({ p: e.target.dataset.slug }); }
    else if (e.key === '/' && $('q')) { e.preventDefault(); $('q').focus(); }
    else if (e.key === 'j' || e.key === 'k') {
      const rs = [...document.querySelectorAll('tr[data-slug]')], at = rs.indexOf(document.activeElement);
      const to = rs[Math.max(0, Math.min(rs.length - 1, at + (e.key === 'j' ? 1 : -1)))];
      if (to) to.focus();
    } else if (e.key === 'c' && slug) toggleCmp(slug);
    else if (e.key === 'p' && slug) togglePin(slug);
  });
  document.addEventListener('change', (e) => { if (['cat', 'chain', 'trend', 'verdict', 'share', 'hour'].includes(e.target.id)) set({ [e.target.id]: e.target.value }); });
  let typing;
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'q') return;
    clearTimeout(typing);
    typing = setTimeout(() => set({ q: e.target.value }), 250);
  });
  render('');
})();
