#!/usr/bin/env node
// Builds data/market/returns.json (ReturnsFile, src/engine/types.ts) from the raw
// source files in data/market/raw/ (see data/market/raw/SOURCES.md).
// Node built-ins only. Exits non-zero if parsing or validation fails.
//
//   npm run market-data            build + validate + write
//   npm run market-data -- --check build + validate, do not write

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'data/market/raw');
const OUT = join(ROOT, 'data/market/returns.json');
const FIRST_YEAR = 1928;
const SERIES_IDS = ['sp500', 'smallCap', 'intl', 'tbill', 'tbond10', 'baa', 'cpi'];
const CHECK_ONLY = process.argv.includes('--check');

const errors = [];
const fail = (msg) => errors.push(msg);
const pct = (x) => (x * 100).toFixed(2) + '%';

// ------------------------------------------------------------ helpers

const readLines = (file) => readFileSync(join(RAW, file), 'utf8').split(/\r?\n/);
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Minimal RFC-4180 line parser (quoted fields, "" escapes). */
function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const asYear = (s) => {
  const n = Number(String(s).trim());
  return Number.isInteger(n) && n >= 1800 && n <= 2200 ? n : null;
};
const asNum = (s) => {
  const t = String(s ?? '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** Find the column whose header matches `label` (normalized, first occurrence). */
function col(header, label, file) {
  const i = header.findIndex((h) => norm(h) === norm(label));
  if (i < 0) throw new Error(`${file}: column "${label}" not found in header [${header.join(' | ')}]`);
  return i;
}

// ------------------------------------------------------------ Damodaran

function parseDamodaran() {
  const file = 'histretSP_Returns_by_year.csv';
  const rows = readLines(file).map(parseCsvLine);
  const updated = rows.find((r) => norm(r[0]) === 'date updated:')?.[1] ?? 'unknown';
  const h = rows.findIndex((r) => norm(r[0]) === 'year' && r.some((c) => norm(c) === norm('S&P 500 (includes dividends)')));
  if (h < 0) throw new Error(`${file}: header row ("Year", "S&P 500 (includes dividends)") not found`);
  const header = rows[h];
  const cols = {
    sp500: col(header, 'S&P 500 (includes dividends)', file),
    tbill: col(header, '3-month T.Bill', file),
    tbond10: col(header, 'US T. Bond (10-year)', file),
    baa: col(header, 'Baa Corporate Bond', file),
    cpi: col(header, 'Inflation Rate', file),
  };
  const data = {};
  for (const id of Object.keys(cols)) data[id] = new Map();
  for (let r = h + 1; r < rows.length; r++) {
    const y = asYear(rows[r][0]);
    if (y === null) break; // end of the annual table (blank row, then averages)
    for (const [id, c] of Object.entries(cols)) {
      const v = asNum(rows[r][c]);
      if (v !== null) data[id].set(y, v); // already decimals in the sheet
    }
  }

  // Cross-check CPI against the FRED sheet bundled in the workbook.
  const f2 = 'histretSP_Inflation_Rate.csv';
  const rows2 = readLines(f2).map(parseCsvLine);
  const h2 = rows2.findIndex((r) => norm(r[0]) === 'observation_date');
  if (h2 < 0) throw new Error(`${f2}: "observation_date" header not found`);
  const series2 = rows2.slice(0, h2).find((r) => /CPIAUCNS/.test(r[0]))?.[1] ?? '';
  let cpiChecked = 0;
  for (let r = h2 + 1; r < rows2.length; r++) {
    const y = asYear(rows2[r][0]);
    if (y === null) break;
    const pctChange = asNum(rows2[r][1]);
    if (pctChange === null || !data.cpi.has(y)) continue;
    if (Math.abs(pctChange / 100 - data.cpi.get(y)) > 1e-6) fail(`CPI ${y}: Returns-by-year ${data.cpi.get(y)} != FRED sheet ${pctChange / 100}`);
    cpiChecked++;
  }
  return { data, updated, cpiConvention: series2, cpiChecked };
}

// ------------------------------------------------------------ French: size portfolios

function parseFrenchSize() {
  const file = 'Portfolios_Formed_on_ME.csv';
  const lines = readLines(file);
  const created = lines[0].match(/(\d{6}) CRSP/)?.[1] ?? 'unknown';
  const s = lines.findIndex((l) => /^\s*Value Weight Returns -- Annual/i.test(l));
  if (s < 0) throw new Error(`${file}: "Value Weight Returns -- Annual" section not found`);
  const header = parseCsvLine(lines[s + 1]);
  const c = col(header, 'Lo 20', file);
  const out = new Map();
  for (let i = s + 2; i < lines.length; i++) {
    const r = parseCsvLine(lines[i]);
    const y = asYear(r[0]);
    if (y === null) break;
    const v = asNum(r[c]);
    if (v === null || v <= -99.99) continue; // missing marker
    out.set(y, v / 100);
  }
  return { data: out, created };
}

// ------------------------------------------------------------ French: international indices

function parseFrenchIntl() {
  const file = 'Ind_all.Dat';
  const lines = readLines(file);
  // The file holds monthly blocks (YYYYMM rows) then annual blocks (YYYY rows) for
  // several variants. We want: "Value-Weight Dollar Returns  All 4 Data Items Not Reqd", annual.
  for (let i = 0; i < lines.length; i++) {
    if (!/Value-Weight\s+Dollar\s+Returns\s+All 4 Data Items Not Reqd/i.test(lines[i])) continue;
    let j = i + 1;
    while (j < lines.length && !/\bMkt\b/.test(lines[j])) j++;
    const hdr = lines[j].trim().split(/\s+/);
    const mktTok = hdr.indexOf('Mkt') + 1; // data rows have the date as token 0
    const first = lines[j + 1]?.trim().split(/\s+/)[0] ?? '';
    if (!/^\d{4}$/.test(first)) continue; // monthly block, keep looking
    const out = new Map();
    for (let k = j + 1; k < lines.length; k++) {
      const t = lines[k].trim().split(/\s+/);
      const y = asYear(t[0]);
      if (y === null || !/^\d{4}$/.test(t[0])) break;
      const v = asNum(t[mktTok]);
      if (v === null || v <= -99.99) continue;
      out.set(y, v / 100);
    }
    return { data: out };
  }
  throw new Error(`${file}: annual "Value-Weight Dollar Returns / All 4 Data Items Not Reqd" block not found`);
}

function parseFrenchDevExUs() {
  const file = 'Developed_ex_US_3_Factors.csv';
  const lines = readLines(file);
  const s = lines.findIndex((l) => /^\s*Annual Factors/i.test(l));
  if (s < 0) throw new Error(`${file}: "Annual Factors" section not found`);
  const header = parseCsvLine(lines[s + 1]);
  const cm = col(header, 'Mkt-RF', file);
  const cr = col(header, 'RF', file);
  const out = new Map();
  for (let i = s + 2; i < lines.length; i++) {
    const r = parseCsvLine(lines[i]);
    const y = asYear(r[0]);
    if (y === null) break;
    const m = asNum(r[cm]);
    const rf = asNum(r[cr]);
    if (m === null || rf === null || m <= -99.99) continue;
    out.set(y, (m + rf) / 100);
  }
  return out;
}

// ------------------------------------------------------------ build

const manifest = JSON.parse(readFileSync(join(RAW, 'manifest.json'), 'utf8'));
const dam = parseDamodaran();
const size = parseFrenchSize();
const intl = parseFrenchIntl();
const devExUs = parseFrenchDevExUs();

const raw = { ...dam.data, smallCap: size.data, intl: intl.data };
const CORE = ['sp500', 'tbill', 'tbond10', 'baa', 'cpi'];

// lastYear = last year present in ALL core Damodaran series (contiguous from 1928).
let lastYear = FIRST_YEAR - 1;
while (CORE.every((id) => raw[id].has(lastYear + 1))) lastYear++;
if (lastYear < FIRST_YEAR) throw new Error('Damodaran series do not start at 1928');
for (const id of CORE) {
  const maxY = Math.max(...raw[id].keys());
  if (maxY > lastYear) console.warn(`note: ${id} has data to ${maxY} but core series are only complete to ${lastYear}`);
}

const n = lastYear - FIRST_YEAR + 1;
const series = {};
const proxied = {};
const firstReal = {};
const lastReal = {};
for (const id of SERIES_IDS) {
  const vals = [];
  const prox = [];
  for (let y = FIRST_YEAR; y <= lastYear; y++) {
    if (raw[id].has(y)) vals.push(raw[id].get(y));
    else if (id === 'smallCap' || id === 'intl') {
      vals.push(raw.sp500.get(y)); // documented proxy: US large cap
      prox.push(y);
    } else {
      fail(`${id}: missing ${y}`);
      vals.push(NaN);
    }
  }
  series[id] = vals.map((v) => Math.round(v * 1e6) / 1e6);
  if (prox.length) proxied[id] = prox;
  const real = [...raw[id].keys()].filter((y) => y >= FIRST_YEAR && y <= lastYear);
  firstReal[id] = Math.min(...real);
  lastReal[id] = Math.max(...real);
}

// ------------------------------------------------------------ validate

for (const id of SERIES_IDS) {
  const v = series[id];
  if (v.length !== n) fail(`${id}: ${v.length} values, expected ${n}`);
  v.forEach((x, i) => {
    const y = FIRST_YEAR + i;
    if (typeof x !== 'number' || !Number.isFinite(x)) fail(`${id}[${y}] is not a finite number`);
    // Plausibility bounds. smallCap gets a wider upper bound: the bottom size quintile
    // genuinely returned +171.6% in 1933 (Damodaran's bottom decile: +146.6%).
    else if (id === 'cpi' ? x < -0.15 || x > 0.2 : x <= -1 || x >= (id === 'smallCap' ? 2.0 : 1.5)) fail(`${id}[${y}] = ${x} out of plausible range`);
    else if ((id === 'tbill') && (x < -0.01 || x > 0.2)) fail(`tbill[${y}] = ${x} out of plausible range`);
  });
}
// Proxied years must be exactly the years without real data, and contiguous at an edge.
for (const [id, ys] of Object.entries(proxied)) {
  for (const y of ys) if (series[id][y - FIRST_YEAR] !== series.sp500[y - FIRST_YEAR]) fail(`${id}[${y}] proxied but != sp500`);
}

const SPOT = [
  ['sp500', 1931, -0.438], ['sp500', 2008, -0.3655], ['sp500', 2022, -0.180],
  ['tbond10', 2008, 0.201], ['tbond10', 2022, -0.178],
  ['cpi', 2022, 0.065],
];
const TOL = 0.005;
const spotResults = [];
for (const [id, y, expect] of SPOT) {
  if (y > lastYear) { fail(`spot check ${id} ${y}: year beyond lastYear`); continue; }
  const got = series[id][y - FIRST_YEAR];
  const ok = Math.abs(got - expect) <= TOL;
  spotResults.push(`${ok ? 'ok  ' : 'FAIL'} ${id.padEnd(8)} ${y}: ${pct(got)} (expected ~${pct(expect)})`);
  if (!ok) fail(`spot check ${id} ${y}: got ${pct(got)}, expected ${pct(expect)} +/- ${pct(TOL)}`);
}

// Cross-check intl vs. Developed ex US (Mkt-RF+RF), overlapping years.
const overlap = [...devExUs.keys()].filter((y) => raw.intl.has(y) && y <= lastYear);
const mad = overlap.reduce((s, y) => s + Math.abs(raw.intl.get(y) - devExUs.get(y)), 0) / Math.max(1, overlap.length);
if (overlap.length < 10) fail(`intl cross-check: only ${overlap.length} overlapping years with Developed ex US`);
if (mad > 0.03) fail(`intl cross-check: mean |Ind_all - DevExUS| = ${pct(mad)} > 3pp`);

// ------------------------------------------------------------ output

const sources = manifest.sources
  .filter((s) => s.series.length > 0)
  .map(({ name, url, retrievedOn, licenseNote, series: ids }) => ({ name, url, retrievedOn, licenseNote, series: ids }));

const proxyList = (ys) => (ys?.length ? `${ys[0]}-${ys[ys.length - 1]} (${ys.length} yrs)` : 'none');
const version = `damodaran-${dam.updated.slice(0, 7)}_french-crsp${size.created}_retrieved-${manifest.sources[0].retrievedOn}`;
const notes = [
  `Annual nominal total returns as decimals, calendar years ${FIRST_YEAR}-${lastYear}. Built by scripts/build-market-data.mjs from data/market/raw (see SOURCES.md).`,
  `sp500/tbill/tbond10/baa/cpi: Damodaran histretSP.xls ("Returns by year" sheet, file dated ${dam.updated}). tbill = average 3-month T-bill rate over the year; tbond10 and baa = returns of a constant-10-year-maturity par bond repriced from FRED/Moody's yields.`,
  `cpi: Damodaran "Inflation Rate" = December-to-December CPI-U change (e.g. 2008 = 0.09%, 2021 = 7.04%, 2022 = 6.45%), NOT the annual-average change; this matches calendar-year (Jan-Dec) returns. Damodaran labels its FRED source sheet "${dam.cpiConvention}".`,
  `smallCap: French "Portfolios Formed on Size", value-weighted bottom quintile (Lo 20), Jan-Dec (CRSP ${size.created}). Real data ${firstReal.smallCap}-${lastReal.smallCap}; proxied years: ${proxyList(proxied.smallCap)}.`,
  `intl: French International Indices Ind_all.Dat, value-weighted USD returns with dividends of EAFE-country-weighted developed ex-US markets ("All 4 Data Items Not Reqd", Mkt). Real data ${firstReal.intl}-${lastReal.intl}; years before are proxied by sp500: ${proxyList(proxied.intl)}.`,
  `intl cross-check vs French Developed ex US 3 Factors (Mkt-RF+RF), ${overlap[0]}-${overlap[overlap.length - 1]}: mean absolute difference ${pct(mad)}.`,
  'MSCI EAFE is intentionally not used (licensed). Emerging markets have no free long history; the engine maps em to intl.',
  `version: ${version}`,
];

const file = { sources, firstYear: FIRST_YEAR, lastYear, series, proxied, notes, version };

// ------------------------------------------------------------ report

const stats = (arr) => {
  const m = arr.reduce((a, b) => a + b, 0) / arr.length;
  const g = Math.exp(arr.reduce((a, b) => a + Math.log1p(b), 0) / arr.length) - 1;
  const sd = Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / (arr.length - 1));
  return `arith ${pct(m).padStart(7)} geo ${pct(g).padStart(7)} sd ${pct(sd).padStart(7)}`;
};
console.log(`returns.json: ${FIRST_YEAR}-${lastYear} (${n} years), version ${version}`);
for (const id of SERIES_IDS) {
  console.log(`  ${id.padEnd(8)} real ${firstReal[id]}-${lastReal[id]}  all: ${stats(series[id])} | 1970+: ${stats(series[id].slice(1970 - FIRST_YEAR))}`);
}
console.log(`  proxied: ${JSON.stringify(Object.fromEntries(Object.entries(proxied).map(([k, v]) => [k, proxyList(v)])))}`);
console.log(`  CPI convention: ${dam.cpiConvention} (cross-checked ${dam.cpiChecked} years vs FRED sheet)`);
console.log(`  intl vs DevExUS overlap ${overlap.length} yrs, mean |diff| ${pct(mad)}`);
for (const s of spotResults) console.log('  ' + s);

if (errors.length) {
  console.error(`\nFAILED (${errors.length}):\n  ` + errors.join('\n  '));
  process.exit(1);
}
if (!CHECK_ONLY) {
  // Pretty-print, but keep each numeric array on one line (diff-friendly per series).
  const json = JSON.stringify(file, null, 1).replace(/\[\s*(-?[\d.e+-]+(?:,\s*-?[\d.e+-]+)*)\s*\]/g, (_, body) => '[' + body.split(/,\s*/).join(',') + ']');
  writeFileSync(OUT, json + '\n');
  console.log(`wrote ${OUT}`);
}
