// Defined-benefit pension (PLAN §5.7). Nominal dollars; not CPI-linked unless a COLA is set.
import type { PensionStream } from '../model/schema';

/** Annual pension in the first year, after the survivor-option reduction. */
export function pensionAnnualAtStart(p: PensionStream): number {
  const gross = p.method.kind === 'estimate'
    ? p.method.monthlyAtStart * 12
    : p.method.finalAvgComp * p.method.years * (p.method.multiplierPct / 100);
  return gross * (1 - p.survivorOptionReductionPct / 100);
}

/** Annual pension `yearsSinceStart` years after the start (COLA compounds from the start). */
export function pensionAnnualInYear(p: PensionStream, yearsSinceStart: number): number {
  return pensionAnnualAtStart(p) * Math.pow(1 + p.colaPct / 100, Math.max(0, yearsSinceStart));
}
