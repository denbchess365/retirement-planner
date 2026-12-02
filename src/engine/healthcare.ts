// Healthcare costs per person (PLAN §5.7), annual amounts in today's $ (multiply by the healthcare index).
import type { HealthcareSettings } from '../model/schema';

export function preMedicareAnnualToday(h: HealthcareSettings): number {
  return h.pre65.monthlyPremiumToday * 12 + h.pre65.annualOopToday;
}

export function medicareAnnualToday(h: HealthcareSettings): number {
  const p = h.post65;
  return (p.partBMonthlyToday + p.partDMonthlyToday + p.supplementMonthlyToday) * 12 + p.annualOopToday;
}

/** Healthcare index after `years` years: (1 + hcInflation)^years (deterministic in every method). */
export function healthcareIndex(h: HealthcareSettings, years: number): number {
  return Math.pow(1 + h.healthcareInflationPct / 100, years);
}
