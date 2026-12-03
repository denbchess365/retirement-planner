// Defined-benefit pension (PLAN §5.7). Nominal dollars; not CPI-linked unless a COLA is set.
import type { PensionStream } from '../model/schema';

/** Annual pension in the first year, after the survivor-option reduction. */
export function pensionAnnualAtStart(p: PensionStream): number {
  const gross = p.method.kind === 'estimate'
    ? p.method.monthlyAtStart * 12
    : p.method.finalAvgComp * p.method.years * (p.method.multiplierPct / 100);
  return gross * (1 - p.survivorOptionReductionPct / 100);
}

/** Number of COLA increases received in payment year `yearsSinceStart` (0 = first payment year). */
export function colaIncreases(p: PensionStream, yearsSinceStart: number): number {
  return Math.max(0, Math.floor(yearsSinceStart + 1e-9) - Math.max(0, p.colaStartsAfterYears ?? 0));
}

/**
 * Annual pension in payment year `yearsSinceStart`.
 *  compound (default): A × (1 + c)^n;  simple: A × (1 + c·n)  (each raise = c × the ORIGINAL benefit),
 * where n = colaIncreases(p, yearsSinceStart).
 */
export function pensionAnnualInYear(p: PensionStream, yearsSinceStart: number): number {
  const n = colaIncreases(p, yearsSinceStart);
  const c = p.colaPct / 100;
  const f = p.colaType === 'simple' ? 1 + c * n : Math.pow(1 + c, n);
  return pensionAnnualAtStart(p) * Math.max(0, f);
}
