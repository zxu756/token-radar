// Token Radar: ranks the snapshot's protocols that record no token by what their launch would be worth.
//
// Node 22, standard library only, no network. Reads /input/snapshot.json (or --input <file|dir>) and
// writes to /output (or MAKEFUN_OUTPUT_DIR / --output):
//   board.json   the ranked rows, each with its implied value, the model behind it and a farm plan
//   data.js      the snapshot and board.json's checksum, for the page to rebuild and compare against
//   dashboard/   the static page, copied from this repository
//   screenshots/ the three screenshots, copied from this repository
//   dossier.json what the judge reads, written last by the vendored make.fun library
//
// The model lives in dashboard/model.js so the page runs the very code that wrote board.json.
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const Model = createRequire(import.meta.url)('./dashboard/model.js');

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|dir>`);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
if (!Array.isArray(snapshot.protocols) || !Array.isArray(snapshot.watchlist)) fail('snapshot has no protocols or watchlist');

const radar = Model.buildRadar(snapshot);
/** board.json's rows: the gate's fields first, then the model and the farm plan behind each value. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rows = radar.rows.map((r: any) => ({
  rank: r.rank, slug: r.p.slug, name: r.p.name, implied_value_usd: r.iv.value,
  farm_steps: r.plan.steps.map(Model.stepText),
  token_status: 'no token on record', watchlist: r.watch, category: r.p.category, chains: r.p.chains,
  tvl_usd: r.p.tvl_usd, change_7d: r.p.change_7d, listed_at: r.p.listed_at, days_without_token: r.iv.days,
  model: {
    value_if_launched_usd: Math.round(r.iv.ifLaunched), value_terms: radar.fit.terms.filter((t: any) => t.kept).map((t: any) => t.name),
    coefficients: radar.fit.value.b.map((b: number) => +b.toFixed(4)), category_peers: r.iv.peers,
    token_odds: +r.iv.odds.toFixed(4), odds_terms: radar.fit.odds.terms.filter((t: any) => t.kept).map((t: any) => t.name),
    band_p25_p75_usd: [r.iv.low, r.iv.high], band_p10_p90_usd: [r.iv.low80, r.iv.high80], bootstrap_rank_range: [r.rankLow, r.rankHigh],
  },
  farm: {
    verdict: r.plan.verdict, chain: r.plan.chain, capital_usd: r.plan.capital, gas_usd: +r.plan.gas.toFixed(2), hours: +r.plan.hours.toFixed(2),
    hold_days: r.plan.hold, expected_per_1k_usd: +r.plan.exp1k.toFixed(2), per_hour_usd: +r.plan.perHour.toFixed(2),
    t_bill_given_up_usd: +r.plan.bill.toFixed(2), capital_for_hourly_rate_usd: r.plan.need === Infinity ? null : Math.round(r.plan.need),
    break_even_usd: r.plan.breakEven === Infinity ? null : Math.round(r.plan.breakEven),
  },
}));

/** The gate's rows, checked here first: coverage, ranks 1..N, values never rising, farm step lengths. */
function boardIssue(): string | null {
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows`;
  const slugs = new Set(rows.map((r: { slug: string }) => r.slug));
  const missing = snapshot.watchlist.filter((s: string) => !slugs.has(s));
  if (missing.length > 0) return `watchlist slugs missing: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.rank !== i + 1) return `row ${i} has rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug}: implied value ${r.implied_value_usd}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1].implied_value_usd) return `${r.slug} outranks the row above it`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug}: ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug}: a farm step of ${s.trim().length} characters`;
  }
  if (rows[0].implied_value_usd === rows[rows.length - 1].implied_value_usd) return 'every row has the same implied value';
  return null;
}
const issue = boardIssue();
if (issue !== null) fail(`the board would fail the gate: ${issue}`);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ as_of: radar.as_of, model: 'token-radar comps-1', rows })}\n`);
writeFileSync(join(out, 'data.js'), `window.SNAPSHOT=${JSON.stringify(snapshot)};\nwindow.BOARD_CHECKSUM=${JSON.stringify(Model.checksum(radar))};\n`);

/** Copy a directory's regular files (no dot files) into `to`, in name order. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort();
  for (const n of names) copyFileSync(join(from, n), join(to, n));
  return names;
}

const page = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) fail(`screenshots/ holds ${shots.length} images: hand in the board, a detail view and a filtered view`);

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

process.stdout.write(
  `token radar: ${radar.total} protocols: ${rows.length} ranked with no token on record (${radar.watchlist} watchlist), ` +
    `${radar.trading.length} trading, ${radar.recorded.length} token recorded, ${radar.aside.length} set aside\n` +
    `token radar: value terms ${radar.fit.terms.filter((t: any) => t.kept).map((t: any) => t.name).join(', ')} over ${radar.fit.n} peers, held-out miss x${radar.fit.best.cv.toFixed(2)} 5-fold, x${radar.fit.best.wf.toFixed(2)} walk-forward; ` +
    `wrote board.json, data.js, dashboard/ (${page.length} files), screenshots/ (${shots.length}) and dossier.json to ${out}\n`,
);
