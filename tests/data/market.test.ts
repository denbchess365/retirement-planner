import { describe, expect, it } from 'vitest';
import returns from '../../data/market/returns.json';
import { classReturn, inflation, loadMarket, seriesValue } from '../../src/engine/market';
import { getMarket, MARKET_DATA_VERSION } from '../../src/engine/marketData';
import { SERIES_IDS, type ReturnsFile, type SeriesId } from '../../src/engine/types';

const file = returns as unknown as ReturnsFile;
const m = loadMarket(file);
const idx = (year: number) => year - m.firstYear;
const val = (id: SeriesId, year: number) => seriesValue(m, idx(year), id);

describe('returns.json via loadMarket', () => {
  it('covers 1928..lastYear contiguously', () => {
    expect(m.firstYear).toBe(1928);
    expect(m.lastYear).toBeGreaterThanOrEqual(2024);
    const n = m.lastYear - m.firstYear + 1;
    expect(m.years.length).toBe(n);
    m.years.forEach((y, i) => expect(y).toBe(1928 + i));
    expect(m.matrix.length).toBe(n * SERIES_IDS.length);
  });

  it('has a finite value for every series and year', () => {
    for (const id of SERIES_IDS) {
      expect(file.series[id].length).toBe(m.years.length);
      for (let y = 0; y < m.years.length; y++) expect(Number.isFinite(seriesValue(m, y, id))).toBe(true);
    }
  });

  it('values are plausible decimals', () => {
    for (let y = 0; y < m.years.length; y++) {
      expect(Math.abs(seriesValue(m, y, 'sp500'))).toBeLessThan(1.5);
      expect(Math.abs(seriesValue(m, y, 'intl'))).toBeLessThan(1.5);
      expect(seriesValue(m, y, 'smallCap')).toBeGreaterThan(-1);
      expect(seriesValue(m, y, 'smallCap')).toBeLessThan(2);
      expect(inflation(m, y)).toBeGreaterThan(-0.15);
      expect(inflation(m, y)).toBeLessThan(0.2);
    }
  });

  it.each([
    ['sp500', 1931, -0.438],
    ['sp500', 2008, -0.3655],
    ['sp500', 2022, -0.18],
    ['tbond10', 2008, 0.201],
    ['tbond10', 2022, -0.178],
    ['cpi', 2022, 0.065], // annual-average CPI-U (FRED CPIAUCNS), Damodaran: 6.45%
  ] as const)('spot check %s %i ≈ %f (±0.5pp)', (id, year, expected) => {
    expect(Math.abs(val(id, year) - expected)).toBeLessThanOrEqual(0.005);
  });

  it('proxied intl years are listed, contiguous from 1928, and equal sp500', () => {
    const ys = file.proxied.intl ?? [];
    expect(ys.length).toBeGreaterThan(0);
    expect(ys[0]).toBe(1928);
    ys.forEach((y, i) => expect(y).toBe(1928 + i));
    for (const y of ys) expect(val('intl', y)).toBe(val('sp500', y));
    // first real intl year (French International Indices start 1975) differs from sp500
    const firstReal = ys[ys.length - 1] + 1;
    expect(firstReal).toBe(1975);
    expect(val('intl', firstReal)).not.toBe(val('sp500', firstReal));
    // every proxied year belongs to a known series
    for (const k of Object.keys(file.proxied)) expect(SERIES_IDS).toContain(k);
  });

  it('fullDataYearIdx excludes exactly the proxied years', () => {
    const proxied = new Set(Object.values(file.proxied).flat());
    const full = Array.from(m.fullDataYearIdx, (i) => m.years[i]);
    for (const y of full) expect(proxied.has(y)).toBe(false);
    expect(full.length + proxied.size).toBe(m.years.length);
    expect(full[0]).toBe(1975);
  });

  it('classReturn applies the proxy table', () => {
    const i = idx(2008);
    expect(classReturn(m, i, 'usBonds')).toBeCloseTo(0.5 * val('tbond10', 2008) + 0.5 * val('baa', 2008), 12);
    expect(classReturn(m, i, 'usLarge')).toBe(val('sp500', 2008));
    expect(classReturn(m, i, 'usSmall')).toBe(val('smallCap', 2008));
    expect(classReturn(m, i, 'intlDev')).toBe(val('intl', 2008));
    expect(classReturn(m, i, 'em')).toBe(val('intl', 2008));
    expect(classReturn(m, i, 'cash')).toBe(val('tbill', 2008));
    expect(classReturn(m, i, 'tips')).toBe(val('tbill', 2008));
  });

  it('sources cite every series', () => {
    const cited = new Set(file.sources.flatMap((s) => s.series));
    for (const id of SERIES_IDS) expect(cited.has(id)).toBe(true);
    for (const s of file.sources) {
      expect(s.url).toMatch(/^https:\/\//);
      expect(s.retrievedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('getMarket is memoized and versioned', () => {
    expect(getMarket()).toBe(getMarket());
    expect(getMarket().lastYear).toBe(m.lastYear);
    expect(MARKET_DATA_VERSION).toMatch(/^damodaran-\d{4}-\d{2}_french/);
  });
});
