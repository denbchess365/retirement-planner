// Input sanitising + QA fixes (BUG-1..5, MIN-6).
import { describe, expect, it } from 'vitest';
import { account, makeInput } from './fixtures';
import { runDeterministic, runDeterministicDetailed } from '../../src/engine/run';
import { sanitizePlanInput } from '../../src/engine/sanitize';
import { buildPlanInput } from '../../src/model/buildPlanInput';
import { demoStore, emptyStore } from '../../src/model/defaults';

const has = (ws: string[], re: RegExp) => ws.some((w) => re.test(w));

describe('sanitizing', () => {
  it('negative balance ⇒ 0 with a warning; wealth never negative', () => {
    const r = runDeterministic(makeInput({ accounts: [account({ id: 'a', balance: -100_000 })], assumptions: { spendingGoalMonthlyToday: 1_000 } }));
    expect(Math.min(...r.fan.nominal.p50)).toBeGreaterThanOrEqual(0);
    expect(r.successPct).toBe(0);
    expect(has(r.warnings, /Negative balance/)).toBe(true);
  });
  it('negative spending goal ⇒ 0', () => {
    const r = runDeterministic(makeInput({ accounts: [account({ id: 'a', balance: 1_000 })], assumptions: { spendingGoalMonthlyToday: -5_000 } }));
    expect(r.income.nominal.spending[0]).toBe(0);
    expect(r.fan.nominal.p50[0]).toBe(1_000);
    expect(has(r.warnings, /spending goal/)).toBe(true);
  });
  it('tax rates are clamped to 95% combined', () => {
    const s = sanitizePlanInput(makeInput({ assumptions: { taxes: { federalEffectivePct: 120, stateEffectivePct: 5, ltcgPct: 150, taxableGainFraction: 2, ssTaxablePct: 85, earlyWithdrawalPenalty: false } } }));
    const t = s.input.assumptions.taxes;
    expect(t.federalEffectivePct + t.stateEffectivePct).toBeCloseTo(95, 9);
    expect(t.ltcgPct).toBe(95);
    expect(t.taxableGainFraction).toBe(1);
    expect(has(s.warnings, /tax/i)).toBe(true);
  });
  it('NaN horizon falls back to 95, never shrinks the plan', () => {
    const r = runDeterministic(makeInput({ assumptions: { horizonAge: Number.NaN } }));
    expect(r.calendarYears[r.horizonYearIdx]).toBe(1960 + 95);
    expect(has(r.warnings, /horizon/)).toBe(true);
  });
  it('NaN money and ages never reach the outputs', () => {
    const r = runDeterministic(makeInput({
      me: { salary: Number.NaN, retirementAge: Number.NaN }, accounts: [account({ id: 'a', balance: Number.NaN })],
      assumptions: { inflationPct: Number.NaN },
    }));
    expect(Array.from(r.fan.real.p50).every(Number.isFinite)).toBe(true);
    expect(r.warnings.length).toBeGreaterThan(0);
  });
  it('holdings not summing to 100% warn', () => {
    const r = runDeterministic(makeInput({ accounts: [account({ id: 'a', holdings: [{ id: 'h', name: 'h', pctOfAccount: 50, expenseRatioPct: 0, assetClass: 'usLarge' }] })] }));
    expect(has(r.warnings, /add up to 50\.0%/)).toBe(true);
  });
  it('valid demo and empty stores produce no sanitizing warnings', () => {
    for (const s of [demoStore(), emptyStore('2026-12-02')]) {
      expect(sanitizePlanInput(buildPlanInput(s)).warnings).toEqual([]);
    }
  });
  it('does not mutate its argument', () => {
    const i = makeInput({ accounts: [account({ id: 'a', balance: -5 })] });
    sanitizePlanInput(i);
    expect(i.accounts[0].balance).toBe(-5);
  });
});

describe('balance at retirement', () => {
  it('already retired at plan start ⇒ the starting balance', () => {
    const r = runDeterministic(makeInput({ accounts: [account({ id: 'a', balance: 500_000 })], returns: { usLarge: 5 }, assumptions: { spendingGoalMonthlyToday: 1_000 } }));
    expect(r.balanceAtRetirement.nominal.p50).toBe(500_000);
    expect(r.balanceAtRetirement.real.p50).toBe(500_000);
    expect(r.accounts[0].balanceAtRetirement).toBe(500_000);
  });
  it('ESOP reports forfeited money separately', () => {
    const d = runDeterministicDetailed(makeInput({
      me: { retirementAge: 66 }, wife: { retirementAge: 66 },
      accounts: [account({
        id: 'esop', type: 'esop', taxTreatment: 'pretax', balance: 100_000,
        holdings: [{ id: 'c', name: 'Co', pctOfAccount: 100, expenseRatioPct: 0, assetClass: 'companyStock' }],
        esop: { vesting: { serviceStart: '2021-01-01', steps: [{ years: 3, vestedPct: 20 }, { years: 4, vestedPct: 40 }, { years: 5, vestedPct: 60 }, { years: 6, vestedPct: 80 }, { years: 7, vestedPct: 100 }] }, companyGrowthPct: 0, riskModel: 'fixedRate', diversify: 'none', distribution: 'rollToIraAtRetirement' },
      })],
    }));
    const s = d.result.accounts[0];
    // separation at end of 2025 with 5 yrs of service ⇒ 60% vested
    expect(s.vestedAtRetirement).toBeCloseTo(60_000, 6);
    expect(s.forfeitedAtRetirement).toBeCloseTo(40_000, 6);
    expect(s.balanceAtRetirement).toBeCloseTo(60_000, 6);
  });
});
