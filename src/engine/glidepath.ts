// Target-date glide path (PLAN §5.4). Generic industry-typical approximation, not any fund's exact path.
import type { GlidePathSpec } from '../model/schema';
import { C_BONDS, C_CASH, C_INTL, C_TIPS, C_US_LARGE, NC } from './classes';

/** Equity % at `yearsToTarget` (positive = before target). Linear between points, flat beyond the ends. */
export function glideEquityPct(spec: GlidePathSpec, yearsToTarget: number): number {
  const pts = [...spec.points].sort((a, b) => b.yearsToTarget - a.yearsToTarget); // descending
  if (pts.length === 0) return 50;
  if (yearsToTarget >= pts[0].yearsToTarget) return pts[0].equityPct;
  const last = pts[pts.length - 1];
  if (yearsToTarget <= last.yearsToTarget) return last.equityPct;
  for (let i = 0; i < pts.length - 1; i++) {
    const hi = pts[i], lo = pts[i + 1];
    if (yearsToTarget <= hi.yearsToTarget && yearsToTarget >= lo.yearsToTarget) {
      const span = hi.yearsToTarget - lo.yearsToTarget;
      const f = span === 0 ? 0 : (yearsToTarget - lo.yearsToTarget) / span;
      return lo.equityPct + f * (hi.equityPct - lo.equityPct);
    }
  }
  return last.equityPct;
}

/**
 * Full class weights (length NC, sums to 1) at `yearsToTarget`.
 * Equity: (100 − intl share) US large / intl share intl developed.
 * Bonds: TIPS share of bonds = tipsShareOfBondsPct while ≥ 10 yrs to target, rising linearly to
 *   tipsShare + 10 points at the target, flat after (PLAN: "20% TIPS rising to 30% at target").
 * Cash: 0 before target, rising linearly to cashShareAtEndPct of the total portfolio 7 years after
 *   the target, taken out of the bond sleeve.
 */
export function glideWeights(spec: GlidePathSpec, yearsToTarget: number, out: Float64Array = new Float64Array(NC), scale = 1, offset = 0): Float64Array {
  const eq = glideEquityPct(spec, yearsToTarget) / 100;
  const intl = spec.intlShareOfEquityPct / 100;
  const tipsBase = spec.tipsShareOfBondsPct / 100;
  const tipsF = yearsToTarget >= 10 ? 0 : yearsToTarget <= 0 ? 1 : 1 - yearsToTarget / 10;
  const tips = Math.min(1, tipsBase + 0.1 * tipsF);
  const cashF = yearsToTarget >= 0 ? 0 : yearsToTarget <= -7 ? 1 : -yearsToTarget / 7;
  const cash = Math.min(1 - eq, (spec.cashShareAtEndPct / 100) * cashF);
  const bonds = 1 - eq - cash;
  out[offset + C_US_LARGE] += scale * eq * (1 - intl);
  out[offset + C_INTL] += scale * eq * intl;
  out[offset + C_BONDS] += scale * bonds * (1 - tips);
  out[offset + C_TIPS] += scale * bonds * tips;
  out[offset + C_CASH] += scale * cash;
  return out;
}
