// Property tests: monotonicity, closed forms, real/nominal consistency.
import { describe, expect, it } from 'vitest';
import { account, makeInput, syntheticMarket } from './fixtures';
import { runDeterministic, runHistorical, runMonteCarlo, sustainableIncome } from '../../src/engine/run';
import type { ContributionPlan } from '../../src/model/schema';

const m = syntheticMarket(98, 11);
const k401 = (pct: number): ContributionPlan => ({
  employee: { mode: 'pctSalary', pct }, catchUpEnabled: true,
  employerMatch: [{ matchPct: 100, ofSalaryFromPct: 0, ofSalaryToPct: 4 }], annualIncreasePct: 0, stopAtRetirementOf: 'me',
});
const working = (pct: number, goal = 4_000) => makeInput({
  startDate: '2026-01-01',
  me: { birthYear: 1980, retirementAge: 62, salary: 120_000, salaryGrowthPct: 3 },
  wife: { birthYear: 1982, retirementAge: 60 },
  accounts: [
    account({ id: 'k', type: '401k', taxTreatment: 'pretax', balance: 150_000, contributions: k401(pct),
      holdings: [{ id: 'td', name: 'TD', pctOfAccount: 100, expenseRatioPct: 0.1, assetClass: 'targetDate', targetYear: 2045 }] }),
    account({ id: 'tx', owner: 'joint', balance: 50_000 }),
  ],
  assumptions: { spendingGoalMonthlyToday: goal, horizonAge: 95, inflationPct: 2.5, preset: 'moderate' },
});

describe('monotonicity', () => {
  it('more contribution ⇒ ≥ median balance at retirement (MC, common random numbers)', () => {
    let prev = -Infinity;
    for (const pct of [0, 3, 6, 10, 15]) {
      const r = runMonteCarlo(working(pct), m, { sims: 300, seed: 4 });
      expect(r.balanceAtRetirement.nominal.p50).toBeGreaterThanOrEqual(prev);
      prev = r.balanceAtRetirement.nominal.p50;
    }
  });
  it('higher spending ⇒ ≤ success (MC and historical)', () => {
    let prevMc = Infinity, prevH = Infinity;
    for (const g of [2_000, 4_000, 6_000, 8_000, 10_000]) {
      const mc = runMonteCarlo(working(6, g), m, { sims: 300, seed: 4 }).successPct;
      const h = runHistorical(working(6, g), m).successPct;
      expect(mc).toBeLessThanOrEqual(prevMc);
      expect(h).toBeLessThanOrEqual(prevH);
      prevMc = mc; prevH = h;
    }
  });
  it('more contribution ⇒ ≥ sustainable income (deterministic)', () => {
    const a = sustainableIncome(working(3), null, { method: 'deterministic', sims: 1, seed: 1, targetSuccessPct: 90 });
    const b = sustainableIncome(working(10), null, { method: 'deterministic', sims: 1, seed: 1, targetSuccessPct: 90 });
    expect(b).toBeGreaterThan(a);
  });
});

describe('closed forms with zero returns and zero inflation', () => {
  it('balance = start + contributions − spending', () => {
    const r = runDeterministic(makeInput({
      me: { retirementAge: 69 }, wife: { retirementAge: 69 },
      accounts: [account({ id: 'a', balance: 100_000, contributions: { employee: { mode: 'fixed', amount: 10_000, per: 'year' }, catchUpEnabled: false, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: 'me' } })],
      assumptions: { spendingGoalMonthlyToday: 20_000 / 12 },
    }));
    expect(r.retirementYearIdx).toBe(4);
    expect(r.balanceAtRetirement.nominal.p50).toBeCloseTo(150_000, 6);
    expect(r.fan.nominal.p50[9]).toBeCloseTo(50_000, 6);
    expect(r.successPct).toBe(100);
    expect(r.depletionAgeMe.p10).toBeNull();
  });
  it('sustainable income = (balance + income) / years', () => {
    const input = makeInput({
      accounts: [account({ id: 'a', balance: 120_000 })],
      incomeStreams: [{ kind: 'other', id: 'o', owner: 'me', name: 'Annuity', monthlyToday: 500, startAge: 0, inflationAdjusted: true, taxablePct: 0 }],
    });
    expect(sustainableIncome(input, null, { method: 'deterministic', sims: 1, seed: 1, targetSuccessPct: 90 })).toBeCloseTo(1_000 + 500, 1);
  });
});

describe('real vs nominal', () => {
  it('deterministic real fan = nominal / CPI', () => {
    const r = runDeterministic(working(6));
    for (let t = 0; t <= r.horizonYearIdx; t++) {
      expect(r.fan.real.p50[t]).toBeCloseTo(r.fan.nominal.p50[t] / 1.025 ** (t + 1), 4);
    }
    expect(r.balanceAtRetirement.real.p50).toBeCloseTo(r.balanceAtRetirement.nominal.p50 / 1.025 ** (r.retirementYearIdx + 1), 4);
  });
  it('MC fans are ordered p10 ≤ p25 ≤ p50 ≤ p75 ≤ p90 and finite', () => {
    const r = runMonteCarlo(working(6), m, { sims: 200, seed: 2 });
    for (const f of [r.fan.nominal, r.fan.real]) {
      for (let t = 0; t <= r.horizonYearIdx; t++) {
        expect(Number.isFinite(f.p10[t])).toBe(true);
        expect(f.p10[t]).toBeLessThanOrEqual(f.p25[t]);
        expect(f.p25[t]).toBeLessThanOrEqual(f.p50[t]);
        expect(f.p50[t]).toBeLessThanOrEqual(f.p75[t]);
        expect(f.p75[t]).toBeLessThanOrEqual(f.p90[t]);
      }
    }
  });
});
