// Apply What-If scenario overrides (PLAN §4 ScenarioOverrides). Pure: never mutates its inputs.
import type { AccountPlan } from '../engine/types';
import type { Assumptions, ContributionPlan, Holding, Household, IncomeStream, ScenarioOverrides } from './schema';

export interface OverridableParts {
  household: Household;
  accounts: AccountPlan[];
  incomeStreams: IncomeStream[];
  assumptions: Assumptions;
}

const EQUITY = new Set(['usLarge', 'usSmall', 'intlDev', 'em']);
const BONDS = new Set(['usBonds', 'tips', 'cash']);

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function defaultPlan(owner: AccountPlan['owner']): ContributionPlan {
  return { employee: { mode: 'none' }, catchUpEnabled: true, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: owner === 'wife' ? 'wife' : 'me' };
}

/**
 * Re-split the non-target-date, non-company-stock holdings of an account to `equityPct` equity /
 * (100 − equityPct) bonds, keeping the relative weights within each side. Target-date funds and company
 * stock keep their share. If a side has no holdings, a generic zero-fee index holding is added.
 */
export function applyAllocation(holdings: Holding[], equityPct: number, idPrefix: string): Holding[] {
  const fixed = holdings.filter((h) => h.assetClass === 'targetDate' || h.assetClass === 'companyStock');
  const eq = holdings.filter((h) => EQUITY.has(h.assetClass));
  const bd = holdings.filter((h) => BONDS.has(h.assetClass));
  const fixedPct = fixed.reduce((s, h) => s + h.pctOfAccount, 0);
  const room = Math.max(0, 100 - fixedPct);
  if (room <= 0) return holdings.map((h) => ({ ...h }));
  const e = Math.min(100, Math.max(0, equityPct)) / 100;
  const side = (hs: Holding[], share: number, fallback: Holding): Holding[] => {
    if (share <= 0) return [];
    const tot = hs.reduce((s, h) => s + h.pctOfAccount, 0);
    if (tot <= 0) return [{ ...fallback, pctOfAccount: room * share }];
    return hs.map((h) => ({ ...h, pctOfAccount: (h.pctOfAccount / tot) * room * share }));
  };
  return [
    ...fixed.map((h) => ({ ...h })),
    ...side(eq, e, { id: `${idPrefix}-whatif-eq`, name: 'Equity (What-If)', pctOfAccount: 0, expenseRatioPct: 0, assetClass: 'usLarge' }),
    ...side(bd, 1 - e, { id: `${idPrefix}-whatif-bd`, name: 'Bonds (What-If)', pctOfAccount: 0, expenseRatioPct: 0, assetClass: 'usBonds' }),
  ];
}

export function applyOverrides(parts: OverridableParts, o: ScenarioOverrides | undefined): OverridableParts {
  const r = clone(parts);
  if (!o) return r;
  for (const pid of ['me', 'wife'] as const) {
    const po = o.people?.[pid];
    if (!po) continue;
    if (po.retirementAge !== undefined) r.household.people[pid].retirementAge = po.retirementAge;
    if (po.salaryGrowthPct !== undefined) r.household.people[pid].salaryGrowthPct = po.salaryGrowthPct;
  }
  for (const [id, c] of Object.entries(o.accountContrib ?? {})) {
    const a = r.accounts.find((x) => x.id === id);
    if (!a) continue;
    const plan = a.contributions ?? defaultPlan(a.owner);
    if (c.employeePct !== undefined) plan.employee = { mode: 'pctSalary', pct: c.employeePct };
    else if (c.fixedAmount !== undefined) {
      plan.employee = plan.employee.mode === 'fixed' ? { ...plan.employee, amount: c.fixedAmount } : { mode: 'fixed', amount: c.fixedAmount, per: 'year' };
    }
    a.contributions = plan;
  }
  if (o.extraMonthlySavings) {
    const a = r.accounts.find((x) => x.id === o.extraMonthlySavings!.accountId);
    if (a) a.extraMonthly = (a.extraMonthly ?? 0) + o.extraMonthlySavings.monthly;
  }
  for (const pid of ['me', 'wife'] as const) {
    const age = o.ssClaimAge?.[pid];
    if (age === undefined) continue;
    for (const s of r.incomeStreams) if (s.kind === 'socialSecurity' && s.owner === pid) s.claimAge = age;
  }
  if (o.spendingGoalMonthlyToday !== undefined) r.assumptions.spendingGoalMonthlyToday = o.spendingGoalMonthlyToday;
  if (o.allocationOverride) {
    for (const a of r.accounts) {
      if (a.type === 'esop') continue;
      a.holdings = applyAllocation(a.holdings, o.allocationOverride.equityPct, a.id);
    }
  }
  const ao = o.assumptions;
  if (ao) {
    if (ao.preset !== undefined) r.assumptions.preset = ao.preset;
    if (ao.withdrawal !== undefined) r.assumptions.withdrawal = clone(ao.withdrawal);
    if (ao.horizonAge !== undefined) r.assumptions.horizonAge = ao.horizonAge;
    if (ao.inflationPct !== undefined) r.assumptions.inflationPct = ao.inflationPct;
    if (ao.method !== undefined) r.assumptions.method = ao.method;
  }
  return r;
}
