// Return-path generators (PLAN §5.3): deterministic, historical windows, Monte Carlo bootstrap.
import type { BaseAssetClass, ReturnTable } from '../model/schema';
import { BASE_ASSET_CLASSES } from '../model/schema';
import { classReturn, inflation, seriesMean, seriesValue } from './market';
import type { MarketData } from './types';
import { NB } from './classes';
import { makeRng } from './rng';

/**
 * One path's market inputs, step-major. `cls[t*NB + c]` nominal class return, `infl[t]` CPI inflation,
 * `scShift[t]` = small-cap return − small-cap long-run mean (0 for deterministic), added to the user's
 * company growth % for ESOP 'smallCapShifted'.
 */
export interface PathBuffers {
  cls: Float64Array;
  infl: Float64Array;
  scShift: Float64Array;
  /** Calendar year of market data used at each step (−1 for deterministic). */
  srcYear: Int16Array;
}

export function makePathBuffers(nSteps: number): PathBuffers {
  return { cls: new Float64Array(nSteps * NB), infl: new Float64Array(nSteps), scShift: new Float64Array(nSteps), srcYear: new Int16Array(nSteps) };
}

export function fillDeterministic(p: PathBuffers, nSteps: number, table: ReturnTable, inflationPct: number): void {
  for (let t = 0; t < nSteps; t++) {
    for (let c = 0; c < NB; c++) p.cls[t * NB + c] = table[BASE_ASSET_CLASSES[c]] / 100;
    p.infl[t] = inflationPct / 100;
    p.scShift[t] = 0;
    p.srcYear[t] = -1;
  }
}

/** Per-market-year class returns, small-cap shift and CPI, precomputed once per run. */
export interface MarketTable { n: number; cls: Float64Array; infl: Float64Array; scShift: Float64Array; years: Int16Array }

export function buildMarketTable(m: MarketData): MarketTable {
  const n = m.years.length;
  const cls = new Float64Array(n * NB);
  const infl = new Float64Array(n);
  const scShift = new Float64Array(n);
  const scMean = seriesMean(m, 'smallCap');
  for (let y = 0; y < n; y++) {
    for (let c = 0; c < NB; c++) cls[y * NB + c] = classReturn(m, y, BASE_ASSET_CLASSES[c] as BaseAssetClass);
    infl[y] = inflation(m, y);
    scShift[y] = seriesValue(m, y, 'smallCap') - scMean;
  }
  return { n, cls, infl, scShift, years: m.years };
}

/** Fill a path from a sequence of market-year indices. */
export function fillFromYears(p: PathBuffers, mt: MarketTable, yearIdx: ArrayLike<number>, offset: number, nSteps: number): void {
  for (let t = 0; t < nSteps; t++) {
    const y = yearIdx[offset + t];
    const src = y * NB, dst = t * NB;
    for (let c = 0; c < NB; c++) p.cls[dst + c] = mt.cls[src + c];
    p.infl[t] = mt.infl[y];
    p.scShift[t] = mt.scShift[y];
    p.srcYear[t] = mt.years[y];
  }
}

/** Historical window starting at market index `start`: step t uses year (start + t) mod n (circular wrap). */
export function historicalYearIndex(start: number, t: number, n: number): number {
  return (start + t) % n;
}

/**
 * Monte Carlo year sequences: `sims × stepsPerSim` market-year indices. Each sim draws whole historical
 * years (all series + CPI together). Blocks of `block` consecutive years (circular) are drawn with
 * replacement; with a `pool` (bootstrapEra 'fullDataOnly') block starts and consecutive years walk the
 * pool circularly. Sim k's sequence depends only on (seed, k, stepsPerSim, pool, n, block) — common random
 * numbers across spending levels and scenarios.
 */
export function drawYearIndices(seed: number, sims: number, stepsPerSim: number, pool: Int16Array | null, n: number, block: number): Uint16Array {
  const rng = makeRng(seed);
  const out = new Uint16Array(sims * stepsPerSim);
  const b = Math.max(1, Math.floor(block));
  const pn = pool ? pool.length : n;
  if (pn === 0) throw new Error('No market years available for bootstrap');
  for (let s = 0; s < sims; s++) {
    let t = 0;
    while (t < stepsPerSim) {
      const start = rng.int(pn);
      for (let j = 0; j < b && t < stepsPerSim; j++, t++) {
        const k = (start + j) % pn;
        out[s * stepsPerSim + t] = pool ? pool[k] : k;
      }
    }
  }
  return out;
}
