/* Token Radar page: rebuilds board.json's board with model.js and draws every view from it.
 * State lives in the URL hash, so every view is a link. */
(function () {
  'use strict';
  const M = window.RadarModel;
  let R = M.buildRadar(window.SNAPSHOT);
  const SUM = M.checksum(R);   // data.js carries main.ts's checksum of board.json
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  let BY_SLUG = new Map(R.rows.map((r) => [r.p.slug, r]));
  const FLOOR = '$' + Math.round(R.floor / 1e6) + 'M';   // the watchlist floor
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
  const where = (p) => (p.category || 'Uncategorised') + ' on ' + (S.chain && p.chains.includes(S.chain) ? S.chain : p.chains[0]) + (p.chains.length > 1 ? ' +' + (p.chains.length - 1) : '');   // the filtered chain first
  const logPos = (v) => Math.max(0.03, (Math.log(v) - Math.log(VMIN)) / (Math.log(VMAX) - Math.log(VMIN)));
  const scopeOf = (r) => (r.watch ? 'watch' : r.above ? 'offlist' : 'early');

  /* State lives in the hash. */
  const DEFAULTS = { tab: 'board', q: '', cat: '', chain: '', scope: 'all', trend: 'all', verdict: '', sort: 'rank', dir: 'asc', p: '', cmp: '', share: '10', hour: '25', tbill: '4' };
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
  /** Sandbox: the user share, T-bill yield and hourly rate change the plans, never a value or rank. */
  function applyAssumptions() {
    const share = Math.min(50, Math.max(1, +S.share || 10)) / 100, hourly = Math.min(500, Math.max(1, +S.hour || 25)), tbill = Math.min(20, Math.max(0, +S.tbill)) / 100 || 0;
    if (share === R.userShare && hourly === R.hourly && tbill === R.tbill) return;
    R = M.buildRadar(window.SNAPSHOT, { userShare: share, hourly, tbill });
    BY_SLUG = new Map(R.rows.map((r) => [r.p.slug, r]));
  }
  const compared = () => S.cmp.split(',').filter((s) => BY_SLUG.has(s)).slice(0, 4);
  const toggleCmp = (s) => { const c = compared(); set({ cmp: (c.includes(s) ? c.filter((x) => x !== s) : [...c, s].slice(-4)).join(',') }); };
  /** The rows on screen as CSV, built in memory. */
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

  /* The board's rows after the filters, sorted. */
  const SORTS = {
    rank: (r) => r.rank, name: (r) => r.p.name.toLowerCase(), tvl: (r) => r.p.tvl_usd, change: (r) => (r.p.change_7d === null ? -1e9 : r.p.change_7d),
    days: (r) => (r.iv.days === null ? -1 : r.iv.days), value: (r) => r.iv.value, odds: (r) => r.iv.odds, launch: (r) => r.iv.ifLaunched,
    per1k: (r) => r.plan.exp1k, verdict: (r) => VERDICTS.indexOf(r.plan.verdict) * 1e6 + r.plan.need, chain: (r) => r.plan.chain.toLowerCase(),
  };
  function matches(r) {
    const q = S.q.trim().toLowerCase();
    if (q && !(r.p.name + ' ' + r.p.slug + ' ' + r.p.category + ' ' + r.p.chains.join(' ')).toLowerCase().includes(q)) return false;
    if (S.cat && r.p.category !== S.cat) return false;
    if (S.chain && !r.p.chains.includes(S.chain)) return false;
    if (S.scope !== 'all' && scopeOf(r) !== S.scope) return false;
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

  /* Top bar: snapshot, board check, views. */
  function renderBar() {
    $('meta').innerHTML =
      '<div><dt>Snapshot</dt><dd>' + esc(R.as_of) + '</dd></div><div><dt>Source</dt><dd>DefiLlama protocols, ' + R.total + ' tracked</dd></div>' +
      '<div><dt>Board check, defaults</dt><dd class="' + (SUM === window.BOARD_CHECKSUM ? 'ok">Matches board.json (' : 'down">Differs from board.json (') + SUM + ')</dd></div>';
    const tabs = [['board', 'Pre-token board'], ['compare', 'Compare ' + (compared().length || '')], ['live', 'Live tokens'], ['aside', 'Set aside']];
    $('tabs').innerHTML = tabs.map(([k, t]) => '<button role="tab" data-tab="' + k + '" aria-selected="' + (S.tab === k) + '">' + t + '</button>').join('');
  }

  /* The evidence above the board: six readings, every protocol's group, and the three tests behind the model. */
  const x1 = (v) => '×' + v.toFixed(2);
  const pctOf = (v) => Math.round(v * 100) + '%';
  const kept = (terms) => terms.filter((t) => t.kept).map((t) => t.name);
  const and = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a.join(''));
  const curve = () => 'e<sup>' + R.fit.value.b[0].toFixed(2) + '</sup> × TVL' + (R.fit.keep[0] ? '<sup>' + R.fit.value.b[1].toFixed(2) + '</sup>' : '') + kept(R.fit.terms).slice(1).map((t) => ' × a ' + t + ' factor').join('');
  function courts(filtered, strip) {
    const F = R.fit, O = F.odds, H = F.honest, n = (x) => x.length, count = (f) => R.rows.filter(f).length, fail = (T) => !T[T.length - 1].kept;
    const card = (t, big, sub) => '<div class="kpi"><h3>' + t + '</h3><b class="num">' + big + '</b><p>' + sub + '</p></div>';
    let h = '<div class="kpis">' +
      card('Out-of-sample miss', x1(F.best.wf), 'walk-forward median: fit on ' + F.old + ' older peers, tested on ' + F.neu + ' newer; flat multiple ' + x1(F.terms[0].wf) + '; 5-fold ' + x1(F.best.cv)) +
      card('Range honesty', pctOf(H[0].wf) + ' · ' + pctOf(H[1].wf), 'of newer peers inside the printed 50% · 80% bands; 5-fold ' + pctOf(H[0].cv) + ' · ' + pctOf(H[1].cv)) +
      card('Token odds, walk-forward', 'Brier ' + O.best.wf.brier.toFixed(3), 'base rate ' + O.terms[0].wf.brier.toFixed(3) + '; AUC ' + O.best.wf.auc.toFixed(2) + ' walk\u2011forward, ' + O.best.cv.auc.toFixed(2) + ' 5-fold') +
      card('Terms kept', n(kept(F.terms)) + ' of ' + (n(F.terms) - 1) + ' · ' + n(kept(O.terms)) + ' of ' + (n(O.terms) - 1), 'value · odds: each kept only if it lowers both held-out errors; ' + (fail(F.terms) && fail(O.terms) ? 'the placebos fail' : 'a placebo passed')) +
      card('Farm now', count((r) => r.plan.verdict === 'Farm') + ' of ' + n(R.rows), 'pay $' + R.hourly + ' an hour after gas and a ' + tb() + ' T\u2011bill from $5,000 or less; ' + count((r) => r.plan.verdict === 'Size up') + ' more with up to $25,000') +
      card('Watchlist covered', count((r) => r.watch) + ' / ' + R.watchlist, '+' + (n(R.rows) - R.watchlist) + ' more with no token on record, off the list above ' + FLOOR + ' or under it') + '</div>' + strip;
    if (filtered) return h;
    const aside = (re) => R.aside.filter((x) => re.test(x.reason)).length;
    const parts = [['Ranked: watchlist', count((r) => r.watch), '#a3245e'], ['Ranked: off list, over ' + FLOOR, count((r) => scopeOf(r) === 'offlist'), '#d76c9e'], ['Ranked: early, under ' + FLOOR, count((r) => scopeOf(r) === 'early'), '#efb2cd'],
      ['Token trades: the priced peers', n(R.trading), '#1f5fa8'], ['Token recorded, no market cap', n(R.recorded), '#8fb0d4'], ['Set aside: exchanges', aside(/Exchange/), '#5a6672'], ['Set aside: bridged or staked', aside(/staked/i), '#98a3ad'], ['Set aside: versioned', aside(/Versioned/), '#c9d0d6']];
    const big = R.aside.slice().sort((a, b) => b.p.tvl_usd - a.p.tvl_usd).slice(0, 5).map((x) => esc(x.p.name) + ' (' + money(x.p.tvl_usd) + ')');
    h += '<div class="acct"><section class="panel"><h2>Every one of ' + R.total + ' protocols, in exactly one group</h2><div class="ledger">' + parts.map((p) => '<span style="width:' + (100 * p[1] / R.total).toFixed(2) + '%;background:' + p[2] + '"></span>').join('') + '</div>' +
      '<dl class="keys">' + parts.map((p) => '<dt><i style="background:' + p[2] + '"></i>' + p[0] + '</dt><dd class="num">' + p[1] + '</dd>').join('') + '</dl></section>' +
      '<section class="panel note"><h2>Never ranked: ' + n(R.aside) + ' set aside</h2><p>' + big.join(', ') + ' and the rest record no token, but they are exchanges or bridged, staked or versioned products, which the watchlist rule excludes at any size. Ranking them as pre-token would not be a radar. <button class="link" data-tab="aside">See all ' + n(R.aside) + '</button></p></section></div>';
    const tr = (cells) => '<tr>' + cells.join('') + '</tr>', td = (v) => '<td class="r num">' + v + '</td>';
    const verdict = (t) => (t.kept === undefined ? '<td class="quiet">baseline</td>' : t.kept ? '<td class="ok">kept</td>' : /placebo/.test(t.name) ? '<td class="down">rejected</td>' : '<td class="quiet">not kept</td>');
    const name = (t) => '<td>' + (t.kept === undefined ? '' : '+ ') + t.name + '</td>';
    const court = (title, q, cols, body, foot) => '<section class="panel"><h3>' + title + '</h3><h2>' + q + '</h2><table class="mini"><thead><tr>' + cols.map((c, i) => '<th' + (i ? ' class="r"' : '') + '>' + c + '</th>').join('') + '</tr></thead><tbody>' + body + '</tbody></table><p>' + foot + '</p></section>';
    return h + '<div class="courts">' +
      court('Value model · terms added in order', 'Median miss of the value if launched, held out', ['Term', '5-fold', 'Walk-fwd', ''], F.terms.map((t) => tr([name(t), td(x1(t.cv)), td(x1(t.wf)), verdict(t)])).join(''),
        'Fitted on the ' + F.n + ' trading peers with TVL, exchanges left out: ' + curve() + '. A term stays only if it lowers both misses' + (n(F.terms.filter((t) => t.kept === false && t.cv < F.best.cv)) ? '; ' + and(F.terms.filter((t) => t.kept === false && t.cv < F.best.cv).map((t) => t.name)) + ' lower the 5-fold one alone, so one test is not enough.' : '.')) +
      court('Token odds · terms added in order', 'Brier score, lower is better (AUC)', ['Term', '5-fold', 'Walk-fwd', ''], O.terms.map((t) => tr([name(t), td(t.cv.brier.toFixed(3) + ' (' + t.cv.auc.toFixed(2) + ')'), td(t.wf.brier.toFixed(3) + ' (' + t.wf.auc.toFixed(2) + ')'), verdict(t)])).join(''),
        O.n + ' protocols that could rank or already record a token (' + O.withToken + ' do). The brief\'s three signals go first. A sibling token: another protocol whose name starts with the same word records one. Walk-forward fits the undated and the older 60%, then scores the ' + O.neu + ' listed after them.') +
      court('Range honesty', 'Do the printed bands hold what they say?', ['Band', 'Stated', '5-fold', 'Walk-fwd'], [['P25–P75', '50%'], ['P10–P90', '80%']].map(([b, s], i) => tr(['<td>' + b + '</td>', td(s), td(pctOf(H[i].cv)), td(pctOf(H[i].wf))])).join('') +
        tr(['<td>Rank range</td>', '<td class="r" colspan="3">the middle 90 of 100 bootstrap refits of both fits</td>']),
        'Each band is checked on peers it was built without. On newer peers the 80% band holds ' + pctOf(H[1].wf) + (H[1].wf < 0.72 ? ', fewer than stated, so read each value with its whole range.' : ', close to what it states.')) + '</div>';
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
  const dep = (v) => (v === Infinity ? 'none, under T-bills' : M.usd(v)), tb = () => +(R.tbill * 100).toFixed(2) + '%';
  const cap = (pl) => M.usd(pl.capital) + (pl.need === Infinity ? ' at most, idle funds only' : '');
  const verdictChip = (pl) => '<span class="verdict v' + VERDICTS.indexOf(pl.verdict) + '">' + pl.verdict + '</span><div class="psub nw">' + esc(pl.chain) + (S.chain && S.chain !== pl.chain ? ' (plan chain)' : '') + ', ' + (pl.verdict !== 'Watch' ? M.usd(pl.capital) : pl.need === Infinity ? 'under T-bills' : 'needs ' + M.usd(pl.need)) + '</div>';
  /** The evidence strip: each claim, checked on every load. */
  function evidence(watch) {
    const lens = R.rows.flatMap((r) => r.plan.steps.map((s) => M.stepFull(s).length));
    const gate = R.rows.length >= 100 && watch === R.watchlist && R.rows.every((r, i) => r.rank === i + 1 && (!i || r.iv.value <= R.rows[i - 1].iv.value)) && Math.min(...lens) >= 20 && Math.max(...lens) <= 600 &&
      R.rows.every((r) => r.plan.steps.every((s) => s.day && s.min >= 0) && Math.abs(r.plan.steps.reduce((t, s) => t + s.min, 0) - r.plan.hours * 60) < 0.01);   // plans dated, minutes add up
    const item = (ok, b, t) => '<li class="' + (ok ? 'ok' : 'down') + '"><b>' + b + '</b> ' + t + '</li>';
    const placebo = !R.fit.terms[R.fit.terms.length - 1].kept && !R.fit.odds.terms[R.fit.odds.terms.length - 1].kept;
    return '<ul class="strip">' + item(SUM === window.BOARD_CHECKSUM, 'checksum ' + SUM, '= board.json') + item(gate, 'ranks 1–' + R.rows.length, 'values never rise, plans add up') +
      item(watch === R.watchlist, 'watchlist ' + watch + '/' + R.watchlist, '') + item(R.rows.length + R.trading.length + R.recorded.length + R.aside.length === R.total, 'ledger ' + R.total + '/' + R.total, '') +
      item(R.fit.best.cv < R.fit.terms[0].cv && R.fit.best.wf < R.fit.terms[0].wf, 'value', 'beats a flat multiple twice') + item(placebo, 'placebos', placebo ? 'rejected' : 'kept: check the fit') +
      item(R.fit.honest[1].wf >= 0.72, '80% band', 'holds ' + pctOf(R.fit.honest[1].wf) + ' of newer peers') + '</ul>';
  }
  function renderBoard(rows) {
    const watch = R.rows.filter((r) => r.watch).length, off = R.rows.filter((r) => scopeOf(r) === 'offlist').length;
    const seg = (key, val, label) => '<button data-' + key + '="' + val + '" aria-pressed="' + (S[key] === val) + '">' + label + '</button>';
    const filtered = S.q || S.cat || S.chain || S.scope !== 'all' || S.trend !== 'all' || S.verdict;
    let h = '<h1>' + R.rows.length + ' protocols with no token on record, ranked by implied value</h1>' +
      '<p class="lede"><b>Implied value</b> = value if a token launches (' + curve() + ', a Huber fit on ' + R.fit.n + ' trading peers) × token odds (a logistic fit on ' + and(kept(R.fit.odds.terms)) + '). TVL, 7-day growth and no-token age all come from the snapshot; every coefficient is refitted here and tested held out. A model estimate, not a price. ' +
      'All ' + R.watchlist + ' watchlist protocols plus ' + (R.rows.length - watch) + ' more: ' + off + ' over the ' + FLOOR + ' floor that the house list leaves out and ' + (R.rows.length - watch - off) + ' early ones under it. Keys: / search, Enter open, c compare.' +
      (S.chain ? ' A protocol matches ' + esc(S.chain) + ' if it lists that chain; its plan farms on the cheapest of its first three.' : '') + '</p>' + courts(filtered, evidence(watch)) +
      '<div class="filters"><label class="field">Search<input id="q" type="search" value="' + esc(S.q) + '" placeholder="Search protocols"></label>' +
      '<label class="field">Category<select id="cat">' + options(tally(R.rows.map((r) => r.p.category || 'Uncategorised')), S.cat, 'All categories') + '</select></label>' +
      '<label class="field">Chain<select id="chain">' + options(tally(R.rows.flatMap((r) => r.p.chains)).filter((c) => c[1] > 1), S.chain, 'All chains') + '</select></label>' +
      '<label class="field">7-day TVL<select id="trend">' + [['all', 'Any'], ['up', 'Growing'], ['down', 'Shrinking']].map(([v, t]) => '<option value="' + v + '"' + (S.trend === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
      '<label class="field">Farm verdict<select id="verdict">' + options(VERDICTS.map((v) => [v, R.rows.filter((r) => r.plan.verdict === v).length]), S.verdict, 'Any verdict') + '</select></label>' +
      '<div class="field">Scope<div class="seg">' + seg('scope', 'all', 'All') + seg('scope', 'watch', 'Watchlist') + seg('scope', 'offlist', 'Off list') + seg('scope', 'early', 'Under ' + FLOOR) + '</div></div></div>';
    const sortName = { rank: 'rank', name: 'name', tvl: 'TVL', change: '7-day change', days: 'days listed with no token', value: 'implied value', odds: 'token odds', launch: 'value if it launches', per1k: 'expected value per $1k held', verdict: 'farm verdict', chain: 'farm chain' }[S.sort] || 'rank';
    h += '<div class="sheet"><div class="caption"><span>Showing <b class="num">' + rows.length + '</b> of ' + R.rows.length + ', by ' + sortName + (S.dir === 'desc' ? ' ↓' : '') + '; ' + VERDICTS.map((v) => '<b class="num">' + rows.filter((r) => r.plan.verdict === v).length + '</b> ' + v).join(', ') +
      (filtered ? '. <button class="link" data-clear>Clear filters</button>' : '') + '</span><span><label>Users get <input id="share" type="number" min="1" max="50" value="' + esc(S.share) + '">% of launch value</label>; <label>T-bills pay <input id="tbill" type="number" min="0" max="20" value="' + esc(S.tbill) + '">%</label>; <label>your hour is worth $<input id="hour" type="number" min="1" max="500" value="' + esc(S.hour) + '"></label>' +
      (S.share !== DEFAULTS.share || S.hour !== DEFAULTS.hour || S.tbill !== DEFAULTS.tbill ? ' <span class="down">(changed from board.json)</span>' : '') + '</span><button class="btn" data-csv title="Download the rows on screen as CSV">CSV</button></div><table><thead><tr>' + th('rank', 'Rank') + th('name', 'Protocol') + th('tvl', 'TVL', 'r') + th('change', '7d', 'r') + th('days', 'Listed', 'r hide-s') +
      th('odds', 'Odds', 'r hide-s') + th('launch', 'If it launches', 'r hide-s') + th('value', 'Implied value, P25–P75') + th('per1k', 'Per $1k', 'r') + th('verdict', 'Farm verdict') + '</tr></thead><tbody>';
    if (!rows.length) h += '<tr><td colspan="10" class="empty">No protocol matches these filters. <button class="link" data-clear>Clear filters</button> to see all ' + R.rows.length + '.</td></tr>';
    for (const r of rows) {
      const tag = (r.watch ? '<span class="tag w">Watchlist</span>' : r.above ? '<span class="tag o">Off list</span>' : '') + (r.iv.sibling.length ? '<span class="tag s" title="' + esc(r.iv.sibling.join(', ')) + ' records a token">Sibling token</span>' : '');
      const lo = logPos(Math.max(VMIN, r.iv.low)) * 100, hi = Math.min(100, logPos(r.iv.high) * 100);
      h += '<tr data-slug="' + esc(r.p.slug) + '" tabindex="0"' + (S.p === r.p.slug ? ' aria-current="true"' : '') + '><td class="rank num">' + r.rank + '<div class="psub">' + r.rankLow + '–' + r.rankHigh + '</div></td>' +
        '<td><div class="pname">' + esc(r.p.name) + tag + '</div><div class="psub where">' + esc(where(r.p)) + '</div></td>' +
        '<td class="r num">' + money(r.p.tvl_usd) + '</td><td class="r">' + pct(r.p.change_7d) + '</td><td class="r num hide-s">' + age(r.iv.days) + '</td>' +
        '<td class="r num hide-s">' + pctOf(r.iv.odds) + '</td><td class="r num hide-s">' + money(r.iv.ifLaunched) + '</td>' +
        '<td><div class="value"><div class="track" title="Bar: P25–P75, ' + money(r.iv.low) + ' to ' + money(r.iv.high) + '. P10–P90: ' + money(r.iv.low80) + ' to ' + money(r.iv.high80) + '"><span class="range" style="left:' + lo.toFixed(1) + '%;width:' + Math.max(1, hi - lo).toFixed(1) + '%"></span><span class="fill" style="width:' + (logPos(r.iv.value) * 100).toFixed(1) + '%"></span></div><b class="num">' + money(r.iv.value) + '</b></div><div class="psub num">' + money(r.iv.low) + ' – ' + money(r.iv.high) + '</div></td>' +
        '<td class="r num">$' + r.plan.exp1k.toFixed(2) + '</td><td>' + verdictChip(r.plan) + '</td></tr>';
    }
    return h + '</tbody></table></div>';
  }

  /* Live tokens: the trading protocols and the recorded-only count. */
  function simpleTable(cols, rows) {
    return '<div class="sheet"><table><thead><tr>' + cols.map((c) => '<th class="' + (c[2] || '') + '"><span class="th">' + c[0] + '</span></th>').join('') + '</tr></thead><tbody>' +
      (rows.length ? rows.map((r) => '<tr>' + cols.map((c) => '<td class="' + (c[2] || '') + '">' + c[1](r) + '</td>').join('') + '</tr>').join('') : '<tr><td class="empty" colspan="' + cols.length + '">Nothing matches the search.</td></tr>') + '</tbody></table></div>';
  }
  const hit = (p) => !S.q || (p.name + ' ' + p.category).toLowerCase().includes(S.q.toLowerCase());
  const searched = () => (S.q ? '<p class="quiet">Filtered by “' + esc(S.q) + '”. <button class="link" data-clear>Clear filters</button></p>' : '');
  function renderLive() {
    const peers = R.trading.filter(hit).sort((a, b) => b.mcap_usd - a.mcap_usd);
    const resid = (p) => p.mcap_usd / Math.exp(M.lnCap(R.fit.value, p, R.as_of));
    return '<h1>' + R.trading.length + ' protocols whose token already trades</h1>' + searched() + '<p class="lede">Kept off the board. The ' + R.fit.n + ' with TVL that are not exchanges are the peers the value model is fitted on.</p>' +
      simpleTable([['Protocol', (p) => '<b>' + esc(p.name) + '</b>'], ['Category', (p) => esc(p.category || '')], ['TVL', (p) => money(p.tvl_usd), 'r num'], ['Market cap', (p) => money(p.mcap_usd), 'r num'], ['Mcap / TVL', (p) => (p.mcap_usd / p.tvl_usd).toFixed(2) + '×', 'r num'], ['Cap against the fit', (p) => (p.category === 'CEX' ? 'exchange, not fitted' : x1(resid(p))), 'r num']], peers) +
      '<p class="quiet">Another ' + R.recorded.length + ' record a CoinGecko id or symbol but no market cap: they are not ranked and stay out of the size curve, but count as having a token in the odds fit.</p>';
  }
  function renderAside() {
    const list = R.aside.filter((x) => hit(x.p)).sort((a, b) => b.p.tvl_usd - a.p.tvl_usd);
    return '<h1>' + R.aside.length + ' tokenless protocols set aside</h1>' + searched() + '<p class="lede">No token on record, but the watchlist rule excludes their kind at any size (exchanges, staked or bridged products, versioned deployments).</p>' +
      simpleTable([['Protocol', (x) => '<b>' + esc(x.p.name) + '</b>'], ['Category', (x) => esc(x.p.category || '')], ['TVL', (x) => money(x.p.tvl_usd), 'r num'], ['Reason', (x) => esc(x.reason)]], list);
  }

  /* Detail drawer for one protocol. */
  function renderDrawer(r) {
    const iv = r.iv, pl = r.plan, p = r.p;
    const cat = R.fit.value.byCat[p.category], b = R.fit.value.b;
    let run = p.tvl_usd;
    const factor = (label, x, note) => { run *= x; return '<tr><td>' + label + '<div class="psub">' + note + '</div></td><td class="r num">×' + x.toFixed(3) + '</td><td class="r num">' + money(run) + '</td></tr>'; };
    const inCmp = compared().includes(p.slug);
    return '<div class="close"><button class="btn" data-cmp="' + esc(p.slug) + '">' + (inCmp ? 'Remove from compare' : 'Add to compare') + '</button> <button class="btn" data-close>Close</button></div><div class="quiet num">Rank ' + r.rank + ' of ' + R.rows.length + ', ' + r.rankLow + ' to ' + r.rankHigh + ' in 90 of 100 bootstrap refits of both fits' + (r.watch ? ' <span class="tag w">Watchlist</span>' : r.above ? ' <span class="tag o">Over ' + FLOOR + ', off list</span>' : ' <span class="tag a">Under ' + FLOOR + '</span>') + '</div>' +
      '<h2 id="d-title">' + esc(p.name) + '</h2><div class="chain-list">' + esc(p.category || 'Uncategorised') + ' on ' + esc(p.chains.join(', ')) + '</div>' +
      '<div class="big num">' + money(iv.value) + '</div><div class="quiet">Implied value (odds-weighted). The value model\'s held-out errors give it a P25–P75 band of ' + money(iv.low) + ' to ' + money(iv.high) + ' and a P10–P90 band of ' + money(iv.low80) + ' to ' + money(iv.high80) + ', with the odds held at ' + pctOf(iv.odds) + '; the rank range above also refits the odds. If it launches, ' + money(iv.ifLaunched) + '. Listed ' + (iv.days === null ? 'on an unknown date' : age(iv.days) + ' ago') + ' with no token on record.</div>' +
      '<h3>How the value is built</h3><table class="mini"><thead><tr><th>Step</th><th class="r">Factor</th><th class="r">Value</th></tr></thead><tbody>' +
      '<tr><td>TVL in the snapshot</td><td></td><td class="r num">' + money(p.tvl_usd) + '</td></tr>' +
      factor(R.fit.keep[0] ? 'Size curve' : 'Flat multiple', iv.base / p.tvl_usd, 'e<sup>' + b[0].toFixed(2) + '</sup> × TVL' + (R.fit.keep[0] ? '<sup>' + b[1].toFixed(2) + '</sup>' : '') + ', Huber fit on ' + R.fit.n + ' trading peers: what a peer of this size trades at') +
      iv.parts.map((x) => factor(x.name[0].toUpperCase() + x.name.slice(1), x.f, 'a fitted term that passed both held-out tests')).join('') +
      '<tr><td>= Value if it launches<div class="psub">kept: ' + and(kept(R.fit.terms)) + '; the other ' + R.fit.terms.filter((t) => t.kept === false).length + ' terms failed a held\u2011out test</div></td><td></td><td class="r num">' + money(iv.ifLaunched) + '</td></tr>' +
      '<tr><td><b>× token odds = implied value</b><div class="psub">logistic fit on ' + and(kept(R.fit.odds.terms)) + '</div><div class="psub">This protocol: ' + (iv.days === null ? 'no listing date (' + R.fit.odds.noDate[0] + ' of ' + R.fit.odds.noDate[1] + ' undated protocols in the fit record a token)' : iv.days + ' days listed') + ', 7-day ' + (p.change_7d === null ? 'n/a' : (p.change_7d >= 0 ? '+' : '') + p.change_7d.toFixed(2) + '%') + (iv.sibling.length ? '; ' + esc(iv.sibling[0]) + ' records a token, so the launch these odds count may be that token, not a new one' : '') + '</div></td><td class="r num">×' + iv.odds.toFixed(3) + '</td><td class="r num"><b>' + money(iv.value) + '</b></td></tr></tbody></table>' +
      '<p class="quiet">' + (cat ? cat.n + ' ' + esc(p.category) + ' peers trade, led by ' + cat.peers.slice(0, 2).map((q) => esc(q.name) + ' at ' + q.multiple.toFixed(2) + '× TVL').join(' and ') : 'No ' + esc(p.category || '') + ' protocol trades yet') + (R.fit.keep[2] ? '; their premium is in the value.' : '; a category premium failed the held-out tests, so they are context, not inputs.') + '</p>' +
      '<h3>Farm plan</h3><dl class="facts"><div><dt>Farm on</dt><dd>' + esc(pl.chain) + '</dd></div><div><dt>Capital</dt><dd class="num">' + cap(pl) + '</dd></div>' +
      '<div><dt>Expected per $1,000</dt><dd class="num">' + M.usd(pl.exp1k) + ' vs ' + M.usd(pl.bill1k) + ' in T-bills</dd></div></dl>' +
      '<p>' + verdictChip(pl).split('<div')[0] + ' ' + esc(pl.why[0].toUpperCase() + pl.why.slice(1)) + '. If it launches at ' + [iv.low, iv.value, iv.high].map((v) => money(iv.ifLaunched * v / iv.value)).join(' / ') + ' (the if-launched value and its middle-half band), the plan nets <b class="num">' + pl.scenarios.map((v) => (v < 0 ? '−' : '') + M.usd(Math.abs(v))).join(' / ') + '</b> after gas, bridging and the T-bill interest given up.</p>' +
      '<h3>Timeline: ' + pl.hold + ' days from the snapshot day</h3><table class="mini plan"><thead><tr><th>When</th><th>Step</th><th class="r">Cash</th><th class="r">Time</th></tr></thead><tbody>' +
      pl.steps.map((s, i) => '<tr><td class="num">' + esc(s.day) + '</td><td><b>' + (i + 1) + '.</b> ' + esc(s.text) + '.<div class="psub">' + esc(s.cost) + (s.time === s.min + ' minutes' ? '' : '; ' + esc(s.time)) + '</div></td><td class="r num">' + (s.usd ? M.usd(s.usd) : '–') + '</td><td class="r num">' + (s.min ? s.min + ' min' : '–') + '</td></tr>').join('') +
      '<tr><td></td><td><b>Total</b>, with ' + M.usd(pl.capital) + ' deployed for ' + pl.hold + ' days</td><td class="r num"><b>' + M.usd(pl.steps.reduce((t, s) => t + s.usd, 0)) + '</b></td><td class="r num"><b>' + Math.round(pl.hours * 60) + ' min</b></td></tr></tbody></table>';
  }

  /** Up to four protocols side by side. */
  function renderCompare() {
    const list = compared().map((s) => BY_SLUG.get(s));
    if (!list.length) return '<h1>Compare protocols</h1><p class="lede">Open a protocol on the board and choose Add to compare. Up to four sit side by side here.</p>';
    const rows = [['Rank', (r) => r.rank + ' of ' + R.rows.length], ['Category', (r) => esc(r.p.category || '')], ['TVL', (r) => money(r.p.tvl_usd)], ['7-day TVL', (r) => pct(r.p.change_7d)],
      ['Listed, no token', (r) => age(r.iv.days)], ['If it launches', (r) => money(r.iv.ifLaunched)],
      ['Implied value', (r) => '<b>' + money(r.iv.value) + '</b>'], ['P25–P75 band', (r) => money(r.iv.low) + ' to ' + money(r.iv.high)], ['P10–P90 band', (r) => money(r.iv.low80) + ' to ' + money(r.iv.high80)], ['Token odds', (r) => pctOf(r.iv.odds)],
      ['Farm verdict', (r) => verdictChip(r.plan).split('<div')[0]], ['Farm on', (r) => esc(r.plan.chain)], ['Capital', (r) => cap(r.plan)], ['Gas', (r) => M.usd(r.plan.gas) + ', ' + r.plan.txs + ' transactions'], ['Your time', (r) => Math.round(r.plan.hours * 60) + ' minutes over ' + r.plan.hold + ' days'],
      ['Expected per $1,000', (r) => M.usd(r.plan.exp1k)], ['T-bill on $1,000', (r) => M.usd(r.plan.bill1k) + ' at ' + tb() + ' for ' + r.plan.hold + ' days'], ['Deposit for $' + R.hourly + ' an hour', (r) => dep(r.plan.need)], ['Break-even deposit', (r) => dep(r.plan.breakEven)]];
    const best = list.reduce((b, r) => (r.plan.need < b.plan.need ? r : b));
    return '<h1>Comparing ' + list.length + ' protocols</h1><p class="lede">' + (best.plan.need === Infinity ? 'None of these pays more than T-bills.' : esc(best.p.name) + ' needs the smallest deposit for $' + R.hourly + ' an hour after gas and the T-bill: ' + M.usd(best.plan.need) + ', planned as ' + M.usd(best.plan.capital) + '.') + '</p>' +
      '<div class="sheet"><table class="cmp"><thead><tr><th></th>' + list.map((r) => '<th>' + esc(r.p.name) + (r.watch ? '<span class="tag w">Watchlist</span>' : r.above ? '<span class="tag o">Off list</span>' : '') + '<div class="psub"><button class="link" data-cmp="' + esc(r.p.slug) + '">Remove</button></div></th>').join('') + '</tr></thead><tbody>' +
      rows.map(([label, f]) => '<tr><th scope="row">' + label + '</th>' + list.map((r) => '<td class="num">' + f(r) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  }

  let lastRow = null;
  function render(prevP) {
    applyAssumptions();
    renderBar();
    const rows = visible();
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

  /* Delegated listeners for every control. */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab],[data-sort],[data-scope],[data-clear],[data-close],[data-cmp],[data-csv],tr[data-slug]');
    if (!t) { if (e.target.id === 'scrim') set({ p: '' }); return; }
    if (t.dataset.cmp) toggleCmp(t.dataset.cmp);
    else if ('csv' in t.dataset) downloadCsv(visible());
    else if (t.dataset.tab) set({ tab: t.dataset.tab, p: '' });
    else if (t.dataset.sort) set({ sort: t.dataset.sort, dir: S.sort === t.dataset.sort ? (S.dir === 'asc' ? 'desc' : 'asc') : ['rank', 'name', 'chain'].includes(t.dataset.sort) ? 'asc' : 'desc' });
    else if (t.dataset.scope) set({ scope: t.dataset.scope });
    else if ('clear' in t.dataset) set({ q: '', cat: '', chain: '', scope: 'all', trend: 'all', verdict: '' });
    else if ('close' in t.dataset) set({ p: '' });
    else if (t.dataset.slug) { lastRow = t.dataset.slug; set({ p: t.dataset.slug }); }
  });
  /** Keys: / search, Enter opens, c compares, Esc closes. */
  document.addEventListener('keydown', (e) => {
    const slug = S.p || (e.target.dataset && e.target.dataset.slug);
    if (e.key === 'Escape' && S.p) set({ p: '' });
    else if (/^(INPUT|SELECT)$/.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
    else if (e.key === 'Enter' && e.target.matches('tr[data-slug]')) { lastRow = e.target.dataset.slug; set({ p: e.target.dataset.slug }); }
    else if (e.key === '/' && $('q')) { e.preventDefault(); $('q').focus(); }
    else if (e.key === 'c' && slug) toggleCmp(slug);
  });
  document.addEventListener('change', (e) => { if (['cat', 'chain', 'trend', 'verdict', 'share', 'hour', 'tbill'].includes(e.target.id)) set({ [e.target.id]: e.target.value }); });
  let typing;
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'q') return;
    clearTimeout(typing);
    typing = setTimeout(() => set({ q: e.target.value }), 250);
  });
  render('');
})();
