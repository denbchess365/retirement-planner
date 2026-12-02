// Withdrawal strategies (PLAN §5.5).
import type { GuardrailSettings } from '../model/schema';

export interface GuardrailArgs {
  lastSpending: number;     // last year's annual spending (nominal)
  inflationFactor: number;  // CPI_y / CPI_{y-1}
  prevYearReturn: number;   // last year's portfolio return (decimal)
  portfolio: number;        // portfolio at the start of this year
  wr0: number;              // initial withdrawal rate
  goalNominal: number;      // goal × CPI_y (annual)
  settings: GuardrailSettings;
  cutsAllowed: boolean;     // false within the last `disableLastYears` of the horizon
}

/**
 * Guyton-Klinger-lite: proposed = last × inflation (skipped after a loss year if enabled);
 * WR > WR0·(1+upper) ⇒ cut by adjust%; WR < WR0·(1−lower) ⇒ raise by adjust%;
 * clamp to [floor, ceiling] × goal.
 */
export function guardrailNext(a: GuardrailArgs): number {
  const s = a.settings;
  let p = a.lastSpending;
  if (!(s.skipInflationAfterLossYear && a.prevYearReturn < 0)) p *= a.inflationFactor;
  if (a.portfolio > 0 && a.wr0 > 0) {
    const wr = p / a.portfolio;
    if (wr > a.wr0 * (1 + s.upperPct / 100)) {
      if (a.cutsAllowed) p *= 1 - s.adjustPct / 100;
    } else if (wr < a.wr0 * (1 - s.lowerPct / 100)) {
      p *= 1 + s.adjustPct / 100;
    }
  } else if (a.portfolio <= 0 && a.cutsAllowed) {
    p *= 1 - s.adjustPct / 100;
  }
  const floor = (s.floorPctOfGoal / 100) * a.goalNominal;
  if (p < floor) p = floor;
  if (s.ceilingPctOfGoal !== undefined && s.ceilingPctOfGoal > 0) {
    const ceil = (s.ceilingPctOfGoal / 100) * a.goalNominal;
    if (p > ceil) p = ceil;
  }
  return p;
}
