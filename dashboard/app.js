/* Token Radar page. Rebuilds the board from the snapshot with model.js (the code main.ts ran to write
 * board.json), then draws the radar scope, the peer fit, the sortable and filterable board, a detail
 * drawer per protocol and three more views. All state lives in the URL hash, so every view is linkable:
 *   #tab=board&cat=Lending&chain=Solana&scope=watch&trend=up&q=vault&sort=per1k&dir=desc&p=<slug> */
(function () {
  'use strict';
  const M = window.RadarModel;
  const R = M.buildRadar(window.SNAPSHOT);
  const SUM = M.checksum(R);
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const FAMILY = { vault: 'Vaults', lending: 'Lending', dex: 'DEX', trade: 'Perps, markets', rwa: 'RWA, stables', btc: 'BTC', stake: 'Staking', chain: 'Chains', other: 'Other' };
  const BY_SLUG = new Map(R.rows.map((r) => [r.p.slug, r]));
  const VMAX = R.rows[0].iv.value, VMIN = R.rows[R.rows.length - 1].iv.value;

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
  const where = (p) => (p.category || 'Uncategorised') + ' on ' + p.chains.slice(0, 2).join(', ') + (p.chains.length > 2 ? ' +' + (p.chains.length - 2) : '');
  const logPos = (v) => Math.max(0.03, (Math.log(v) - Math.log(VMIN)) / (Math.log(VMAX) - Math.log(VMIN)));
  const scopeOf = (r) => (r.watch ? 'watch' : r.above ? 'offlist' : 'early');

  /* State: parsed from and written to the hash. */
  const DEFAULTS = { tab: 'board', q: '', cat: '', chain: '', scope: 'all', trend: 'all', sort: 'rank', dir: 'asc', p: '' };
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

  /* The board's rows after the filters, in the chosen order. */
  const SORTS = {
    rank: (r) => r.rank, name: (r) => r.p.name.toLowerCase(), tvl: (r) => r.p.tvl_usd, change: (r) => (r.p.change_7d === null ? -1e9 : r.p.change_7d),
    days: (r) => (r.iv.days === null ? -1 : r.iv.days), value: (r) => r.iv.value, ratio: (r) => r.iv.value / r.p.tvl_usd,
    per1k: (r) => r.plan.per1k, chain: (r) => r.plan.chain.toLowerCase(),
  };
  function matches(r) {
    const q = S.q.trim().toLowerCase();
    if (q && !(r.p.name + ' ' + r.p.slug + ' ' + r.p.category + ' ' + r.p.chains.join(' ')).toLowerCase().includes(q)) return false;
    if (S.cat && r.p.category !== S.cat) return false;
    if (S.chain && !r.p.chains.includes(S.chain)) return false;
    if (S.scope !== 'all' && scopeOf(r) !== S.scope) return false;
    if (S.trend === 'up' && !(r.p.change_7d > 0)) return false;
    if (S.trend === 'down' && !(r.p.change_7d < 0)) return false;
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
    const tabs = [['board', 'Pre-token board'], ['live', 'Live tokens'], ['aside', 'Set aside'], ['method', 'Method']];
    $('tabs').innerHTML = tabs.map(([k, t]) => '<button role="tab" data-tab="' + k + '" aria-selected="' + (S.tab === k) + '">' + t + '</button>').join('');
  }

  /* The radar scope: centre is the highest implied value, sectors are protocol families. */
  function scopeSvg(shown) {
    const cx = 160, cy = 160, RAD = 140;
    const fams = Object.keys(FAMILY).filter((f) => R.rows.some((r) => r.plan.family === f));
    // Each family's sector is as wide as the square root of its count (plus one), so crowded ones get room.
    const weight = fams.map((f) => Math.sqrt(R.rows.filter((r) => r.plan.family === f).length) + 1);
    const total = weight.reduce((x, y) => x + y, 0);
    const start = weight.map((w, i) => (weight.slice(0, i).reduce((x, y) => x + y, 0) / total) * Math.PI * 2 - Math.PI / 2);
    const span = weight.map((w) => (w / total) * Math.PI * 2);
    const radius = (v) => 10 + (1 - logPos(v)) * (RAD - 14);
    const ring = (v) => '$' + (v >= 1e8 ? v / 1e6 + 'M' : v / 1e6 + 'M');
    let s = '<svg class="scope" viewBox="-30 -8 380 330" role="img" aria-label="Radar scope of ' + R.rows.length + ' protocols">';
    s += '<g fill="none" stroke="#2c3d4f">';
    for (const v of [1e8, 3e7, 1e7, 3e6]) if (v <= VMAX * 1.05 && v >= VMIN) s += '<circle cx="160" cy="160" r="' + radius(v).toFixed(1) + '"/>';
    s += '<circle cx="160" cy="160" r="' + RAD + '" stroke="#3d5166"/>';
    start.forEach((a) => { s += '<line x1="160" y1="160" x2="' + (cx + RAD * Math.cos(a)).toFixed(1) + '" y2="' + (cy + RAD * Math.sin(a)).toFixed(1) + '"/>'; });
    s += '</g><path class="sweep" d="M160 160 L160 20 A140 140 0 0 1 208 28.5 Z" fill="#a3245e"/><g font-size="9" fill="#7f93a6">';
    for (const v of [1e8, 3e7, 1e7]) if (v <= VMAX * 1.05) s += '<text x="163" y="' + (cy - radius(v) - 2).toFixed(1) + '">' + ring(v) + '</text>';
    fams.forEach((f, i) => {
      const a = start[i] + span[i] / 2, x = cx + (RAD + 5) * Math.cos(a), y = cy + (RAD + 5) * Math.sin(a);
      s += '<text x="' + x.toFixed(1) + '" y="' + (y + 3 + (Math.sin(a) > 0.8 ? 6 : 0)).toFixed(1) + '" text-anchor="' + (Math.cos(a) > 0.25 ? 'start' : Math.cos(a) < -0.25 ? 'end' : 'middle') + '" fill="#c3d0db" font-size="10">' + FAMILY[f] + '</text>';
    });
    s += '</g>';
    const colour = { watch: '#e0569a', offlist: '#f2b8d2', early: '#5f9be0' };
    for (const r of [...R.rows].reverse()) {
      const f = fams.indexOf(r.plan.family);
      let h = 0;
      for (const c of r.p.slug) h = (h * 31 + c.charCodeAt(0)) % 9973;
      const a = start[f] + span[f] * (0.1 + 0.8 * (h / 9973)), rad = radius(r.iv.value);
      const size = 2 + 5 * Math.sqrt(logPos(r.iv.value));
      s += '<circle class="blip' + (shown.has(r) ? '' : ' dim') + '" data-slug="' + esc(r.p.slug) + '" tabindex="-1" cx="' + (cx + rad * Math.cos(a)).toFixed(1) + '" cy="' + (cy + rad * Math.sin(a)).toFixed(1) +
        '" r="' + size.toFixed(1) + '" fill="' + colour[scopeOf(r)] + '"><title>#' + r.rank + ' ' + esc(r.p.name) + ': ' + money(r.iv.value) + '</title></circle>';
    }
    return s + '</svg>';
  }

  /* The fit: trading peers (grey), the least-squares line (magenta) and the ranked rows on it. */
  function fitSvg() {
    const W = 312, H = 132, x0 = 6.6, x1 = 10.6, y0 = 4.6, y1 = 11;
    const X = (v) => 26 + ((Math.log10(v) - x0) / (x1 - x0)) * (W - 32), Y = (v) => H - 18 - ((Math.log10(v) - y0) / (y1 - y0)) * (H - 26);
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="scope" role="img" aria-label="Market cap against TVL for trading peers, with the fitted line">';
    s += '<g stroke="#e6eaed">' + [1e7, 1e8, 1e9, 1e10].map((v) => '<line x1="' + X(v).toFixed(1) + '" x2="' + X(v).toFixed(1) + '" y1="6" y2="' + (H - 18) + '"/>').join('') + '</g>';
    s += '<g font-size="9" fill="#8b96a1">' + [1e7, 1e8, 1e9, 1e10].map((v) => '<text x="' + X(v).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + money(v).replace('.0', '').replace('.00', '') + '</text>').join('') +
      '<text x="2" y="12">mcap</text><text x="' + (W - 2) + '" y="' + (H - 6) + '" text-anchor="end">TVL</text></g>';
    for (const p of R.fit.peers) if (p.mcap_usd > 3e4) s += '<circle cx="' + X(Math.max(4e6, p.tvl_usd)).toFixed(1) + '" cy="' + Y(Math.min(9e10, p.mcap_usd)).toFixed(1) + '" r="2.2" fill="#a5b0ba"/>';
    const line = (t) => Math.exp(R.fit.a + R.fit.b * Math.log(t));
    s += '<line x1="' + X(5e6).toFixed(1) + '" y1="' + Y(line(5e6)).toFixed(1) + '" x2="' + X(3e10).toFixed(1) + '" y2="' + Y(line(3e10)).toFixed(1) + '" stroke="#a3245e" stroke-width="1.5"/>';
    for (const r of R.rows) s += '<circle cx="' + X(r.p.tvl_usd).toFixed(1) + '" cy="' + Y(r.iv.value).toFixed(1) + '" r="1.6" fill="#a3245e" opacity=".7"/>';
    return s + '</svg>';
  }

  function renderRail(shown) {
    const n = (x) => x.length;
    const parts = [['Ranked here: no token on record', n(R.rows), '#a3245e'], ['Token trades (market cap)', n(R.trading), '#1f5fa8'], ['Token recorded, no market cap', n(R.recorded), '#8fb0d4'], ['Set aside: CEX, staked, bridged', n(R.aside), '#c3cad1']];
    const covered = R.rows.filter((r) => r.watch).length;
    $('rail').innerHTML =
      '<section class="panel scope-panel"><h2>Scope: ' + shown.size + ' of ' + R.rows.length + ' on screen</h2>' + scopeSvg(shown) +
      '<div class="legend"><span><i style="background:#e0569a"></i>Watchlist</span><span><i style="background:#f2b8d2"></i>Over $50M, off list</span><span><i style="background:#5f9be0"></i>Under $50M</span></div>' +
      '<p>Nearer the centre is a higher implied value; size follows it too. Select a blip to open the protocol.</p></section>' +
      '<section class="panel"><h2>All ' + R.total + ' protocols accounted for</h2><div class="ledger">' + parts.map((p) => '<span style="width:' + (100 * p[1] / R.total).toFixed(2) + '%;background:' + p[2] + '"></span>').join('') + '</div>' +
      '<dl class="ledger-keys">' + parts.map((p) => '<dt><i style="background:' + p[2] + '"></i>' + p[0] + '</dt><dd class="num">' + p[1] + '</dd>').join('') +
      '<dt><b>Watchlist covered</b></dt><dd class="num ok">' + covered + ' / ' + R.watchlist + '</dd></dl></section>' +
      '<section class="panel"><h2>Value model, fitted on this snapshot</h2>' +
      '<div class="formula"><b>implied</b> = fair × premium × momentum × record<br>fair = e<sup>' + R.fit.a.toFixed(2) + '</sup> × TVL<sup>' + R.fit.b.toFixed(2) + '</sup> over ' + R.fit.n + ' trading peers<br>premium = category residual, shrunk, within e<sup>±1</sup><br>momentum = 1 + 0.35 tanh(7d % ÷ 20)<br>record = 0.70 to 1.00 over two years with no token</div>' +
      fitSvg() + '<p>Grey: trading peers. Line: the fit. Magenta: the ranked protocols at their implied value.</p></section>';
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
  function renderBoard(rows) {
    const watch = R.rows.filter((r) => r.watch).length, off = R.rows.filter((r) => scopeOf(r) === 'offlist').length;
    const seg = (key, val, label) => '<button data-' + key + '="' + val + '" aria-pressed="' + (S[key] === val) + '">' + label + '</button>';
    const filtered = S.q || S.cat || S.chain || S.scope !== 'all' || S.trend !== 'all';
    let h = '<h1>' + R.rows.length + ' protocols with no token on record, ranked by what a launch would be worth</h1>' +
      '<p class="lede">All ' + R.watchlist + ' watchlist protocols, plus ' + (R.rows.length - watch) + ' more from the same snapshot: ' + off + ' over the $50M floor that the house list leaves out and ' + (R.rows.length - watch - off) +
      ' early ones under it. Implied value is this model\'s estimate, not a price. Select a row for its model and farm plan.</p>' +
      '<div class="filters"><label class="field">Search<input id="q" type="search" value="' + esc(S.q) + '" placeholder="Name, category or chain"></label>' +
      '<label class="field">Category<select id="cat">' + options(tally(R.rows.map((r) => r.p.category || 'Uncategorised')), S.cat, 'All categories') + '</select></label>' +
      '<label class="field">Chain<select id="chain">' + options(tally(R.rows.flatMap((r) => r.p.chains)).filter((c) => c[1] > 1), S.chain, 'All chains') + '</select></label>' +
      '<div class="field">Scope<div class="seg">' + seg('scope', 'all', 'All') + seg('scope', 'watch', 'Watchlist ' + watch) + seg('scope', 'offlist', 'Off list ' + off) + seg('scope', 'early', 'Under $50M') + '</div></div>' +
      '<div class="field">7-day TVL<div class="seg">' + seg('trend', 'all', 'Any') + seg('trend', 'up', 'Up') + seg('trend', 'down', 'Down') + '</div></div></div>';
    const sortName = { rank: 'rank', name: 'name', tvl: 'TVL', change: '7-day change', days: 'time with no token', value: 'implied value', ratio: 'value to TVL', per1k: 'value per $1k held', chain: 'farm chain' }[S.sort] || 'rank';
    h += '<div class="sheet"><div class="caption"><span>Showing <b class="num">' + rows.length + '</b> of ' + R.rows.length + ', sorted by ' + sortName + (S.dir === 'desc' ? ', highest first' : ', lowest first') +
      (filtered ? '. <button class="clear" data-clear>Clear filters</button>' : '') + '</span><span>Bar: implied value on a log scale; thin line: its range</span></div><table><thead><tr>' + th('rank', 'Rank') + th('name', 'Protocol') + th('tvl', 'TVL', 'r') + th('change', '7d', 'r') + th('days', 'No token for', 'r hide-s') +
      th('value', 'Implied value and range') + th('ratio', 'Value / TVL', 'r hide-s') + th('per1k', 'Per $1k held', 'r') + th('chain', 'Farm on', 'hide-s') + '</tr></thead><tbody>';
    if (!rows.length) h += '<tr><td colspan="9" class="empty">No protocol matches these filters. <button class="clear" data-clear>Clear filters</button> to see all ' + R.rows.length + '.</td></tr>';
    for (const r of rows) {
      const tag = r.watch ? '<span class="tag w">Watchlist</span>' : r.above ? '<span class="tag a">Off list</span>' : '';
      const lo = logPos(Math.max(VMIN, r.iv.low)) * 100, hi = Math.min(100, logPos(r.iv.high) * 100);
      h += '<tr data-slug="' + esc(r.p.slug) + '" tabindex="0"' + (S.p === r.p.slug ? ' aria-current="true"' : '') + '><td class="rank num">' + r.rank + '</td>' +
        '<td><div class="pname">' + esc(r.p.name) + tag + '</div><div class="psub">' + esc(where(r.p)) + '</div></td>' +
        '<td class="r num">' + money(r.p.tvl_usd) + '</td><td class="r">' + pct(r.p.change_7d) + '</td><td class="r num hide-s">' + age(r.iv.days) + '</td>' +
        '<td><div class="value"><div class="track" title="Range ' + money(r.iv.low) + ' to ' + money(r.iv.high) + '"><span class="range" style="left:' + lo.toFixed(1) + '%;width:' + Math.max(1, hi - lo).toFixed(1) + '%"></span><span class="fill" style="width:' + (logPos(r.iv.value) * 100).toFixed(1) + '%"></span></div><b class="num">' + money(r.iv.value) + '</b></div></td>' +
        '<td class="r num hide-s">' + (r.iv.value / r.p.tvl_usd).toFixed(3) + '×</td><td class="r num">$' + r.plan.per1k.toFixed(2) + '</td><td class="hide-s">' + esc(r.plan.chain) + '</td></tr>';
    }
    return h + '</tbody></table></div>';
  }

  /* Live tokens: the peers the fit learns from, and tokens recorded with no market cap. */
  function simpleTable(cols, rows) {
    return '<div class="sheet"><table><thead><tr>' + cols.map((c) => '<th class="' + (c[2] || '') + '"><button tabindex="-1">' + c[0] + '</button></th>').join('') + '</tr></thead><tbody>' +
      (rows.length ? rows.map((r) => '<tr>' + cols.map((c) => '<td class="' + (c[2] || '') + '">' + c[1](r) + '</td>').join('') + '</tr>').join('') : '<tr><td class="empty" colspan="' + cols.length + '">Nothing matches the search.</td></tr>') + '</tbody></table></div>';
  }
  const hit = (p) => !S.q || (p.name + ' ' + p.category).toLowerCase().includes(S.q.toLowerCase());
  function renderLive() {
    const peers = R.fit.peers.filter(hit).sort((a, b) => b.mcap_usd - a.mcap_usd);
    const resid = (p) => p.mcap_usd / Math.exp(R.fit.a + R.fit.b * Math.log(p.tvl_usd));
    const search = '<div class="filters"><label class="field">Search<input id="q" type="search" value="' + esc(S.q) + '" placeholder="Name or category"></label></div>';
    return '<h1>' + R.trading.length + ' protocols whose token already trades</h1><p class="lede">These are kept off the board. The ' + R.fit.n + ' that are not exchanges are the peers the value model is fitted on: their market cap against their TVL sets the line every pre-token protocol is valued from.</p>' + search +
      simpleTable([['Protocol', (p) => '<b>' + esc(p.name) + '</b>'], ['Category', (p) => esc(p.category || '')], ['TVL', (p) => money(p.tvl_usd), 'r num'], ['Market cap', (p) => money(p.mcap_usd), 'r num'], ['Mcap / TVL', (p) => (p.mcap_usd / p.tvl_usd).toFixed(2) + '×', 'r num'], ['Against the fit', (p) => { const x = resid(p); return '<span class="' + (x >= 1 ? 'up' : 'down') + '">' + (x >= 1 ? x.toFixed(1) + '× above' : (1 / x).toFixed(1) + '× below') + '</span>'; }, 'r']], peers) +
      '<h1 style="margin-top:28px;font-size:22px">' + R.recorded.length + ' record a token with no market cap</h1><p class="lede">DefiLlama names a CoinGecko id or symbol for these but carries no market cap, so they are neither ranked nor used to fit. The largest 40 by TVL:</p>' +
      simpleTable([['Protocol', (p) => '<b>' + esc(p.name) + '</b>'], ['Symbol', (p) => esc(p.symbol || p.gecko_id || '')], ['Category', (p) => esc(p.category || '')], ['TVL', (p) => money(p.tvl_usd), 'r num']], R.recorded.filter(hit).sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 40));
  }
  function renderAside() {
    const list = R.aside.filter((x) => hit(x.p)).sort((a, b) => b.p.tvl_usd - a.p.tvl_usd);
    return '<h1>' + R.aside.length + ' tokenless protocols set aside</h1><p class="lede">They record no token, but the house watchlist rule excludes their kind at any size: exchanges, staked or bridged products of a token that already trades, and versioned deployments. The board applies the same rule below the $50M floor, so they are listed here with the reason instead of ranked.</p>' +
      '<div class="filters"><label class="field">Search<input id="q" type="search" value="' + esc(S.q) + '" placeholder="Name or category"></label></div>' +
      simpleTable([['Protocol', (x) => '<b>' + esc(x.p.name) + '</b>'], ['Category', (x) => esc(x.p.category || '')], ['TVL', (x) => money(x.p.tvl_usd), 'r num'], ['Reason', (x) => esc(x.reason)]], list);
  }
  function renderMethod() {
    const steps = R.rows.flatMap((r) => r.plan.steps.map((s) => M.stepText(s).length));
    const ranksOk = R.rows.every((r, i) => r.rank === i + 1 && (i === 0 || r.iv.value <= R.rows[i - 1].iv.value));
    return '<div class="prose"><h1>How the radar values a launch</h1><ol>' +
      '<li><p><b>Split the snapshot.</b> Each of the ' + R.total + ' protocols is trading (a market cap), recorded (a token id but no cap), set aside (the watchlist rule\'s exclusions) or ranked (no token on record).</p></li>' +
      '<li><p><b>Fit the peers.</b> Least squares of ln(market cap) on ln(TVL) over ' + R.fit.n + ' trading protocols, exchanges left out: slope ' + R.fit.b.toFixed(3) + ', so value grows slower than TVL; R² ' + R.fit.r2.toFixed(2) + ', which is why every row shows a range (the middle half of the peers\' residuals, ×' + Math.exp(R.fit.low).toFixed(2) + ' to ×' + Math.exp(R.fit.high).toFixed(2) + ').</p></li>' +
      '<li><p><b>Adjust by category.</b> The mean residual of the protocol\'s category, shrunk by n ÷ (n + 4) and held within e<sup>±1</sup>, so a category with one odd peer moves little.</p></li>' +
      '<li><p><b>Adjust by momentum and record.</b> 7-day TVL growth through 1 + 0.35 tanh(g ÷ 20), and time running with no token from 0.70 (new) to 1.00 (two years), since TVL that stays longer without an incentive is stickier.</p></li>' +
      '<li><p><b>Plan the farm.</b> The cheapest of the first three chains, a deposit sized to four times break-even (at least $1,000), weekly activity, a hold of 30 to 60 days by age, and a break-even check assuming ' + R.userShare * 100 + '% of launch value reaches depositors pro rata to TVL.</p></li></ol>' +
      '<h2>Gate self-check, run in this page</h2><ul><li>' + R.rows.length + ' rows (100 to 4,000 needed)</li><li>Watchlist covered: ' + R.rows.filter((r) => r.watch).length + ' of ' + R.watchlist + '</li><li>Ranks 1 to N with values never rising: ' + (ranksOk ? 'yes' : 'no') + '</li><li>Farm steps per row: 7, each ' + Math.min(...steps) + ' to ' + Math.max(...steps) + ' characters (20 to 600 needed)</li><li>Checksum ' + SUM + ' against board.json\'s ' + esc(window.BOARD_CHECKSUM) + '</li></ul>' +
      '<p>No protocol is named in the model: the same functions in model.js score every row. A protocol with no token on DefiLlama may still have one its record does not carry. Nothing here is financial advice.</p></div>';
  }

  /* Detail drawer for one protocol. */
  function renderDrawer(r) {
    const iv = r.iv, pl = r.plan, p = r.p;
    const cat = R.fit.byCat[p.category];
    let run = iv.fair;
    const factor = (label, x, note) => { run *= x; return '<tr><td>' + label + '<div class="psub">' + note + '</div></td><td class="r num">×' + x.toFixed(3) + '</td><td class="r num">' + money(run) + '</td></tr>'; };
    const peers = cat ? cat.peers.slice(0, 4) : [];
    return '<button class="close" data-close>Close</button><div class="quiet num">Rank ' + r.rank + ' of ' + R.rows.length + (r.watch ? ' <span class="tag w">Watchlist</span>' : r.above ? ' <span class="tag a">Over $50M, off list</span>' : ' <span class="tag a">Under $50M</span>') + '</div>' +
      '<h2 id="d-title">' + esc(p.name) + '</h2><div class="chain-list">' + esc(p.category || 'Uncategorised') + ' on ' + esc(p.chains.join(', ')) + '</div>' +
      '<div class="big num">' + money(iv.value) + '</div><div class="quiet">Implied launch value, range ' + money(iv.low) + ' to ' + money(iv.high) + '. No token on record for ' + age(iv.days) + '.</div>' +
      '<h3>How the value is built</h3><table class="mini"><thead><tr><th>Step</th><th class="r">Factor</th><th class="r">Value</th></tr></thead><tbody>' +
      '<tr><td>Fair value from TVL ' + money(p.tvl_usd) + '<div class="psub">e<sup>' + R.fit.a.toFixed(2) + '</sup> × TVL<sup>' + R.fit.b.toFixed(2) + '</sup>, the peer fit</div></td><td></td><td class="r num">' + money(iv.fair) + '</td></tr>' +
      factor('Category premium', iv.premium, esc(p.category || 'none') + ': ' + iv.peers + ' trading peer' + (iv.peers === 1 ? '' : 's')) +
      factor('Momentum', iv.momentum, '7-day TVL ' + (p.change_7d === null ? 'not reported' : (p.change_7d >= 0 ? '+' : '') + p.change_7d.toFixed(2) + '%')) +
      factor('Track record', iv.record, iv.days === null ? 'listing date unknown, counted as one year' : iv.days + ' days running with no token') +
      '<tr><td><b>Implied value</b></td><td></td><td class="r num"><b>' + money(iv.value) + '</b></td></tr></tbody></table>' +
      (peers.length ? '<h3>Trading peers in ' + esc(p.category) + '</h3><table class="mini"><thead><tr><th>Peer</th><th class="r">TVL</th><th class="r">Market cap</th><th class="r">Mcap / TVL</th></tr></thead><tbody>' +
        peers.map((q) => '<tr><td>' + esc(q.name) + '</td><td class="r num">' + money(q.tvl_usd) + '</td><td class="r num">' + money(q.mcap_usd) + '</td><td class="r num">' + q.multiple.toFixed(2) + '×</td></tr>').join('') + '</tbody></table>'
        : '<p class="quiet">No protocol in this category trades yet, so the premium is 1 and the fit alone sets the value.</p>') +
      '<h3>Farm plan</h3><dl class="facts"><div><dt>Farm on</dt><dd>' + esc(pl.chain) + '</dd></div><div><dt>Capital</dt><dd class="num">' + M.usd(pl.capital) + '</dd></div><div><dt>Gas, ' + pl.txs + ' transactions</dt><dd class="num">' + M.usd(pl.gas) + '</dd></div>' +
      '<div><dt>Hold</dt><dd class="num">' + pl.hold + ' days</dd></div><div><dt>Per $1,000 held</dt><dd class="num">' + M.usd(pl.per1k) + ' (' + pl.boostApr.toFixed(1) + '% a yr)</dd></div><div><dt>Break-even deposit</dt><dd class="num">' + M.usd(pl.breakEven) + '</dd></div></dl>' +
      '<p><b>Verdict:</b> ' + esc(pl.verdict) + '.</p><ol class="steps">' + pl.steps.map((s) => '<li><span>' + esc(s.text) + '.</span><small>Cost: ' + esc(s.cost) + '. Time: ' + esc(s.time) + '.</small></li>').join('') + '</ol>';
  }

  let lastRow = null;
  function render(prevP) {
    renderBar();
    const rows = visible();
    renderRail(new Set(S.tab === 'board' ? rows : R.rows));
    $('main').innerHTML = S.tab === 'live' ? renderLive() : S.tab === 'aside' ? renderAside() : S.tab === 'method' ? renderMethod() : renderBoard(rows);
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
    const t = e.target.closest('[data-tab],[data-sort],[data-scope],[data-trend],[data-clear],[data-close],tr[data-slug],.blip');
    if (!t) { if (e.target.id === 'scrim') set({ p: '' }); return; }
    if (t.dataset.tab) set({ tab: t.dataset.tab, p: '' });
    else if (t.dataset.sort) set({ sort: t.dataset.sort, dir: S.sort === t.dataset.sort ? (S.dir === 'asc' ? 'desc' : 'asc') : ['rank', 'name', 'chain'].includes(t.dataset.sort) ? 'asc' : 'desc' });
    else if (t.dataset.scope) set({ scope: t.dataset.scope });
    else if (t.dataset.trend) set({ trend: t.dataset.trend });
    else if ('clear' in t.dataset) set({ q: '', cat: '', chain: '', scope: 'all', trend: 'all' });
    else if ('close' in t.dataset) set({ p: '' });
    else if (t.dataset.slug) { lastRow = t.dataset.slug; set({ p: t.dataset.slug }); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.p) set({ p: '' });
    else if (e.key === 'Enter' && e.target.matches('tr[data-slug]')) { lastRow = e.target.dataset.slug; set({ p: e.target.dataset.slug }); }
  });
  document.addEventListener('change', (e) => { if (e.target.id === 'cat' || e.target.id === 'chain') set({ [e.target.id]: e.target.value }); });
  let typing;
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'q') return;
    clearTimeout(typing);
    typing = setTimeout(() => set({ q: e.target.value }), 250);
  });
  render('');
})();
