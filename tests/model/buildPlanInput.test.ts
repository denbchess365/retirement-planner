import { describe, expect, it } from 'vitest';
import { buildPlanInput } from '../../src/model/buildPlanInput';
import { applyAllocation, applyOverrides } from '../../src/model/overrides';
import { demoStore, emptyStore } from '../../src/model/defaults';
import { runDeterministic } from '../../src/engine/run';
import type { Scenario } from '../../src/model/schema';

const scen = (overrides: Scenario['overrides']): Scenario => ({ id: 's', name: 'S', createdAt: '2026-01-01', overrides });

describe('buildPlanInput', () => {
  it('drops archived accounts and strips stored-only fields', () => {
    const s = demoStore('2026-03-15');
    s.accounts[0].archived = true;
    s.accounts[1].notes = 'n';
    const p = buildPlanInput(s);
    expect(p.accounts.length).toBe(s.accounts.length - 1);
    expect(p.accounts.find((a) => a.id === s.accounts[0].id)).toBeUndefined();
    const a = p.accounts[0] as unknown as Record<string, unknown>;
    expect(a.archived).toBeUndefined();
    expect(a.notes).toBeUndefined();
    expect(a.createdAt).toBeUndefined();
  });
  it('starts at the latest balanceAsOf of a funded account', () => {
    const s = demoStore('2026-03-15');
    s.accounts[2].balanceAsOf = '2026-05-20';
    expect(buildPlanInput(s).startDate).toBe('2026-05-20');
    const e = emptyStore('2026-02-01');
    expect(buildPlanInput(e).startDate).toBe('2026-02-01');
  });
  it('does not mutate the store and is JSON-serializable', () => {
    const s = demoStore();
    const before = JSON.stringify(s);
    const p = buildPlanInput(s, scen({ people: { me: { retirementAge: 60 } }, allocationOverride: { equityPct: 30 } }));
    expect(JSON.stringify(s)).toBe(before);
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
  });
  it('applies overrides', () => {
    const s = demoStore();
    const p = buildPlanInput(s, scen({
      people: { me: { retirementAge: 60, salaryGrowthPct: 1 } },
      accountContrib: { 'demo-401k': { employeePct: 12 }, 'demo-roth': { fixedAmount: 5_000 } },
      extraMonthlySavings: { accountId: 'demo-brokerage', monthly: 300 },
      ssClaimAge: { wife: 70 },
      spendingGoalMonthlyToday: 9_000,
      assumptions: { preset: 'conservative', horizonAge: 90, inflationPct: 3, method: 'historical' },
    }));
    expect(p.household.people.me.retirementAge).toBe(60);
    expect(p.household.people.me.salaryGrowthPct).toBe(1);
    expect(p.accounts.find((a) => a.id === 'demo-401k')!.contributions!.employee).toEqual({ mode: 'pctSalary', pct: 12 });
    expect(p.accounts.find((a) => a.id === 'demo-roth')!.contributions!.employee).toMatchObject({ mode: 'fixed', amount: 5_000, per: 'year' });
    expect(p.accounts.find((a) => a.id === 'demo-brokerage')!.extraMonthly).toBe(300);
    const ss = p.incomeStreams.find((x) => x.kind === 'socialSecurity' && x.owner === 'wife');
    expect(ss && ss.kind === 'socialSecurity' && ss.claimAge).toBe(70);
    expect(p.assumptions.spendingGoalMonthlyToday).toBe(9_000);
    expect(p.assumptions.preset).toBe('conservative');
    expect(p.assumptions.horizonAge).toBe(90);
    expect(p.assumptions.inflationPct).toBe(3);
    expect(p.assumptions.method).toBe('historical');
  });
  it('allocation override re-splits non-target-date holdings, leaves ESOP alone', () => {
    const p = buildPlanInput(demoStore(), scen({ allocationOverride: { equityPct: 40 } }));
    const brk = p.accounts.find((a) => a.id === 'demo-brokerage')!.holdings;
    const eq = brk.filter((h) => ['usLarge', 'intlDev'].includes(h.assetClass)).reduce((s, h) => s + h.pctOfAccount, 0);
    expect(eq).toBeCloseTo(40, 9);
    expect(brk.find((h) => h.assetClass === 'usLarge')!.pctOfAccount).toBeCloseTo(30, 9); // 60:20 kept
    const k = p.accounts.find((a) => a.id === 'demo-401k')!.holdings;
    expect(k.find((h) => h.assetClass === 'targetDate')!.pctOfAccount).toBe(80);
    expect(k.find((h) => h.assetClass === 'usSmall')!.pctOfAccount).toBeCloseTo(8, 9);
    expect(k.find((h) => h.assetClass === 'usBonds')!.pctOfAccount).toBeCloseTo(12, 9); // added generic bond holding
    expect(p.accounts.find((a) => a.id === 'demo-esop')!.holdings[0].pctOfAccount).toBe(100);
  });
  it('applyAllocation with an all-equity account adds a bond holding', () => {
    const h = applyAllocation([{ id: 'x', name: 'x', pctOfAccount: 100, expenseRatioPct: 0.1, assetClass: 'usLarge' }], 70, 'a');
    expect(h.map((x) => x.assetClass)).toEqual(['usLarge', 'usBonds']);
    expect(h[0].pctOfAccount).toBeCloseTo(70, 9);
    expect(h[1].pctOfAccount).toBeCloseTo(30, 9);
  });
  it('applyOverrides without overrides returns an equal copy', () => {
    const s = demoStore();
    const parts = { household: s.household, accounts: [], incomeStreams: s.incomeStreams, assumptions: s.assumptions };
    const r = applyOverrides(parts, undefined);
    expect(r).toEqual(parts);
    expect(r.household).not.toBe(parts.household);
  });
  it('more retirement-age delay ⇒ higher balance at retirement (deterministic)', () => {
    const s = demoStore();
    const a = runDeterministic(buildPlanInput(s)).balanceAtRetirement.nominal.p50;
    const b = runDeterministic(buildPlanInput(s, scen({ people: { me: { retirementAge: 67 } } }))).balanceAtRetirement.nominal.p50;
    expect(b).toBeGreaterThan(a);
  });
});
