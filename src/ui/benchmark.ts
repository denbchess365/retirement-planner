// Fund-vs-benchmark comparison (display only; projections never use a fund's past returns).
import type { GlidePathSpec, Holding } from '../model/schema';
import { BASE_ASSET_CLASSES } from '../model/schema';
import { getMarket } from '../engine/marketData';
import { classReturn } from '../engine/market';
import { glideWeights } from '../engine/glidepath';
import { annualize } from './logic';

/** Asset-class benchmark return (%) for a calendar year, or null if outside the data / not comparable. */
export function benchmarkYear(h: Holding, year: number, spec: GlidePathSpec): number | null {
  const m = getMarket();
  if (year < m.firstYear || year > m.lastYear || h.assetClass === 'companyStock') return null;
  const yi = year - m.firstYear;
  if (h.assetClass === 'targetDate') {
    const w = glideWeights(spec, (h.targetYear ?? year) - year);
    let r = 0;
    BASE_ASSET_CLASSES.forEach((c, i) => { r += w[i] * classReturn(m, yi, c); });
    return r * 100;
  }
  return classReturn(m, yi, h.assetClass) * 100;
}

export const TRAILING: { key: '1y' | '3y' | '5y' | '10y'; years: number }[] = [
  { key: '1y', years: 1 }, { key: '3y', years: 3 }, { key: '5y', years: 5 }, { key: '10y', years: 10 },
];

/** Annualized benchmark over the last `n` data years (ending at the dataset's last year). */
export function benchmarkTrailing(h: Holding, n: number, spec: GlidePathSpec): { pct: number | null; from: number; to: number } {
  const m = getMarket();
  const to = m.lastYear, from = to - n + 1;
  const rs: number[] = [];
  for (let y = from; y <= to; y++) {
    const r = benchmarkYear(h, y, spec);
    if (r == null) return { pct: null, from, to };
    rs.push(r);
  }
  return { pct: annualize(rs), from, to };
}

export function marketYears(): { first: number; last: number } {
  const m = getMarket();
  return { first: m.firstYear, last: m.lastYear };
}
