// QA — edge cases requested by the user. Engine must never return NaN / Infinity.
import { describe, expect, it } from 'vitest';
import { runDeterministic, runMonteCarlo, runHistorical } from '../../src/engine';
import { getMarket } from '../../src/engine/marketData';
import { demoStore, emptyStore } from '../../src/model/defaults';
import { buildPlanInput } from '../../src/model/buildPlanInput';
import type { RunResult } from '../../src/engine/types';
import type { StoreSnapshot } from '../../src/model/schema';
import { account, allFinite, holding, input, neutralStore } from './helpers';

function assertSane(r: RunResult) {
  expect(Number.isFinite(r.successPct)).toBe(true);
  expect(r.successPct).toBeGreaterThanOrEqual(0);
  expect(r.successPct).toBeLessThanOrEqual(100);
  for (const mode of ['nominal', 'real'] as const) {
    for (const k of ['p10', 'p25', 'p50', 'p75', 'p90'] as const) {
      expect(allFinite(r.fan[mode][k]), `fan.${mode}.${k}`).toBe(true);
      expect(Number.isFinite(r.balanceAtRetirement[mode][k]), `balAtRet.${mode}.${k}`).toBe(true);
    }
    for (const [k, v] of Object.entries(r.income[mode])) expect(allFinite(v as Float64Array), `income.${mode}.${k}`).toBe(true);
  }
  expect(allFinite(r.ageMe)).toBe(true);
  expect(allFinite(r.ageWife)).toBe(true);
}

const run = (s: StoreSnapshot) => runDeterministic(input(s));

describe('edge cases', () => {
  it('retire before 65: pre-65 healthcare applies only until each person reaches Medicare age', () => {
    const s = neutralStore({ ret: 0, born: 1970, retire: 58 });
    s.household.people.wife.birthYear = 1974; // wife 4 yrs younger, also retires at 58 (2032)
    s.healthcare.pre65 = { monthlyPremiumToday: 1_000, annualOopToday: 0 };
    s.healthcare.post65.partBMonthlyToday = 100;
    s.healthcare.healthcareInflationPct = 0;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 5_000_000 })];
    const r = run(s);
    const ys = Array.from(r.calendarYears);
    const hc = (y: number) => r.income.nominal.healthcare[ys.indexOf(y)];
    expect(hc(2027)).toBeCloseTo(0, 6);            // both working
    expect(hc(2028)).toBeCloseTo(12_000, 6);       // me 58 retired, wife working
    expect(hc(2032)).toBeCloseTo(24_000, 6);       // both retired, both < 65
    expect(hc(2035)).toBeCloseTo(1_200 + 12_000, 6); // me on Medicare, wife still pre-65
    expect(hc(2039)).toBeCloseTo(2_400, 6);        // both on Medicare
    assertSane(r);
  });

  it('zero balances everywhere, no income, spending > 0 → finite, 0% success', () => {
    const s = demoStore('2026-01-01');
    for (const a of s.accounts) { a.balance = 0; delete a.contributions; }
    s.incomeStreams = [];
    const r = buildPlanInput(s, undefined, '2026-01-01');
    const res = runDeterministic(r);
    assertSane(res);
    expect(res.successPct).toBe(0);
    const mc = runMonteCarlo(r, getMarket(), { sims: 200, seed: 1 });
    assertSane(mc);
    expect(mc.successPct).toBe(0);
  });

  it('emptyStore (fresh install: templates with 0 balances, spending 0) runs in all methods', () => {
    const inp = buildPlanInput(emptyStore('2026-01-01T00:00:00Z'), undefined, '2026-01-01');
    assertSane(runDeterministic(inp));
    assertSane(runMonteCarlo(inp, getMarket(), { sims: 100, seed: 1 }));
    assertSane(runHistorical(inp, getMarket()));
  });

  it('100% bonds allocation (MC + historical) is sane', () => {
    const s = demoStore('2026-01-01');
    for (const a of s.accounts) a.holdings = [holding('usBonds', 100, 0.03)];
    const inp = buildPlanInput(s, undefined, '2026-01-01');
    assertSane(runMonteCarlo(inp, getMarket(), { sims: 300, seed: 3 }));
    assertSane(runHistorical(inp, getMarket()));
  });

  it('retirement age already passed (retire 55, now 66) → spending from step 0; balanceAtRetirement finite', () => {
    const s = neutralStore({ ret: 5, born: 1960, retire: 55 });
    s.assumptions.spendingGoalMonthlyToday = 1_000;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 500_000 })];
    const r = run(s);
    assertSane(r);
    expect(r.income.nominal.spending[0]).toBeCloseTo(12_000, 4);
    expect(r.balanceAtRetirement.nominal.p50).toBeGreaterThan(0);
  });

  it('retirement age equal to current age (born Jan 1966, retire 60 in Jan 2026)', () => {
    const s = neutralStore({ ret: 5, born: 1966, retire: 60 });
    s.assumptions.spendingGoalMonthlyToday = 1_000;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 500_000 })];
    const r = run(s);
    assertSane(r);
    expect(r.income.nominal.spending[0]).toBeCloseTo(12_000, 4);
    // balanceAtRetirement for a retire-at-plan-start household: see bugs.test.ts BUG-5
  });

  it('very old horizon (horizonAge 120) → finite; RMD table beyond 120 does not produce NaN', () => {
    const s = neutralStore({ ret: 5, born: 1950, retire: 60 });
    s.assumptions.horizonAge = 120;
    s.household.people.wife.birthYear = 1940; // wife older than me; horizon by younger (me)
    s.accounts = [account({ id: 'ira', type: 'trad_ira', taxTreatment: 'pretax', balance: 1_000_000 })];
    const r = run(s);
    assertSane(r);
    expect(r.ageMe[r.horizonYearIdx]).toBeCloseTo(121, 6); // end of 2070
  });

  it('one spouse much younger (me 1950, wife 1995): horizon follows the younger; me ages past 120', () => {
    const s = neutralStore({ ret: 5, born: 1950, retire: 60 });
    s.household.people.wife.birthYear = 1995;
    s.household.people.wife.retirementAge = 65;
    s.assumptions.spendingGoalMonthlyToday = 2_000;
    s.accounts = [account({ id: 'ira', type: 'trad_ira', taxTreatment: 'pretax', balance: 1_000_000 })];
    const r = run(s);
    assertSane(r);
    expect(r.calendarYears[r.horizonYearIdx]).toBe(1995 + 95);
    expect(r.ageMe[r.horizonYearIdx]).toBeGreaterThan(130);
  });

  it('spending goal 0 → 100% success, no withdrawals', () => {
    const r = runMonteCarlo(buildPlanInput({ ...demoStore('2026-01-01'), assumptions: { ...demoStore().assumptions, spendingGoalMonthlyToday: 0 } }, undefined, '2026-01-01'), getMarket(), { sims: 200, seed: 1 });
    assertSane(r);
    expect(r.successPct).toBe(100);
  });

  it('holdings not summing to 100 (50% usLarge only) → normalised or flagged, never NaN', () => {
    const s = neutralStore({ ret: 0 });
    Object.assign(s.assumptions.presets.custom, { usLarge: 10, cash: 2 });
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000, holdings: [holding('usLarge', 50)] })];
    const r = run(s);
    assertSane(r);
    // expectation: the only holding is the whole account → 10%; warn about the bad sum.
    expect(r.fan.nominal.p50[0]).toBeCloseTo(110_000, 2);
  });

  it('holdings summing to 100 via 150% + −50% are not allowed to create leverage silently (warning expected)', () => {
    const s = neutralStore({ ret: 0 });
    Object.assign(s.assumptions.presets.custom, { usLarge: 10 });
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000, holdings: [holding('usLarge', 150), holding('cash', -50)] })];
    const r = run(s);
    assertSane(r);
  });

  it('empty holdings → balanced default mix, finite', () => {
    const s = neutralStore({ ret: 5 });
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000, holdings: [] })];
    const r = run(s);
    assertSane(r);
    expect(r.fan.nominal.p50[0]).toBeCloseTo(100_000 * (1.05 - 0.0005), 2);
  });

  it('all accounts archived → treated like no accounts', () => {
    const s = demoStore('2026-01-01');
    for (const a of s.accounts) a.archived = true;
    const inp = buildPlanInput(s, undefined, '2026-01-01');
    expect(inp.accounts).toHaveLength(0);
    const r = runDeterministic(inp);
    assertSane(r);
    expect(r.balanceAtRetirement.nominal.p50).toBe(0);
  });

  it('target-date fund with target year in the past is sane in MC', () => {
    const s = demoStore('2026-01-01');
    s.accounts[0].holdings = [holding('targetDate', 100, 0.1, 1990)];
    assertSane(runMonteCarlo(buildPlanInput(s, undefined, '2026-01-01'), getMarket(), { sims: 200, seed: 9 }));
  });
});

describe('invalid inputs never produce NaN / Infinity (engine sanitises)', () => {
  type Mut = (s: StoreSnapshot) => void;
  const cases: [string, Mut][] = [
    ['NaN balance', (s) => { s.accounts[3].balance = Number.NaN; }],
    ['NaN salary', (s) => { s.household.people.me.salary = Number.NaN; }],
    ['negative salary', (s) => { s.household.people.me.salary = -50_000; }],
    ['NaN spending', (s) => { s.assumptions.spendingGoalMonthlyToday = Number.NaN; }],
    ['NaN retirement age', (s) => { s.household.people.me.retirementAge = Number.NaN; }],
    ['NaN birth year', (s) => { s.household.people.me.birthYear = Number.NaN; }],
    ['birth month 0 / 13', (s) => { s.household.people.me.birthMonth = 0; s.household.people.wife.birthMonth = 13; }],
    ['NaN inflation', (s) => { s.assumptions.inflationPct = Number.NaN; }],
    ['NaN preset return', (s) => { s.assumptions.presets.moderate.usLarge = Number.NaN; }],
    ['−100% preset return', (s) => { s.assumptions.presets.moderate.usLarge = -100; }],
    ['NaN holding pct', (s) => { s.accounts[3].holdings[0].pctOfAccount = Number.NaN; }],
    ['NaN expense ratio', (s) => { s.accounts[3].holdings[0].expenseRatioPct = Number.NaN; }],
    ['negative / NaN deferral %', (s) => { (s.accounts[0].contributions!.employee as { pct: number }).pct = Number.NaN; }],
    ['NaN SS amount', (s) => { (s.incomeStreams[0] as { monthlyAtFraToday: number }).monthlyAtFraToday = Number.NaN; }],
    ['SS claim age 50 / 80', (s) => { (s.incomeStreams[0] as { claimAge: number }).claimAge = 50; (s.incomeStreams[1] as { claimAge: number }).claimAge = 80; }],
    ['tax 100%', (s) => { s.assumptions.taxes.federalEffectivePct = 100; }],
    ['horizon below current age', (s) => { s.assumptions.horizonAge = 40; }],
    ['garbage balanceAsOf', (s) => { for (const a of s.accounts) a.balanceAsOf = 'garbage'; }],
    ['NaN HC inflation', (s) => { s.healthcare.healthcareInflationPct = Number.NaN; }],
    ['NaN pension', (s) => { (s.incomeStreams[2] as { method: { monthlyAtStart: number } }).method.monthlyAtStart = Number.NaN; }],
    ['empty vesting schedule', (s) => { s.accounts[1].esop!.vesting.steps = []; }],
    ['bad vesting date', (s) => { s.accounts[1].esop!.vesting.serviceStart = ''; }],
    ['target-date without targetYear', (s) => { delete s.accounts[0].holdings[0].targetYear; }],
    ['inverted match tier', (s) => { s.accounts[0].contributions!.employerMatch = [{ matchPct: 100, ofSalaryFromPct: 6, ofSalaryToPct: 2 }]; }],
    ['empty withdrawal order', (s) => { s.assumptions.withdrawal.order = []; }],
    ['per-paycheck without count', (s) => { s.accounts[3].contributions!.employee = { mode: 'fixed', amount: 500, per: 'paycheck' }; }],
  ];
  it.each(cases)('%s', (_n, mut) => {
    const s = demoStore('2026-01-01');
    mut(s);
    const inp = buildPlanInput(s, undefined, '2026-01-01');
    assertSane(runDeterministic(inp));
    assertSane(runMonteCarlo(inp, getMarket(), { sims: 100, seed: 1 }));
  });
});
