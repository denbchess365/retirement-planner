// Pure UI-side domain helpers (no DOM, no Preact). Unit-tested in tests/ui/.
import type {
  Account, AccountType, AssetClass, ContributionPlan, EmployeeContribution, GlidePathSpec, Household, MatchTier,
  Owner, PersonId, StoreSnapshot, TaxTreatment,
} from '../model/schema';
import { BASE_ASSET_CLASSES } from '../model/schema';
import { glideWeights } from '../engine/glidepath';
import { matchAmount } from '../engine/contributions';
import { decimalDate, serviceYearsAt, vestedPct } from '../engine/vesting';
import { daysBetween } from './format';

// ------------------------------------------------------------------ labels

export const ACCOUNT_TYPES: { value: AccountType; label: string; tax: TaxTreatment }[] = [
  { value: '401k', label: '401(k)', tax: 'pretax' },
  { value: '403b_457', label: '403(b) / 457(b)', tax: 'pretax' },
  { value: 'state_dc', label: 'State retirement plan', tax: 'pretax' },
  { value: 'trad_ira', label: 'Traditional IRA', tax: 'pretax' },
  { value: 'roth_ira', label: 'Roth IRA', tax: 'roth' },
  { value: 'taxable', label: 'Taxable brokerage', tax: 'taxable' },
  { value: 'esop', label: 'ESOP', tax: 'pretax' },
  { value: 'hsa', label: 'HSA', tax: 'hsa' },
  { value: 'cash', label: 'Cash / savings', tax: 'taxable' },
  { value: 'other', label: 'Other', tax: 'taxable' },
];
export const typeLabel = (t: AccountType) => ACCOUNT_TYPES.find((x) => x.value === t)?.label ?? t;
export const defaultTaxFor = (t: AccountType): TaxTreatment => ACCOUNT_TYPES.find((x) => x.value === t)?.tax ?? 'taxable';

export const TAX_LABELS: Record<TaxTreatment, string> = { pretax: 'Pre-tax', roth: 'Roth', taxable: 'Taxable', hsa: 'HSA' };

export const CLASS_LABELS: Record<AssetClass, string> = {
  usLarge: 'US large cap', usSmall: 'US small cap', intlDev: 'International', em: 'Emerging markets',
  usBonds: 'US bonds', tips: 'TIPS', cash: 'Cash', targetDate: 'Target-date fund', companyStock: 'Company stock',
};

/** Account types with an employer plan (match / non-elective / ESOP-style contributions make sense). */
export const EMPLOYER_TYPES = new Set<AccountType>(['401k', '403b_457', 'state_dc', 'esop']);

export function ownerName(h: Household, o: Owner): string {
  return o === 'joint' ? 'Joint' : h.people[o].displayName;
}

/** Salary that drives an account's %-of-pay contributions (joint → me). */
export function ownerSalary(h: Household, o: Owner): number {
  return h.people[o === 'wife' ? 'wife' : 'me'].salary;
}

// ------------------------------------------------------------------ contributions

export function paychecksOf(e: EmployeeContribution): number {
  return e.mode === 'fixed' && e.per === 'paycheck' ? (e.paychecksPerYear ?? 26) : 26;
}

/** Annual employee contribution at current salary (before limits). */
export function annualEmployee(plan: ContributionPlan | undefined, salary: number): number {
  if (!plan) return 0;
  const e = plan.employee;
  if (e.mode === 'pctSalary') return (e.pct / 100) * salary;
  if (e.mode === 'fixed') return e.amount * (e.per === 'year' ? 1 : e.per === 'month' ? 12 : (e.paychecksPerYear ?? 26));
  return 0;
}

/** Plain-English match sentence: "100% of the first 4% of pay, then 50% of the next 2%". */
export function matchSentence(tiers: MatchTier[]): string {
  const ts = [...tiers].filter((t) => t.ofSalaryToPct > t.ofSalaryFromPct).sort((a, b) => a.ofSalaryFromPct - b.ofSalaryFromPct);
  if (ts.length === 0) return 'No employer match.';
  const n = (x: number) => `${+x.toFixed(2)}%`;
  const parts = ts.map((t, i) => {
    const width = t.ofSalaryToPct - t.ofSalaryFromPct;
    if (i === 0 && t.ofSalaryFromPct === 0) return `${n(t.matchPct)} of the first ${n(width)} of pay`;
    if (i > 0 && Math.abs(ts[i - 1].ofSalaryToPct - t.ofSalaryFromPct) < 1e-9) return `${n(t.matchPct)} of the next ${n(width)}`;
    return `${n(t.matchPct)} of pay from ${n(t.ofSalaryFromPct)} to ${n(t.ofSalaryToPct)}`;
  });
  return parts.length === 1 ? `${parts[0]}.` : `${parts.slice(0, -1).join(', ')}, then ${parts[parts.length - 1]}.`;
}

export interface MatchInfo { deferralPct: number; match: number; maxMatch: number; maxAtPct: number }

/** Match at current salary for the plan's current deferral, and the maximum available. */
export function matchInfo(plan: ContributionPlan, salary: number, compLimit = Infinity): MatchInfo {
  const comp = Math.min(salary, compLimit);
  const deferralPct = salary > 0 ? (annualEmployee(plan, salary) / salary) * 100 : 0;
  const maxAtPct = plan.employerMatch.reduce((m, t) => Math.max(m, t.ofSalaryToPct), 0);
  return {
    deferralPct,
    match: matchAmount(plan.employerMatch, deferralPct, comp),
    maxMatch: matchAmount(plan.employerMatch, maxAtPct, comp),
    maxAtPct,
  };
}

// ------------------------------------------------------------------ balances, staleness, ESOP

export const activeAccounts = (s: StoreSnapshot) => s.accounts.filter((a) => !a.archived);

/** Pension-option plan accounts hold member contributions that fund a defined-benefit pension:
 *  they are not savings the household can spend, so they are excluded from net worth and allocation. */
export const isPensionContributions = (a: Pick<Account, 'stateChoice'>) => a.stateChoice === 'pension';
export const countedAccounts = (s: StoreSnapshot) => activeAccounts(s).filter((a) => !isPensionContributions(a));

export function netWorth(s: StoreSnapshot): number {
  return countedAccounts(s).reduce((t, a) => t + (a.balance || 0), 0);
}

/** Total member contributions held in defined-benefit plans (shown separately, not in net worth). */
export function pensionContributionsTotal(s: StoreSnapshot): number {
  return activeAccounts(s).filter(isPensionContributions).reduce((t, a) => t + Math.max(0, a.balance || 0), 0);
}

export const STALE_DAYS = 90;
export function staleAccounts(s: StoreSnapshot, today: string): Account[] {
  return activeAccounts(s).filter((a) => a.balance > 0 && daysBetween(a.balanceAsOf, today) > STALE_DAYS);
}

export interface EsopStatus { vestedPct: number; vested: number; unvested: number; serviceYears: number }
export function esopStatus(a: Account, today: string): EsopStatus | null {
  if (!a.esop) return null;
  const sy = serviceYearsAt(a.esop.vesting.serviceStart, decimalDate(today));
  let v = vestedPct(a.esop.vesting.steps, sy);
  if (a.esop.vestedBalanceOverride && a.balance > 0) v = Math.max(v, Math.min(100, (a.esop.vestedBalanceOverride / a.balance) * 100));
  return { vestedPct: v, vested: (a.balance * v) / 100, unvested: (a.balance * (100 - v)) / 100, serviceYears: sy };
}

// ------------------------------------------------------------------ allocation

export type AllocKey = Exclude<AssetClass, 'targetDate'> | 'unspecified';
export const ALLOC_ORDER: AllocKey[] = ['usLarge', 'usSmall', 'intlDev', 'em', 'usBonds', 'tips', 'cash', 'companyStock', 'unspecified'];

/** Dollar amounts by asset class for the given accounts in `year` (target-date funds expanded via glide path). */
export function allocationByClass(accounts: Account[], spec: GlidePathSpec, year: number): Record<AllocKey, number> {
  const out = Object.fromEntries(ALLOC_ORDER.map((k) => [k, 0])) as Record<AllocKey, number>;
  for (const a of accounts) {
    const bal = a.balance || 0;
    if (bal <= 0) continue;
    const hs = a.holdings.filter((h) => h.pctOfAccount > 0);
    const tot = hs.reduce((s, h) => s + h.pctOfAccount, 0);
    if (tot <= 0) { out.unspecified += bal; continue; }
    for (const h of hs) {
      const v = (bal * h.pctOfAccount) / tot;
      if (h.assetClass === 'targetDate') {
        const w = glideWeights(spec, (h.targetYear ?? year) - year);
        BASE_ASSET_CLASSES.forEach((c, i) => { out[c] += v * w[i]; });
      } else {
        out[h.assetClass] += v;
      }
    }
  }
  return out;
}

export function allocationByTax(accounts: Account[]): Record<TaxTreatment, number> {
  const out: Record<TaxTreatment, number> = { pretax: 0, roth: 0, taxable: 0, hsa: 0 };
  for (const a of accounts) out[a.taxTreatment] += Math.max(0, a.balance || 0);
  return out;
}

export function holdingsTotal(a: Pick<Account, 'holdings'>): number {
  return a.holdings.reduce((s, h) => s + (Number.isFinite(h.pctOfAccount) ? h.pctOfAccount : 0), 0);
}

// ------------------------------------------------------------------ fund vs benchmark

/** Annualized return (%) from yearly % returns. */
export function annualize(returnsPct: number[]): number {
  if (returnsPct.length === 0) return NaN;
  const g = returnsPct.reduce((p, r) => p * (1 + r / 100), 1);
  return (Math.pow(g, 1 / returnsPct.length) - 1) * 100;
}

// ------------------------------------------------------------------ people

export const PEOPLE: PersonId[] = ['me', 'wife'];

export function currentAge(h: Household, pid: PersonId, today: string): number {
  const p = h.people[pid];
  return decimalDate(today) - (p.birthYear + (p.birthMonth - 1) / 12);
}
