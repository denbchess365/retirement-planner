// Employee deferrals, employer match, IRS limits and catch-ups (PLAN §5.2 step 6, §5.7).
import type { ContributionPlan, IrsLimitsRow, MatchTier } from '../model/schema';

/**
 * Which IRS limit an account's employee contributions count against.
 *  k402g — 401(k) and 403(b): one 402(g) limit (+ catch-up) shared across all of a person's such plans.
 *  k457  — governmental 457(b): its own separate 402(g)-sized limit.
 *  ira   — Traditional + Roth IRA: one IRA limit per person.
 *  hsa   — HSA: family limit (+55 catch-up) per account (coverage type isn't stored; married ⇒ family assumed).
 *  s415  — employer plans without elective deferrals (state DC pick-up contributions, ESOP): 415(c) only.
 *  none  — taxable / cash / other: no limits.
 */
export type LimitGroup = 'k402g' | 'k457' | 'ira' | 'hsa' | 's415' | 'none';

export interface LimitState { base: number; catchUp: number }

export interface AnnualContrib {
  employee: number;        // regular employee deferral (counts toward 415(c))
  employeeCatchUp: number; // catch-up portion (excluded from 415(c))
  employer: number;        // match + non-elective
  capped: boolean;         // some desired contribution was cut by a limit
}

export function blankLimits(): IrsLimitsRow {
  return {
    year: 0, deferral402g: 0, catchUp50: 0, superCatchUp60to63: 0, annualAdditions415c: 0, compLimit401a17: 0,
    iraLimit: 0, iraCatchUp50: 0, hsaSelf: 0, hsaFamily: 0, hsaCatchUp55: 0, rothCatchUpWageThreshold: 0, verified: false,
  };
}

/**
 * IRS limits for `year`. Years in the table use their row; years before the table use the first row;
 * years after it use the last row × `cpiRatio` (= CPI(year) / CPI(last table year) along the path),
 * each amount rounded DOWN to $500. Returns the table row itself when no scaling is needed (no copy),
 * otherwise fills and returns `scratch`. Hot path: no allocation.
 */
export function irsLimitsAt(rows: IrsLimitsRow[], year: number, cpiRatio: number, scratch: IrsLimitsRow): IrsLimitsRow {
  let first = rows[0], last = rows[0];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.year === year) return r;
    if (r.year < first.year) first = r;
    if (r.year > last.year) last = r;
  }
  if (!last) return scratch;
  if (year < first.year) return first;
  const f = (v: number) => Math.floor((v * cpiRatio) / 500 + 1e-9) * 500;
  scratch.year = year;
  scratch.verified = false;
  scratch.deferral402g = f(last.deferral402g);
  scratch.catchUp50 = f(last.catchUp50);
  scratch.superCatchUp60to63 = f(last.superCatchUp60to63);
  scratch.annualAdditions415c = f(last.annualAdditions415c);
  scratch.compLimit401a17 = f(last.compLimit401a17);
  scratch.iraLimit = f(last.iraLimit);
  scratch.iraCatchUp50 = f(last.iraCatchUp50);
  scratch.hsaSelf = f(last.hsaSelf);
  scratch.hsaFamily = f(last.hsaFamily);
  scratch.hsaCatchUp55 = f(last.hsaCatchUp55);
  scratch.rothCatchUpWageThreshold = f(last.rothCatchUpWageThreshold);
  return scratch;
}

/** As irsLimitsAt, but always copies into `out`. */
export function irsLimitsInto(rows: IrsLimitsRow[], year: number, cpiRatio: number, out: IrsLimitsRow): IrsLimitsRow {
  const r = irsLimitsAt(rows, year, cpiRatio, out);
  if (r !== out) Object.assign(out, r);
  return out;
}

export function irsLimitsFor(rows: IrsLimitsRow[], year: number, cpiRatio = 1): IrsLimitsRow {
  return irsLimitsInto(rows, year, cpiRatio, blankLimits());
}

export function lastTableYear(rows: IrsLimitsRow[]): number {
  let y = -Infinity;
  for (const r of rows) if (r.year > y) y = r.year;
  return y;
}

/** Employer match for a deferral % of (already capped) compensation. Tiers are in % of pay. */
export function matchAmount(tiers: MatchTier[], deferralPct: number, comp: number): number {
  let m = 0;
  for (const t of tiers) {
    const covered = Math.max(0, Math.min(deferralPct, t.ofSalaryToPct) - t.ofSalaryFromPct);
    m += (t.matchPct / 100) * (covered / 100) * comp;
  }
  return m;
}

/** Base (non-catch-up) annual limit for a group. */
export function baseLimit(l: IrsLimitsRow, g: LimitGroup): number {
  switch (g) {
    case 'k402g': case 'k457': return l.deferral402g;
    case 'ira': return l.iraLimit;
    case 'hsa': return l.hsaFamily;
    default: return Infinity;
  }
}

/** Catch-up allowance by age-in-year (age attained by Dec 31). Super catch-up (60–63) replaces the 50+ one. */
export function catchUpLimit(l: IrsLimitsRow, g: LimitGroup, ageInYear: number): number {
  switch (g) {
    case 'k402g': case 'k457':
      if (ageInYear >= 60 && ageInYear <= 63 && l.superCatchUp60to63 > 0) return l.superCatchUp60to63;
      return ageInYear >= 50 ? l.catchUp50 : 0;
    case 'ira': return ageInYear >= 50 ? l.iraCatchUp50 : 0;
    case 'hsa': return ageInYear >= 55 ? l.hsaCatchUp55 : 0;
    default: return 0;
  }
}

/** From 2026, catch-ups of employees whose prior-year wages exceed the threshold must be Roth. */
export function catchUpMustBeRoth(year: number, priorYearWages: number, l: IrsLimitsRow): boolean {
  return year >= 2026 && l.rothCatchUpWageThreshold > 0 && priorYearWages > l.rothCatchUpWageThreshold;
}

/** Desired (pre-limit) annual employee contribution. `yearIndex` = years since plan start (escalation). */
export function desiredEmployee(plan: ContributionPlan, comp: number, yearIndex: number): number {
  const e = plan.employee;
  switch (e.mode) {
    case 'none': return 0;
    case 'pctSalary': {
      let pct = e.pct + plan.annualIncreasePct * yearIndex;
      if (plan.annualIncreasePct > 0 && plan.maxEmployeePct !== undefined) pct = Math.min(pct, Math.max(e.pct, plan.maxEmployeePct));
      return Math.max(0, pct) / 100 * comp;
    }
    case 'fixed': {
      const per = e.per === 'year' ? 1 : e.per === 'month' ? 12 : (e.paychecksPerYear ?? 26);
      return Math.max(0, e.amount) * per * Math.pow(1 + plan.annualIncreasePct / 100, yearIndex);
    }
  }
}

export interface AnnualContribArgs {
  plan: ContributionPlan;
  salary: number;          // owner's nominal annual salary this year
  yearIndex: number;
  ageInYear: number;
  limits: IrsLimitsRow;
  group: LimitGroup;
  /** Remaining limits shared with the person's other accounts in the same group (mutated). Fresh if omitted. */
  state?: LimitState;
  extraAnnual?: number;    // extra savings from a What-If scenario, added to the employee amount
  out?: AnnualContrib;
}

/**
 * One account's contributions for a full year at this year's rates (the caller pro-rates by working time).
 * Order: comp capped at 401(a)(17) → desired deferral → base limit (shared) → catch-up (if enabled) →
 * match on the actual deferral % → non-elective → 415(c) cap on employee + employer (catch-up excluded;
 * employer money is reduced first).
 */
export function annualContribution(a: AnnualContribArgs): AnnualContrib {
  const out = a.out ?? { employee: 0, employeeCatchUp: 0, employer: 0, capped: false };
  const l = a.limits;
  const comp = Math.max(0, Math.min(a.salary, l.compLimit401a17 > 0 ? l.compLimit401a17 : a.salary));
  const desired = desiredEmployee(a.plan, comp, a.yearIndex) + (a.extraAnnual ?? 0);
  const st = a.state ?? { base: baseLimit(l, a.group), catchUp: catchUpLimit(l, a.group, a.ageInYear) };
  const emp = Math.min(desired, Math.max(0, st.base));
  st.base -= emp;
  const cu = a.plan.catchUpEnabled ? Math.min(desired - emp, Math.max(0, st.catchUp)) : 0;
  st.catchUp -= cu;
  let capped = desired - emp - cu > 0.005;
  let employer = 0;
  if (comp > 0) {
    employer = matchAmount(a.plan.employerMatch, ((emp + cu) / comp) * 100, comp) + ((a.plan.employerNonElectivePct ?? 0) / 100) * comp;
  }
  if (a.group === 'k402g' || a.group === 'k457' || a.group === 's415') {
    const cap = l.annualAdditions415c;
    if (cap > 0 && emp + employer > cap + 0.005) {
      employer = Math.max(0, cap - emp);
      capped = true;
    }
  }
  out.employee = emp;
  out.employeeCatchUp = cu;
  out.employer = employer;
  out.capped = capped;
  return out;
}
