// What-If slider state <-> ScenarioOverrides (pure; tested in tests/ui/whatif.test.ts).
import type { Account, PersonId, ScenarioOverrides, StoreSnapshot } from '../model/schema';
import { money } from './format';

export interface WifeTarget {
  accountId: string;
  mode: 'pct' | 'fixed';
  /** fixed mode: how many of the account's `per` units make up one month. */
  perToMonthly: number;
}

export interface WhatIfTargets {
  /** Me's %-of-salary 401(k)/403(b) (or any %-of-salary plan owned by me). */
  meAccountId: string | null;
  wife: WifeTarget | null;
  /** Default destination for extra monthly savings (an account named like "Schwab — Me"). */
  extraDefaultId: string | null;
  /** Candidates for the extra-savings picker. */
  extraCandidates: { id: string; name: string }[];
  /** Candidates for the "+1%" card: accounts with %-of-salary contributions. */
  pctAccounts: { id: string; name: string; owner: PersonId; pct: number }[];
}

export interface WhatIfLevers {
  mePct: number | null;
  wifeValue: number | null;        // pct, or $/month in fixed mode
  extraMonthly: number;
  extraAccountId: string | null;
  retire: Record<PersonId, number>;
  claim: Record<PersonId, number | null>; // null = no SS stream
  spending: number;
  equityPct: number | null;        // null = keep actual holdings
}

const active = (s: StoreSnapshot) => s.accounts.filter((a) => !a.archived);
const isPct = (a: Account) => a.contributions?.employee.mode === 'pctSalary';

export function findTargets(s: StoreSnapshot): WhatIfTargets {
  const acc = active(s);
  const me = acc.find((a) => a.owner === 'me' && (a.type === '401k' || a.type === '403b_457') && isPct(a))
    ?? acc.find((a) => a.owner === 'me' && isPct(a)) ?? null;
  let wife: WifeTarget | null = null;
  const wPct = acc.find((a) => a.owner === 'wife' && isPct(a));
  if (wPct) wife = { accountId: wPct.id, mode: 'pct', perToMonthly: 1 };
  else {
    const wFix = acc.find((a) => a.owner === 'wife' && a.contributions?.employee.mode === 'fixed');
    if (wFix && wFix.contributions?.employee.mode === 'fixed') {
      const e = wFix.contributions.employee;
      const perToMonthly = e.per === 'month' ? 1 : e.per === 'year' ? 1 / 12 : (e.paychecksPerYear ?? 26) / 12;
      wife = { accountId: wFix.id, mode: 'fixed', perToMonthly };
    }
  }
  const extraCandidates = acc.filter((a) => a.type !== 'esop' && a.type !== 'state_dc').map((a) => ({ id: a.id, name: a.name }));
  const schwabMe = acc.find((a) => /schwab/i.test(a.name) && a.owner === 'me')
    ?? acc.find((a) => /schwab/i.test(a.name))
    ?? acc.find((a) => a.type === 'taxable')
    ?? null;
  return {
    meAccountId: me?.id ?? null,
    wife,
    extraDefaultId: schwabMe?.id ?? extraCandidates[0]?.id ?? null,
    extraCandidates,
    pctAccounts: acc.filter(isPct).filter((a) => a.owner !== 'joint').map((a) => ({
      id: a.id, name: a.name, owner: a.owner as PersonId,
      pct: a.contributions!.employee.mode === 'pctSalary' ? a.contributions!.employee.pct : 0,
    })),
  };
}

export function baselineLevers(s: StoreSnapshot, t: WhatIfTargets): WhatIfLevers {
  const byId = (id: string | null) => s.accounts.find((a) => a.id === id);
  const meA = byId(t.meAccountId);
  const wA = t.wife ? byId(t.wife.accountId) : undefined;
  let wifeValue: number | null = null;
  const we = wA?.contributions?.employee;
  if (we?.mode === 'pctSalary') wifeValue = we.pct;
  else if (we?.mode === 'fixed' && t.wife) wifeValue = we.amount * t.wife.perToMonthly;
  const ss = (pid: PersonId) => {
    const x = s.incomeStreams.find((i) => i.kind === 'socialSecurity' && i.owner === pid);
    return x && x.kind === 'socialSecurity' ? x.claimAge : null;
  };
  return {
    mePct: meA?.contributions?.employee.mode === 'pctSalary' ? meA.contributions.employee.pct : null,
    wifeValue,
    extraMonthly: 0,
    extraAccountId: t.extraDefaultId,
    retire: { me: s.household.people.me.retirementAge, wife: s.household.people.wife.retirementAge },
    claim: { me: ss('me'), wife: ss('wife') },
    spending: s.assumptions.spendingGoalMonthlyToday,
    equityPct: null,
  };
}

const differs = (a: number | null | undefined, b: number | null | undefined) =>
  a != null && b != null && Math.abs(a - b) > 1e-9;

/** Only levers that differ from the baseline become overrides (empty object = baseline). */
export function leversToOverrides(l: WhatIfLevers, base: WhatIfLevers, t: WhatIfTargets): ScenarioOverrides {
  const o: ScenarioOverrides = {};
  for (const pid of ['me', 'wife'] as const) {
    if (differs(l.retire[pid], base.retire[pid])) {
      o.people ??= {};
      o.people[pid] = { retirementAge: l.retire[pid] };
    }
    if (differs(l.claim[pid], base.claim[pid])) {
      o.ssClaimAge ??= {};
      o.ssClaimAge[pid] = l.claim[pid]!;
    }
  }
  if (t.meAccountId && differs(l.mePct, base.mePct)) {
    o.accountContrib ??= {};
    o.accountContrib[t.meAccountId] = { employeePct: l.mePct! };
  }
  if (t.wife && differs(l.wifeValue, base.wifeValue)) {
    o.accountContrib ??= {};
    o.accountContrib[t.wife.accountId] = t.wife.mode === 'pct'
      ? { employeePct: l.wifeValue! }
      : { fixedAmount: round2(l.wifeValue! / t.wife.perToMonthly) };
  }
  if (l.extraMonthly > 0 && l.extraAccountId) o.extraMonthlySavings = { accountId: l.extraAccountId, monthly: l.extraMonthly };
  if (differs(l.spending, base.spending)) o.spendingGoalMonthlyToday = l.spending;
  if (l.equityPct != null) o.allocationOverride = { equityPct: l.equityPct };
  return o;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Load a saved scenario into the sliders. Overrides the sliders cannot show are ignored. */
export function overridesToLevers(o: ScenarioOverrides, base: WhatIfLevers, t: WhatIfTargets): WhatIfLevers {
  const l: WhatIfLevers = { ...base, retire: { ...base.retire }, claim: { ...base.claim } };
  for (const pid of ['me', 'wife'] as const) {
    const r = o.people?.[pid]?.retirementAge;
    if (r != null) l.retire[pid] = r;
    const c = o.ssClaimAge?.[pid];
    if (c != null && l.claim[pid] != null) l.claim[pid] = c;
  }
  if (t.meAccountId) {
    const c = o.accountContrib?.[t.meAccountId];
    if (c?.employeePct != null) l.mePct = c.employeePct;
  }
  if (t.wife) {
    const c = o.accountContrib?.[t.wife.accountId];
    if (t.wife.mode === 'pct' && c?.employeePct != null) l.wifeValue = c.employeePct;
    if (t.wife.mode === 'fixed' && c?.fixedAmount != null) l.wifeValue = round2(c.fixedAmount * t.wife.perToMonthly);
  }
  if (o.extraMonthlySavings) { l.extraMonthly = o.extraMonthlySavings.monthly; l.extraAccountId = o.extraMonthlySavings.accountId; }
  if (o.spendingGoalMonthlyToday != null) l.spending = o.spendingGoalMonthlyToday;
  if (o.allocationOverride) l.equityPct = o.allocationOverride.equityPct;
  return l;
}

/** One-line description of a scenario's changes, for lists. */
export function describeOverrides(o: ScenarioOverrides, names: { me: string; wife: string }, accountName: (id: string) => string): string {
  const parts: string[] = [];
  for (const pid of ['me', 'wife'] as const) {
    const r = o.people?.[pid]?.retirementAge;
    if (r != null) parts.push(`${names[pid]} retires ${r}`);
    const c = o.ssClaimAge?.[pid];
    if (c != null) parts.push(`${names[pid]} SS at ${+c.toFixed(2)}`);
  }
  for (const [id, c] of Object.entries(o.accountContrib ?? {})) {
    if (c.employeePct != null) parts.push(`${accountName(id)} ${+c.employeePct.toFixed(1)}%`);
    else if (c.fixedAmount != null) parts.push(`${accountName(id)} ${money(c.fixedAmount)}`);
  }
  if (o.extraMonthlySavings) parts.push(`+${money(o.extraMonthlySavings.monthly)}/mo to ${accountName(o.extraMonthlySavings.accountId)}`);
  if (o.spendingGoalMonthlyToday != null) parts.push(`spend ${money(o.spendingGoalMonthlyToday)}/mo`);
  if (o.allocationOverride) parts.push(`${o.allocationOverride.equityPct}% stocks`);
  return parts.length ? parts.join(' · ') : 'Same as baseline';
}
