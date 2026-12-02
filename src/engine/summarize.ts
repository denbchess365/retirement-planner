// Percentiles and fan bands (PLAN §5.10). Percentiles use linear interpolation between order statistics
// (the "type 7" definition used by Excel PERCENTILE.INC / numpy default).
import type { FanBands, Percentiles } from './types';

export function percentileSorted(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0];
  const h = (n - 1) * p;
  const lo = Math.floor(h), hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

export function percentiles(values: Float64Array): Percentiles {
  const s = Float64Array.from(values).sort();
  return {
    p10: percentileSorted(s, 0.1), p25: percentileSorted(s, 0.25), p50: percentileSorted(s, 0.5),
    p75: percentileSorted(s, 0.75), p90: percentileSorted(s, 0.9),
  };
}

/** Fan bands from a sim-major matrix `m[sim * nSteps + t]`. */
export function fanBands(m: Float64Array, sims: number, nSteps: number): FanBands {
  const f = (): Float64Array => new Float64Array(nSteps);
  const out: FanBands = { p10: f(), p25: f(), p50: f(), p75: f(), p90: f() };
  const col = new Float64Array(sims);
  for (let t = 0; t < nSteps; t++) {
    for (let s = 0; s < sims; s++) col[s] = m[s * nSteps + t];
    col.sort();
    out.p10[t] = percentileSorted(col, 0.1); out.p25[t] = percentileSorted(col, 0.25); out.p50[t] = percentileSorted(col, 0.5);
    out.p75[t] = percentileSorted(col, 0.75); out.p90[t] = percentileSorted(col, 0.9);
  }
  return out;
}

/** Nearest-rank percentile where `Infinity` means "never"; returns null if the rank falls on Infinity. */
export function percentileOrNever(values: Float64Array, p: number): number | null {
  const s = Float64Array.from(values).sort();
  if (s.length === 0) return null;
  const k = Math.max(0, Math.ceil(p * s.length) - 1);
  return Number.isFinite(s[k]) ? s[k] : null;
}
