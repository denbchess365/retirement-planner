// Input validation for the engine. Every run goes through `sanitizePlanInput` (called by compile()),
// so the engine never sees NaN, negative money or out-of-range rates, whoever built the PlanInput.
// Invalid values are replaced by a safe value (0 for money, a default for assumptions) and each kind of
// replacement produces ONE user-facing warning. Never mutates its argument.

import type { PlanInput } from './types';
import type { Assumptions, Person } from '../model/schema';
import { BASE_ASSET_CLASSES } from '../model/schema';
import { defaultAssumptions } from '../model/defaults';

/** Maximum combined ordinary (federal + state) effective rate, and maximum LTCG rate. */
export const MAX_TAX_RATE_PCT = 95;

export interface Sanitized { input: PlanInput; warnings: string[] }

export function sanitizePlanInput(raw: PlanInput): Sanitized {
  const input = JSON.parse(JSON.stringify(raw, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v))) as PlanInput;
  // JSON turns NaN/±Infinity into null: every numeric field below treats null/undefined as invalid.
  const warnings = new Set<string>();
  const D = defaultAssumptions();

  /** Money / amount ≥ 0. Missing ⇒ 0 silently; NaN or negative ⇒ 0 with a warning. */
  const money = (v: unknown, what: string, optional = false): number => {
    if (v === undefined && optional) return 0;
    if (typeof v !== 'number' || !Number.isFinite(v)) { if (v !== undefined) warnings.add(`Invalid ${what} replaced by 0.`); return 0; }
    if (v < 0) { warnings.add(`Negative ${what} treated as 0.`); return 0; }
    return v;
  };
  /** Number with default and clamp. */
  const num = (v: unknown, def: number, min: number, max: number, what: string): number => {
    if (typeof v !== 'number' || !Number.isFinite(v)) { warnings.add(`Invalid ${what}; using ${def}.`); return def; }
    if (v < min || v > max) { const c = Math.min(max, Math.max(min, v)); warnings.add(`${what} ${v} is out of range; using ${c}.`); return c; }
    return v;
  };

  // ---- people
  for (const pid of ['me', 'wife'] as const) {
    const p: Person = input.household.people[pid];
    const n = p.displayName || pid;
    p.birthYear = Math.round(num(p.birthYear, 1970, 1900, 2100, `birth year (${n})`));
    p.birthMonth = Math.round(num(p.birthMonth, 1, 1, 12, `birth month (${n})`));
    p.retirementAge = num(p.retirementAge, 65, 0, 120, `retirement age (${n})`);
    p.salary = money(p.salary, `salary (${n})`);
    p.salaryGrowthPct = num(p.salaryGrowthPct, 0, -50, 100, `salary growth % (${n})`);
    p.medicareAge = num(p.medicareAge, 65, 0, 120, `Medicare age (${n})`);
  }

  // ---- accounts
  for (const a of input.accounts) {
    const n = `"${a.name}"`;
    a.balance = money(a.balance, `balance of ${n}`);
    if (a.refundAmount !== undefined) a.refundAmount = money(a.refundAmount, `refund amount of ${n}`);
    if (a.refundAtAge !== undefined && a.refundAtAge !== null) a.refundAtAge = num(a.refundAtAge, 65, 0, 120, `refund age of ${n}`);
    else delete a.refundAtAge;
    if (a.extraMonthly !== undefined) a.extraMonthly = money(a.extraMonthly, `extra monthly savings for ${n}`);
    a.holdings = a.holdings ?? [];
    let sum = 0;
    for (const h of a.holdings) {
      h.pctOfAccount = money(h.pctOfAccount, `holding % in ${n}`);
      h.expenseRatioPct = money(h.expenseRatioPct, `expense ratio in ${n}`);
      sum += h.pctOfAccount;
    }
    if (a.holdings.length > 0 && Math.abs(sum - 100) > 0.5) {
      warnings.add(`Holdings of ${n} add up to ${sum.toFixed(1)}%, not 100%; they were scaled proportionally.`);
    }
    const c = a.contributions;
    if (c) {
      if (c.employee.mode === 'pctSalary') c.employee.pct = money(c.employee.pct, `contribution % for ${n}`);
      if (c.employee.mode === 'fixed') {
        c.employee.amount = money(c.employee.amount, `contribution amount for ${n}`);
        if (c.employee.paychecksPerYear !== undefined) c.employee.paychecksPerYear = num(c.employee.paychecksPerYear, 26, 1, 366, `paychecks per year for ${n}`);
      }
      c.annualIncreasePct = money(c.annualIncreasePct, `annual contribution increase for ${n}`, true);
      if (c.maxEmployeePct !== undefined) c.maxEmployeePct = money(c.maxEmployeePct, `max contribution % for ${n}`);
      if (c.employerNonElectivePct !== undefined) c.employerNonElectivePct = money(c.employerNonElectivePct, `employer contribution % for ${n}`);
      c.employerMatch = (c.employerMatch ?? []).map((t) => ({
        matchPct: money(t.matchPct, `match % for ${n}`),
        ofSalaryFromPct: money(t.ofSalaryFromPct, `match tier for ${n}`),
        ofSalaryToPct: money(t.ofSalaryToPct, `match tier for ${n}`),
      }));
    }
    if (a.esop) {
      a.esop.companyGrowthPct = num(a.esop.companyGrowthPct, 6, -90, 100, `company growth % for ${n}`);
      if (a.esop.vestedBalanceOverride !== undefined) a.esop.vestedBalanceOverride = money(a.esop.vestedBalanceOverride, `vested balance of ${n}`);
      a.esop.vesting.steps = (a.esop.vesting.steps ?? []).filter((s) => Number.isFinite(s.years) && Number.isFinite(s.vestedPct));
    }
  }

  // ---- income
  for (const s of input.incomeStreams) {
    if (s.kind === 'socialSecurity') {
      s.monthlyAt62Today = money(s.monthlyAt62Today, 'Social Security amount', true);
      s.monthlyAtFraToday = money(s.monthlyAtFraToday, 'Social Security amount', true);
      s.monthlyAt70Today = money(s.monthlyAt70Today, 'Social Security amount', true);
      s.claimAge = num(s.claimAge, 67, 62, 70, 'Social Security claim age');
    } else if (s.kind === 'pension') {
      s.startAge = num(s.startAge, 65, 0, 120, `start age of "${s.name}"`);
      if (s.method.kind === 'estimate') s.method.monthlyAtStart = money(s.method.monthlyAtStart, `amount of "${s.name}"`);
      else {
        s.method.finalAvgComp = money(s.method.finalAvgComp, `final average pay of "${s.name}"`);
        s.method.years = money(s.method.years, `service years of "${s.name}"`);
        s.method.multiplierPct = money(s.method.multiplierPct, `multiplier of "${s.name}"`);
      }
      s.colaPct = num(s.colaPct, 0, -10, 20, `COLA of "${s.name}"`);
      if (s.colaType !== 'simple' && s.colaType !== 'compound') s.colaType = undefined;
      s.colaStartsAfterYears = s.colaStartsAfterYears === undefined || s.colaStartsAfterYears === null
        ? undefined : num(s.colaStartsAfterYears, 0, 0, 50, `COLA delay of "${s.name}"`);
      s.survivorOptionReductionPct = num(s.survivorOptionReductionPct, 0, 0, 100, `survivor reduction of "${s.name}"`);
      s.taxablePct = num(s.taxablePct, 100, 0, 100, `taxable % of "${s.name}"`);
    } else {
      s.monthlyToday = money(s.monthlyToday, `amount of "${s.name}"`);
      s.startAge = num(s.startAge, 0, 0, 120, `start age of "${s.name}"`);
      if (s.endAge !== undefined && s.endAge !== null) s.endAge = num(s.endAge, 120, 0, 150, `end age of "${s.name}"`); else delete s.endAge;
      s.taxablePct = num(s.taxablePct, 100, 0, 100, `taxable % of "${s.name}"`);
    }
  }

  // ---- healthcare
  const h = input.healthcare;
  h.pre65.monthlyPremiumToday = money(h.pre65.monthlyPremiumToday, 'healthcare amount');
  h.pre65.annualOopToday = money(h.pre65.annualOopToday, 'healthcare amount');
  h.post65.partBMonthlyToday = money(h.post65.partBMonthlyToday, 'healthcare amount');
  h.post65.partDMonthlyToday = money(h.post65.partDMonthlyToday, 'healthcare amount');
  h.post65.supplementMonthlyToday = money(h.post65.supplementMonthlyToday, 'healthcare amount');
  h.post65.annualOopToday = money(h.post65.annualOopToday, 'healthcare amount');
  h.healthcareInflationPct = num(h.healthcareInflationPct, 5, -10, 50, 'healthcare inflation %');

  // ---- assumptions
  const A: Assumptions = input.assumptions;
  A.spendingGoalMonthlyToday = money(A.spendingGoalMonthlyToday, 'spending goal');
  A.inflationPct = num(A.inflationPct, D.inflationPct, -20, 50, 'inflation %');
  A.horizonAge = Math.round(num(A.horizonAge, D.horizonAge, 1, 130, 'plan horizon age'));
  if (!(A.preset in A.presets)) A.preset = 'moderate';
  for (const name of Object.keys(A.presets) as (keyof Assumptions['presets'])[]) {
    const t = A.presets[name];
    for (const c of BASE_ASSET_CLASSES) t[c] = num(t?.[c], D.presets.moderate[c], -90, 100, `${name} return for ${c}`);
  }
  const tx = A.taxes;
  tx.federalEffectivePct = num(tx.federalEffectivePct, D.taxes.federalEffectivePct, 0, MAX_TAX_RATE_PCT, 'federal effective tax rate %');
  tx.stateEffectivePct = num(tx.stateEffectivePct, D.taxes.stateEffectivePct, 0, MAX_TAX_RATE_PCT, 'state effective tax rate %');
  if (tx.federalEffectivePct + tx.stateEffectivePct > MAX_TAX_RATE_PCT) {
    const f = MAX_TAX_RATE_PCT / (tx.federalEffectivePct + tx.stateEffectivePct);
    warnings.add(`Combined federal + state tax rate ${(tx.federalEffectivePct + tx.stateEffectivePct).toFixed(1)}% is above ${MAX_TAX_RATE_PCT}%; capped at ${MAX_TAX_RATE_PCT}%.`);
    tx.federalEffectivePct *= f; tx.stateEffectivePct *= f;
  }
  tx.ltcgPct = num(tx.ltcgPct, D.taxes.ltcgPct, 0, MAX_TAX_RATE_PCT, 'capital-gains tax rate %');
  tx.taxableGainFraction = num(tx.taxableGainFraction, D.taxes.taxableGainFraction, 0, 1, 'taxable gain fraction');
  tx.ssTaxablePct = num(tx.ssTaxablePct, D.taxes.ssTaxablePct, 0, 100, 'taxable share of Social Security %');
  const w = A.withdrawal;
  w.pctOfPortfolio = num(w.pctOfPortfolio, D.withdrawal.pctOfPortfolio, 0, 100, 'withdrawal % of portfolio');
  w.failureFloorPctOfGoal = num(w.failureFloorPctOfGoal, D.withdrawal.failureFloorPctOfGoal, 0, 100, 'failure floor % of goal');
  const g = w.guardrails, dg = D.withdrawal.guardrails;
  g.upperPct = num(g.upperPct, dg.upperPct, 0, 1000, 'guardrail upper %');
  g.lowerPct = num(g.lowerPct, dg.lowerPct, 0, 100, 'guardrail lower %');
  g.adjustPct = num(g.adjustPct, dg.adjustPct, 0, 100, 'guardrail adjustment %');
  g.floorPctOfGoal = num(g.floorPctOfGoal, dg.floorPctOfGoal, 0, 1000, 'guardrail floor %');
  if (g.ceilingPctOfGoal !== undefined && g.ceilingPctOfGoal !== null) g.ceilingPctOfGoal = num(g.ceilingPctOfGoal, 0, 0, 10000, 'guardrail ceiling %'); else delete g.ceilingPctOfGoal;
  g.disableLastYears = num(g.disableLastYears, dg.disableLastYears, 0, 200, 'guardrail final years');
  A.bootstrapBlockYears = Math.round(num(A.bootstrapBlockYears, 1, 1, 50, 'bootstrap block years'));
  A.glidePath.points = (A.glidePath.points ?? []).filter((p) => Number.isFinite(p.yearsToTarget) && Number.isFinite(p.equityPct));
  if (A.glidePath.points.length === 0) A.glidePath.points = D.glidePath.points;
  A.glidePath.intlShareOfEquityPct = num(A.glidePath.intlShareOfEquityPct, D.glidePath.intlShareOfEquityPct, 0, 100, 'glide path intl share %');
  A.glidePath.tipsShareOfBondsPct = num(A.glidePath.tipsShareOfBondsPct, D.glidePath.tipsShareOfBondsPct, 0, 100, 'glide path TIPS share %');
  A.glidePath.cashShareAtEndPct = num(A.glidePath.cashShareAtEndPct, D.glidePath.cashShareAtEndPct, 0, 100, 'glide path cash %');
  if (!A.irsLimits || A.irsLimits.length === 0) A.irsLimits = D.irsLimits;
  if (!A.rmd || !A.rmd.uniformTable || Object.keys(A.rmd.uniformTable).length === 0) A.rmd = D.rmd;

  return { input, warnings: [...warnings] };
}
