// QA helpers — independent black-box fixtures (no engine internals).
import { emptyStore } from '../../src/model/defaults';
import { buildPlanInput } from '../../src/model/buildPlanInput';
import type { Account, ContributionPlan, Holding, IncomeStream, PersonId, StoreSnapshot } from '../../src/model/schema';
import type { PlanInput, ReturnsFile, SeriesId } from '../../src/engine/types';
import { loadMarket } from '../../src/engine/market';

export const START = '2026-01-01';

/** A store where everything is neutral: no accounts, no income, no healthcare, 0 tax, 0 inflation,
 *  custom preset with every class at `ret`%, spending 0. Both spouses born `born` (January). */
export function neutralStore(opts: { ret?: number; born?: number; retire?: number } = {}): StoreSnapshot {
  const s = emptyStore(`${START}T00:00:00Z`);
  const ret = opts.ret ?? 0;
  const born = opts.born ?? 1970;
  for (const pid of ['me', 'wife'] as PersonId[]) {
    Object.assign(s.household.people[pid], { birthYear: born, birthMonth: 1, retirementAge: opts.retire ?? 65, salary: 0, salaryGrowthPct: 0 });
  }
  s.accounts = [];
  s.incomeStreams = [];
  s.healthcare.pre65 = { monthlyPremiumToday: 0, annualOopToday: 0 };
  s.healthcare.post65 = { partBMonthlyToday: 0, partDMonthlyToday: 0, supplement: 'medigap', supplementMonthlyToday: 0, annualOopToday: 0 };
  const a = s.assumptions;
  a.method = 'deterministic';
  a.preset = 'custom';
  a.presets.custom = { usLarge: ret, usSmall: ret, intlDev: ret, em: ret, usBonds: ret, tips: ret, cash: ret };
  a.inflationPct = 0;
  a.taxes = { federalEffectivePct: 0, stateEffectivePct: 0, ltcgPct: 0, taxableGainFraction: 0, ssTaxablePct: 0, earlyWithdrawalPenalty: false };
  a.spendingGoalMonthlyToday = 0;
  return s;
}

export function holding(cls: Holding['assetClass'], pct = 100, er = 0, targetYear?: number): Holding {
  return { id: `h-${cls}-${pct}-${targetYear ?? ''}`, name: cls, pctOfAccount: pct, expenseRatioPct: er, assetClass: cls, ...(targetYear ? { targetYear } : {}) };
}

export function account(p: Partial<Account> & Pick<Account, 'id' | 'type' | 'taxTreatment'>): Account {
  return {
    name: p.id, owner: 'me', balance: 0, balanceAsOf: START, holdings: [holding('usLarge')],
    archived: false, createdAt: START, updatedAt: START, ...p,
  };
}

export function plan(p: Partial<ContributionPlan>): ContributionPlan {
  return { employee: { mode: 'none' }, catchUpEnabled: true, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: 'me', ...p };
}

export const MATCH_100_4_50_2 = [
  { matchPct: 100, ofSalaryFromPct: 0, ofSalaryToPct: 4 },
  { matchPct: 50, ofSalaryFromPct: 4, ofSalaryToPct: 6 },
];

export function ss(owner: PersonId, pia: number, claimAge: number, spousal = true): IncomeStream {
  return { kind: 'socialSecurity', id: owner === 'me' ? 'ss-me' : 'ss-wife', owner, monthlyAt62Today: 0, monthlyAtFraToday: pia, monthlyAt70Today: 0, claimAge, spousalEnabled: spousal };
}

export function input(s: StoreSnapshot): PlanInput {
  return buildPlanInput(s, undefined, START);
}

/** Relative closeness helper. */
export function near(actual: number, expected: number, tol = 0.01): boolean {
  return Math.abs(actual - expected) <= tol;
}

/** Build a small ReturnsFile fixture. `rows[i]` = values for year firstYear+i. */
export function fixtureMarket(firstYear: number, rows: Partial<Record<SeriesId, number>>[], proxied: Partial<Record<SeriesId, number[]>> = {}) {
  const ids: SeriesId[] = ['sp500', 'smallCap', 'intl', 'tbill', 'tbond10', 'baa', 'cpi'];
  const series = Object.fromEntries(ids.map((id) => [id, rows.map((r) => r[id] ?? 0)])) as Record<SeriesId, number[]>;
  const file: ReturnsFile = {
    sources: [], firstYear, lastYear: firstYear + rows.length - 1, series, proxied, notes: [],
  };
  return loadMarket(file);
}

export function allFinite(arr: ArrayLike<number>): boolean {
  for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) return false;
  return true;
}
