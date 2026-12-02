// Market data access + asset-class proxy table (PLAN.md §5.3).
// Pure: the JSON is passed in. The bundled dataset is loaded in ./marketData.ts.

import type { BaseAssetClass } from '../model/schema';
import { SERIES_IDS, type MarketData, type ReturnsFile, type SeriesId } from './types';

const NS = SERIES_IDS.length;

export function loadMarket(file: ReturnsFile): MarketData {
  const n = file.lastYear - file.firstYear + 1;
  const years = new Int16Array(n);
  const matrix = new Float64Array(n * NS);
  const seriesIndex = {} as Record<SeriesId, number>;
  SERIES_IDS.forEach((id, s) => {
    seriesIndex[id] = s;
    const col = file.series[id];
    if (!col || col.length !== n) throw new Error(`returns.json: series ${id} must have ${n} values`);
    for (let y = 0; y < n; y++) {
      const v = col[y];
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`returns.json: ${id}[${file.firstYear + y}] missing`);
      matrix[y * NS + s] = v;
    }
  });
  const proxiedYears = new Set<number>();
  for (const ys of Object.values(file.proxied)) for (const y of ys ?? []) proxiedYears.add(y);
  const full: number[] = [];
  for (let y = 0; y < n; y++) {
    years[y] = file.firstYear + y;
    if (!proxiedYears.has(file.firstYear + y)) full.push(y);
  }
  return { firstYear: file.firstYear, lastYear: file.lastYear, years, matrix, seriesIndex, fullDataYearIdx: Int16Array.from(full) };
}

export function seriesValue(m: MarketData, yearIdx: number, id: SeriesId): number {
  return m.matrix[yearIdx * NS + m.seriesIndex[id]];
}

/**
 * Nominal annual return of a base asset class in historical year `yearIdx`.
 * Proxies (documented in README / assumptions registry):
 *   usLarge = S&P 500 TR; usSmall = small-cap series; intlDev = intl series;
 *   em = intl series (no free long EM history); usBonds = 50% 10-yr Treasury + 50% Baa corporate;
 *   tips = 3-month T-bill (TIPS only exist since 1997); cash = 3-month T-bill.
 */
export function classReturn(m: MarketData, yearIdx: number, cls: BaseAssetClass): number {
  const row = yearIdx * NS;
  const x = m.matrix;
  const ix = m.seriesIndex;
  switch (cls) {
    case 'usLarge': return x[row + ix.sp500];
    case 'usSmall': return x[row + ix.smallCap];
    case 'intlDev':
    case 'em': return x[row + ix.intl];
    case 'usBonds': return 0.5 * x[row + ix.tbond10] + 0.5 * x[row + ix.baa];
    case 'tips':
    case 'cash': return x[row + ix.tbill];
  }
}

/** CPI inflation for historical year `yearIdx` (decimal). */
export function inflation(m: MarketData, yearIdx: number): number {
  return m.matrix[yearIdx * NS + m.seriesIndex.cpi];
}

/** Arithmetic mean of a series over all years (used e.g. to centre the company-stock model). */
export function seriesMean(m: MarketData, id: SeriesId): number {
  const n = m.years.length;
  let s = 0;
  for (let y = 0; y < n; y++) s += seriesValue(m, y, id);
  return s / n;
}
