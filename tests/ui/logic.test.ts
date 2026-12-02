import { describe, expect, it } from 'vitest';
import { demoStore } from '../../src/model/defaults';
import { allocationByClass, allocationByTax, annualize, esopStatus, matchInfo, matchSentence, netWorth, staleAccounts } from '../../src/ui/logic';
import { parseHash } from '../../src/ui/router';

describe('match tiers', () => {
  const tiers = [{ matchPct: 100, ofSalaryFromPct: 0, ofSalaryToPct: 4 }, { matchPct: 50, ofSalaryFromPct: 4, ofSalaryToPct: 6 }];
  it('plain-English sentence', () => {
    expect(matchSentence(tiers)).toBe('100% of the first 4% of pay, then 50% of the next 2%.');
    expect(matchSentence([])).toBe('No employer match.');
    expect(matchSentence([{ matchPct: 50, ofSalaryFromPct: 0, ofSalaryToPct: 6 }])).toBe('50% of the first 6% of pay.');
  });
  it('match $ at salary', () => {
    const plan = { employee: { mode: 'pctSalary' as const, pct: 6 }, catchUpEnabled: false, employerMatch: tiers, annualIncreasePct: 0, stopAtRetirementOf: 'me' as const };
    expect(matchInfo(plan, 100_000).match).toBeCloseTo(5000);
    expect(matchInfo({ ...plan, employee: { mode: 'pctSalary', pct: 3 } }, 100_000).match).toBeCloseTo(3000);
    expect(matchInfo(plan, 100_000).maxAtPct).toBe(6);
  });
});

describe('household figures', () => {
  const s = demoStore('2026-01-01');
  it('net worth and allocation add up', () => {
    expect(netWorth(s)).toBe(620_000);
    const byClass = allocationByClass(s.accounts, s.assumptions.glidePath, 2026);
    const sum = Object.values(byClass).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(620_000, 6);
    expect(byClass.companyStock).toBe(50_000);
    const byTax = allocationByTax(s.accounts);
    expect(byTax.pretax).toBe(450_000);
    expect(byTax.hsa).toBe(20_000);
  });
  it('stale balances after 90 days', () => {
    expect(staleAccounts(s, '2026-03-01')).toHaveLength(0);
    expect(staleAccounts(s, '2026-05-01').length).toBe(6);
  });
  it('ESOP vested status (4 yrs of 7-yr graded = 40%)', () => {
    const st = esopStatus(s.accounts.find((a) => a.type === 'esop')!, '2026-01-01')!;
    expect(st.vestedPct).toBe(40);
    expect(st.vested).toBeCloseTo(20_000);
  });
  it('annualize', () => {
    expect(annualize([10, 10])).toBeCloseTo(10);
    expect(annualize([50, -50])).toBeCloseTo(-13.397, 2);
  });
});

describe('router', () => {
  it('parses hashes', () => {
    expect(parseHash('#/accounts/edit/abc')).toEqual({ tab: 'accounts', parts: ['edit', 'abc'] });
    expect(parseHash('')).toEqual({ tab: 'dashboard', parts: [] });
    expect(parseHash('#/nope')).toEqual({ tab: 'dashboard', parts: [] });
  });
});
