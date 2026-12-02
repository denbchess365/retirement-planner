import { describe, expect, it } from 'vitest';
import { demoStore, emptyStore } from '../../src/model/defaults';
import { buildPlanInput } from '../../src/model/buildPlanInput';
import { baselineLevers, describeOverrides, findTargets, leversToOverrides, overridesToLevers } from '../../src/ui/whatif';

describe('What-If slider → scenario mapping', () => {
  const s = demoStore('2026-01-01');
  const t = findTargets(s);
  const base = baselineLevers(s, t);

  it('finds the demo targets', () => {
    expect(t.meAccountId).toBe('demo-401k');
    expect(t.wife).toEqual({ accountId: 'demo-state', mode: 'pct', perToMonthly: 1 });
    expect(t.extraDefaultId).toBe('demo-brokerage'); // no "Schwab" in demo → first taxable
    expect(base.mePct).toBe(8);
    expect(base.claim).toEqual({ me: 67, wife: 67 });
    expect(base.spending).toBe(7000);
  });

  it('baseline levers produce no overrides', () => {
    expect(leversToOverrides(base, base, t)).toEqual({});
  });

  it('maps each lever', () => {
    const o = leversToOverrides({
      ...base, mePct: 10, wifeValue: 7, extraMonthly: 500, retire: { me: 63, wife: 62 }, claim: { me: 70, wife: 67 }, spending: 6500, equityPct: 70,
    }, base, t);
    expect(o).toEqual({
      people: { me: { retirementAge: 63 } },
      ssClaimAge: { me: 70 },
      accountContrib: { 'demo-401k': { employeePct: 10 }, 'demo-state': { employeePct: 7 } },
      extraMonthlySavings: { accountId: 'demo-brokerage', monthly: 500 },
      spendingGoalMonthlyToday: 6500,
      allocationOverride: { equityPct: 70 },
    });
    // the scenario applies cleanly
    const input = buildPlanInput(s, { id: 'x', name: 'x', createdAt: '2026-01-01', overrides: o });
    expect(input.household.people.me.retirementAge).toBe(63);
    expect(input.accounts.find((a) => a.id === 'demo-brokerage')!.extraMonthly).toBe(500);
  });

  it('round-trips through overridesToLevers', () => {
    const l = { ...base, mePct: 12, retire: { me: 66.5, wife: 62 }, extraMonthly: 250, spending: 8000 };
    const o = leversToOverrides(l, base, t);
    expect(overridesToLevers(o, base, t)).toEqual(l);
  });

  it('prefers an account named like "Schwab — Me" for extra savings', () => {
    const e = emptyStore('2026-01-01');
    expect(findTargets(e).extraDefaultId).toBe('tpl-schwab-me');
  });

  it('wife fixed-amount account is converted to monthly', () => {
    const x = demoStore('2026-01-01');
    x.accounts = x.accounts.filter((a) => a.id !== 'demo-state'); // wife: Roth IRA $7,000/yr fixed
    const tt = findTargets(x);
    expect(tt.wife?.mode).toBe('fixed');
    const b = baselineLevers(x, tt);
    expect(b.wifeValue).toBeCloseTo(7000 / 12, 6);
    const o = leversToOverrides({ ...b, wifeValue: 1000 }, b, tt);
    expect(o.accountContrib).toEqual({ 'demo-roth': { fixedAmount: 12000 } });
  });

  it('describes overrides', () => {
    const d = describeOverrides({ people: { me: { retirementAge: 63 } }, spendingGoalMonthlyToday: 6000 }, { me: 'Alex', wife: 'Sam' }, () => 'Acct');
    expect(d).toBe('Alex retires 63 · spend $6,000/mo');
  });
});
