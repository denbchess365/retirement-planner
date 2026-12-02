// QA — reproductions of confirmed issues (see QA_REPORT.md). These are EXPECTED TO FAIL until fixed.
import { describe, expect, it } from 'vitest';
import { runDeterministic } from '../../src/engine';
import { demoStore } from '../../src/model/defaults';
import { buildPlanInput } from '../../src/model/buildPlanInput';
import { account, input, neutralStore } from './helpers';

describe('QA bugs', () => {
  it('BUG-1 (MAJOR): a negative account balance is neither rejected nor clamped → 100% success with negative ending wealth', () => {
    const s = demoStore('2026-01-01');
    s.accounts.find((a) => a.id === 'demo-brokerage')!.balance = -100_000;
    let threw = false;
    let r: ReturnType<typeof runDeterministic> | undefined;
    try { r = runDeterministic(buildPlanInput(s, undefined, '2026-01-01')); } catch { threw = true; }
    if (!threw) {
      const end = r!.fan.nominal.p50[r!.horizonYearIdx];
      // A plan that ends with negative total wealth cannot be reported as a 100% success, and balances
      // should never go below zero (sanitize to 0 or reject the input).
      expect(Math.min(...r!.fan.nominal.p50)).toBeGreaterThanOrEqual(0);
      expect(r!.successPct === 100 && end < 0).toBe(false);
    }
  });

  it('BUG-2 (MINOR): a negative spending goal is treated as extra income (deposits every year)', () => {
    const mk = (goal: number) => {
      const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
      s.assumptions.spendingGoalMonthlyToday = goal;
      s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 1_000_000 })];
      return runDeterministic(input(s));
    };
    const neg = mk(-5_000);
    expect(neg.income.nominal.spending[0]).toBeGreaterThanOrEqual(0);
    expect(neg.fan.nominal.p50[0]).toBeLessThanOrEqual(1_000_000 + 1e-6);
  });

  it('BUG-3 (MINOR): effective tax rate ≥ 100% is not clamped (gross-up blows up: whole $1M withdrawn for $12k spending)', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
    s.assumptions.taxes.federalEffectivePct = 120;
    s.assumptions.spendingGoalMonthlyToday = 1_000;
    s.accounts = [account({ id: 'ira', type: 'trad_ira', taxTreatment: 'pretax', balance: 1_000_000 })];
    let threw = false;
    let r: ReturnType<typeof runDeterministic> | undefined;
    try { r = runDeterministic(input(s)); } catch { threw = true; }
    if (!threw) expect(r!.warnings.join(' ')).toMatch(/tax/i);
  });

  it('BUG-4 (MINOR): horizonAge NaN silently collapses the plan to one year with 100% success and no warning', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
    s.assumptions.horizonAge = Number.NaN;
    s.assumptions.spendingGoalMonthlyToday = 1_000;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 1_000 })];
    let threw = false;
    let r: ReturnType<typeof runDeterministic> | undefined;
    try { r = runDeterministic(input(s)); } catch { threw = true; }
    if (!threw) expect(r!.calendarYears.length > 1 || r!.warnings.length > 0).toBe(true);
  });

  it('BUG-5 (MINOR): retiring exactly at plan start reports balanceAtRetirement = Dec-31 balance after a year of withdrawals, not the starting balance', () => {
    const s = neutralStore({ ret: 5, born: 1966, retire: 60 }); // both turn 60 in Jan 2026 = plan start
    s.assumptions.spendingGoalMonthlyToday = 1_000;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 500_000 })];
    const r = runDeterministic(input(s));
    expect(r.balanceAtRetirement.nominal.p50).toBeCloseTo(500_000, 0); // actual: 512,400
  });
});
