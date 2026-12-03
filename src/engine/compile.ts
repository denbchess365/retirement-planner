// PlanInput → precompiled, path-independent tables (timeline, weights, fees, income, healthcare).
// Everything here is computed ONCE per run; simulate.ts only reads these typed arrays.
// See the header of simulate.ts for the modelling decisions.

import type { Account, ContributionPlan, GlidePathSpec, Holding, IrsLimitsRow, TaxTreatment } from '../model/schema';
import type { AccountPlan, PlanInput } from './types';
import { COMPANY, C_BONDS, C_INTL, C_TIPS, C_US_LARGE, C_US_SMALL, NC, baseClassIndex } from './classes';
import { glideWeights } from './glidepath';
import { decimalDate, serviceYearsAt, vestedPct } from './vesting';
import { rmdDivisor, rmdStartAge } from './rmd';
import { claimFactor, fullRetirementAge, spousalMonthly } from './socialSecurity';
import { pensionAnnualInYear } from './pension';
import { healthcareIndex, medicareAnnualToday, preMedicareAnnualToday } from './healthcare';
import { lastTableYear, type LimitGroup } from './contributions';
import { MAX_TAX_RATE_PCT, sanitizePlanInput } from './sanitize';

export const T_PRETAX = 0, T_ROTH = 1, T_TAXABLE = 2, T_HSA = 3;
const TREATMENT_CODE: Record<TaxTreatment, number> = { pretax: T_PRETAX, roth: T_ROTH, taxable: T_TAXABLE, hsa: T_HSA };

/** Balanced "moderate" mix used for rollovers, the synthetic taxable account and accounts without holdings. */
export const BALANCED_EQUITY = 0.6;
export const BALANCED_FEE_PCT = 0.05;

export interface CAccount {
  id: string;
  /** Index of the user account this internal account rolls up to in summaries; −1 = not reported. */
  parent: number;
  treatment: number;
  owner: number;                 // 0 = me, 1 = wife (joint → me)
  balance0: number;
  weights: Float64Array;         // nSteps × NC
  fee: Float64Array;             // nSteps (decimal)
  companyG: number;              // company-stock growth (decimal)
  companyShift: boolean;         // smallCapShifted model
  accessible: Uint8Array;        // nSteps: withdrawals allowed at the start of step t
  penaltyEligible: boolean;      // 10% early-withdrawal penalty applies before 59½
  // contributions
  plan: ContributionPlan | null;
  group: LimitGroup;
  empLen: Float64Array | null;   // nSteps: years of the step during which employee/employer contributions are made
  extraAnnual0: number;          // What-If extra savings (annual, nominal at plan start)
  extraGrowth: number;           // decimal growth/yr; NaN ⇒ grows with path CPI
  extraLen: Float64Array | null; // nSteps: years of the step with extra savings (when there is no plan)
  rothShadow: number;            // internal index receiving Roth deferrals/catch-ups, −1 if none
  routeAllToParent: number;      // ESOP comp sub-account etc.: −1
}

export interface CEsop {
  name: string;
  parent: number;
  comp: number; div: number; rollover: number;
  owner: number;
  separationStep: number;        // end of this step: forfeiture + distribution
  serviceAtSeparation: number;
  serviceStartDec: number;
  steps: { years: number; vestedPct: number }[];
  overrideFrac: number;          // vestedBalanceOverride / balance (0 if none)
  diversify: 'none' | 'statutory55' | 'fullAtRetirement';
  distribution: 'rollToIraAtRetirement' | 'installments5y';
}

export interface CRefund { acct: number; step: number; amount: number; toIra: boolean; rollover: number }

export interface Compiled {
  input: PlanInput;
  nSteps: number;
  y0: number;
  len: Float64Array;             // step length in years (step 0 pro-rated)
  stepStart: Float64Array;
  stepEnd: Float64Array;
  calendarYears: Int16Array;
  ageEnd: [Float64Array, Float64Array];
  ageStart: [Float64Array, Float64Array];
  ageInYear: [Int16Array, Int16Array];
  retireDate: [number, number];
  householdRetireDate: number;
  retirementYearIdx: number;
  /** Household already retired at plan start ⇒ balanceAtRetirement = plan-start balance. */
  retiredAtStart: boolean;
  retiredLen: Float64Array;      // household-retired years in each step (spending applies)
  firstRetiredStep: number;
  // money (annual amounts already multiplied by the active part of the step)
  hcNominal: Float64Array;
  ssMeToday: Float64Array;
  ssWifeToday: Float64Array;
  otherRealToday: Float64Array;
  otherNominal: Float64Array;
  otherTaxRealToday: Float64Array;
  otherTaxNominal: Float64Array;
  pension: Float64Array;
  pensionTax: Float64Array;
  salary: [Float64Array, Float64Array];
  rmdDiv: [Float64Array, Float64Array]; // 0 = no RMD this step
  under595: [Uint8Array, Uint8Array];
  accounts: CAccount[];
  esops: CEsop[];
  refunds: CRefund[];
  taxableTarget: number;
  parents: AccountPlan[];
  // rates
  tOrd: number;
  ssTaxRate: number;
  gainFraction: number;
  ltcg: number;
  penaltyOn: boolean;
  order: number[];               // treatment codes in withdrawal order (all four present)
  goalMonthlyToday: number;
  strategy: 'fixedReal' | 'pctPortfolio' | 'guardrails';
  irsRows: IrsLimitsRow[];
  lastLimitYear: number;
  warnings: string[];
}

const overlap = (s: number, e: number, a: number, b: number): number => Math.max(0, Math.min(e, b) - Math.max(s, a));

function ownerIdx(o: string): number { return o === 'wife' ? 1 : 0; }

function balancedInto(spec: GlidePathSpec, w: Float64Array, off: number, scale: number): void {
  const intl = spec.intlShareOfEquityPct / 100, tips = spec.tipsShareOfBondsPct / 100;
  w[off + C_US_LARGE] += scale * BALANCED_EQUITY * (1 - intl);
  w[off + C_INTL] += scale * BALANCED_EQUITY * intl;
  w[off + C_BONDS] += scale * (1 - BALANCED_EQUITY) * (1 - tips);
  w[off + C_TIPS] += scale * (1 - BALANCED_EQUITY) * tips;
}

/**
 * Fill weights/fees from holdings (filtered). Holdings are normalised to sum to 100%.
 * Returns false (nothing written) if no holding passes the filter.
 * Company stock outside an ESOP is modelled as US small cap.
 */
function holdingsInto(hs: Holding[], filter: (h: Holding) => boolean, years: Int16Array, spec: GlidePathSpec,
  w: Float64Array, fee: Float64Array, companyCol: boolean): boolean {
  const sel = hs.filter((h) => filter(h) && h.pctOfAccount > 0);
  const tot = sel.reduce((s, h) => s + h.pctOfAccount, 0);
  if (tot <= 0) return false;
  for (let t = 0; t < years.length; t++) {
    const off = t * NC;
    let f = 0;
    for (const h of sel) {
      const p = h.pctOfAccount / tot;
      f += p * (h.expenseRatioPct / 100);
      if (h.assetClass === 'targetDate') glideWeights(spec, (h.targetYear ?? years[t]) - years[t], w, p, off);
      else if (h.assetClass === 'companyStock') w[off + (companyCol ? COMPANY : C_US_SMALL)] += p;
      else w[off + baseClassIndex(h.assetClass)] += p;
    }
    fee[t] = f;
  }
  return true;
}

function balancedTables(n: number, spec: GlidePathSpec): { w: Float64Array; fee: Float64Array } {
  const w = new Float64Array(n * NC), fee = new Float64Array(n);
  for (let t = 0; t < n; t++) { balancedInto(spec, w, t * NC, 1); fee[t] = BALANCED_FEE_PCT / 100; }
  return { w, fee };
}

function limitGroup(a: AccountPlan): LimitGroup {
  switch (a.type) {
    case '401k': return 'k402g';
    case '403b_457': return /457/.test(a.name) && !/403/.test(a.name) ? 'k457' : 'k402g';
    case 'state_dc': case 'esop': return 's415';
    case 'trad_ira': case 'roth_ira': return 'ira';
    case 'hsa': return 'hsa';
    default: return 'none';
  }
}

/** A plan account held as member contributions to a defined-benefit pension (not a balance we project). */
export function isPensionMode(a: { stateChoice?: string }): boolean {
  return a.stateChoice === 'pension';
}

const EMPLOYER_PLAN: Record<Account['type'], boolean> = {
  '401k': true, '403b_457': true, state_dc: true, esop: true,
  trad_ira: false, roth_ira: false, taxable: false, hsa: false, cash: false, other: false,
};

export function compile(rawInput: PlanInput): Compiled {
  const sanitized = sanitizePlanInput(rawInput);
  const input = sanitized.input;
  const A = input.assumptions;
  const P = input.household.people;
  const people = [P.me, P.wife] as const;
  const warnings: string[] = [...sanitized.warnings];

  // ---------------- timeline
  const y0 = Number(input.startDate.slice(0, 4));
  const m0 = Number(input.startDate.slice(5, 7)) || 1;
  const startDec = y0 + (m0 - 1) / 12;
  const birthDec = people.map((p) => p.birthYear + (p.birthMonth - 1) / 12);
  const youngest = birthDec[0] >= birthDec[1] ? 0 : 1;
  const horizonYear = people[youngest].birthYear + Math.round(A.horizonAge);
  const nSteps = Math.max(1, horizonYear - y0 + 1);
  const len = new Float64Array(nSteps), stepStart = new Float64Array(nSteps), stepEnd = new Float64Array(nSteps);
  const calendarYears = new Int16Array(nSteps);
  for (let t = 0; t < nSteps; t++) {
    stepStart[t] = t === 0 ? startDec : y0 + t;
    stepEnd[t] = y0 + t + 1;
    len[t] = stepEnd[t] - stepStart[t];
    calendarYears[t] = y0 + t;
  }
  const mk = () => new Float64Array(nSteps);
  const ageEnd: [Float64Array, Float64Array] = [mk(), mk()];
  const ageStart: [Float64Array, Float64Array] = [mk(), mk()];
  const ageInYear: [Int16Array, Int16Array] = [new Int16Array(nSteps), new Int16Array(nSteps)];
  const under595: [Uint8Array, Uint8Array] = [new Uint8Array(nSteps), new Uint8Array(nSteps)];
  const retireDate: [number, number] = [birthDec[0] + people[0].retirementAge, birthDec[1] + people[1].retirementAge];
  for (let p = 0; p < 2; p++) {
    for (let t = 0; t < nSteps; t++) {
      ageEnd[p][t] = stepEnd[t] - birthDec[p];
      ageStart[p][t] = stepStart[t] - birthDec[p];
      ageInYear[p][t] = y0 + t - people[p].birthYear;
      under595[p][t] = ageStart[p][t] < 59.5 - 1e-9 ? 1 : 0;
    }
  }
  const hh = Math.max(retireDate[0], retireDate[1]);
  let retirementYearIdx = 0;
  if (hh >= stepEnd[nSteps - 1]) retirementYearIdx = nSteps - 1;
  else for (let t = 0; t < nSteps; t++) if (stepStart[t] < hh && hh <= stepEnd[t] + 1e-9) { retirementYearIdx = t; break; }
  const retiredLen = mk();
  let firstRetiredStep = -1;
  for (let t = 0; t < nSteps; t++) {
    retiredLen[t] = overlap(stepStart[t], stepEnd[t], hh, Infinity);
    if (retiredLen[t] > 1e-9 && firstRetiredStep < 0) firstRetiredStep = t;
  }

  // ---------------- salaries
  const salary: [Float64Array, Float64Array] = [mk(), mk()];
  for (let p = 0; p < 2; p++) for (let t = 0; t < nSteps; t++) salary[p][t] = people[p].salary * Math.pow(1 + people[p].salaryGrowthPct / 100, t);

  // ---------------- healthcare (nominal: today's $ × (1+hc)^years since plan start, at the start of each step)
  const hcNominal = mk();
  const pre = preMedicareAnnualToday(input.healthcare), post = medicareAnnualToday(input.healthcare);
  for (let t = 0; t < nSteps; t++) {
    const idx = healthcareIndex(input.healthcare, stepStart[t] - startDec);
    let v = 0;
    for (let p = 0; p < 2; p++) {
      const med = birthDec[p] + people[p].medicareAge;
      v += pre * overlap(stepStart[t], stepEnd[t], retireDate[p], med);
      v += post * overlap(stepStart[t], stepEnd[t], Math.max(retireDate[p], med), Infinity);
    }
    hcNominal[t] = v * idx;
  }

  // ---------------- taxes
  const tOrd = Math.min(MAX_TAX_RATE_PCT / 100, Math.max(0, (A.taxes.federalEffectivePct + A.taxes.stateEffectivePct) / 100));
  const ssTaxRate = (A.taxes.ssTaxablePct / 100) * tOrd;

  // ---------------- income streams
  const ssToday: [Float64Array, Float64Array] = [mk(), mk()];
  const otherRealToday = mk(), otherNominal = mk(), otherTaxRealToday = mk(), otherTaxNominal = mk();
  const pension = mk(), pensionTax = mk();
  const ss = [0, 1].map((p) => input.incomeStreams.find((s) => s.kind === 'socialSecurity' && ownerIdx(s.owner) === p));
  const fra = people.map((p) => fullRetirementAge(p.birthYear));
  const claimDate = [0, 1].map((p) => {
    const s = ss[p];
    return s && s.kind === 'socialSecurity' ? birthDec[p] + Math.min(70, Math.max(62, s.claimAge)) : Infinity;
  });
  for (let p = 0; p < 2; p++) {
    const s = ss[p];
    if (!s || s.kind !== 'socialSecurity') continue;
    const pia = s.monthlyAtFraToday;
    const own = pia * claimFactor(s.claimAge, fra[p]) * 12;
    const name = people[p].displayName || (p === 0 ? 'Me' : 'Wife');
    const check = (stated: number, age: number) => {
      if (stated > 0 && pia > 0) {
        const comp = pia * claimFactor(age, fra[p]);
        if (Math.abs(comp - stated) / stated > 0.02) {
          warnings.push(`Social Security (${name}): statement shows $${stated.toFixed(0)}/mo at ${age}, but the SSA formula from the FRA amount gives $${comp.toFixed(0)}/mo (>2% apart). The FRA amount drives the projection — check the statement figures.`);
        }
      }
    };
    check(s.monthlyAt62Today, 62);
    check(s.monthlyAt70Today, 70);
    let spousal = 0, spousalStart = Infinity;
    const q = 1 - p, sq = ss[q];
    if (s.spousalEnabled && sq && sq.kind === 'socialSecurity' && sq.monthlyAtFraToday > 0) {
      spousalStart = Math.max(claimDate[p], claimDate[q]);
      spousal = spousalMonthly(pia, sq.monthlyAtFraToday, spousalStart - birthDec[p], fra[p]) * 12;
    }
    for (let t = 0; t < nSteps; t++) {
      ssToday[p][t] = own * overlap(stepStart[t], stepEnd[t], claimDate[p], Infinity)
        + spousal * overlap(stepStart[t], stepEnd[t], spousalStart, Infinity);
    }
  }
  // Pensions linked to a plan account whose member chose a refund of contributions are forfeited.
  const forfeitedPensions = new Set<string>();
  for (const a of input.accounts) {
    if (a.linkedPensionId && a.stateChoice === 'refundOfContributions') forfeitedPensions.add(a.linkedPensionId);
  }
  for (const s of input.incomeStreams) {
    if (s.kind === 'pension') {
      if (forfeitedPensions.has(s.id)) continue;
      const p = ownerIdx(s.owner);
      const start = birthDec[p] + s.startAge;
      let startStep = -1;
      for (let t = 0; t < nSteps; t++) {
        const f = overlap(stepStart[t], stepEnd[t], start, Infinity);
        if (f <= 0) continue;
        if (startStep < 0) startStep = t;
        const v = pensionAnnualInYear(s, t - startStep) * f;
        pension[t] += v;
        pensionTax[t] += v * (s.taxablePct / 100) * tOrd;
      }
    } else if (s.kind === 'other') {
      const p = ownerIdx(s.owner);
      const a = birthDec[p] + s.startAge, b = s.endAge !== undefined ? birthDec[p] + s.endAge : Infinity;
      for (let t = 0; t < nSteps; t++) {
        const v = s.monthlyToday * 12 * overlap(stepStart[t], stepEnd[t], a, b);
        const tax = v * (s.taxablePct / 100) * tOrd;
        if (s.inflationAdjusted) { otherRealToday[t] += v; otherTaxRealToday[t] += tax; } else { otherNominal[t] += v; otherTaxNominal[t] += tax; }
      }
    }
  }

  // ---------------- RMD divisors
  const rmdDiv: [Float64Array, Float64Array] = [mk(), mk()];
  for (let p = 0; p < 2; p++) {
    const startAge = rmdStartAge(A.rmd, people[p].birthYear);
    for (let t = 0; t < nSteps; t++) if (ageInYear[p][t] >= startAge) rmdDiv[p][t] = rmdDivisor(A.rmd, ageInYear[p][t]);
  }

  // ---------------- accounts
  const spec = A.glidePath;
  const accounts: CAccount[] = [];
  const esops: CEsop[] = [];
  const refunds: CRefund[] = [];
  const parents = input.accounts;
  const always = () => new Uint8Array(nSteps).fill(1);
  const never = () => new Uint8Array(nSteps);
  const afterSeparation = (owner: number) => {
    const u = new Uint8Array(nSteps);
    for (let t = 0; t < nSteps; t++) u[t] = stepStart[t] >= retireDate[owner] - 1e-9 ? 1 : 0;
    return u;
  };
  const blank = (id: string, parent: number, treatment: number, owner: number): CAccount => ({
    id, parent, treatment, owner, balance0: 0, weights: new Float64Array(nSteps * NC), fee: new Float64Array(nSteps),
    companyG: 0, companyShift: false, accessible: always(), penaltyEligible: treatment === T_PRETAX || treatment === T_HSA,
    plan: null, group: 'none', empLen: null, extraAnnual0: 0, extraGrowth: 0, extraLen: null, rothShadow: -1, routeAllToParent: -1,
  });
  const balancedAccount = (id: string, parent: number, treatment: number, owner: number): CAccount => {
    const a = blank(id, parent, treatment, owner);
    const b = balancedTables(nSteps, spec);
    a.weights = b.w; a.fee = b.fee;
    return a;
  };
  const contribLen = (plan: ContributionPlan, owner: number, pctBased: boolean): Float64Array => {
    const stopP = ownerIdx(plan.stopAtRetirementOf);
    const end = pctBased ? Math.min(retireDate[owner], retireDate[stopP]) : retireDate[stopP];
    const out = mk();
    for (let t = 0; t < nSteps; t++) out[t] = overlap(stepStart[t], stepEnd[t], -Infinity, end);
    return out;
  };

  parents.forEach((a, pi) => {
    if (isPensionMode(a)) {
      // Member contributions to a defined-benefit plan: they fund the linked pension, so the balance is
      // neither projected nor counted (no double counting). Contributions are payroll deductions into the plan.
      const pen = a.linkedPensionId ? input.incomeStreams.find((x) => x.kind === 'pension' && x.id === a.linkedPensionId) : undefined;
      if (a.balance > 0 || a.contributions) {
        warnings.push(pen && pen.kind === 'pension'
          ? `"${a.name}": $${Math.round(a.balance).toLocaleString('en-US')} of member contributions funds the pension "${pen.name}" and is not counted as a separate balance.`
          : `"${a.name}" is set to the pension option but no pension stream is linked: its $${Math.round(a.balance).toLocaleString('en-US')} is not counted and no pension is paid. Link a pension or choose another option.`);
      }
      return;
    }
    const owner = ownerIdx(a.owner);
    const treatment = TREATMENT_CODE[a.taxTreatment] ?? T_TAXABLE;
    const isEsop = a.type === 'esop' && !!a.esop;
    const isRefund = a.type === 'state_dc' && a.stateChoice === 'refundOfContributions';
    const employerPlan = EMPLOYER_PLAN[a.type];
    const plan = a.contributions ?? null;
    const pctBased = !!plan && (plan.employee.mode === 'pctSalary' || plan.employerMatch.length > 0 || (plan.employerNonElectivePct ?? 0) > 0);
    const extraGrowth = a.owner === 'joint' ? NaN : people[owner].salaryGrowthPct / 100;
    const extraEnd = a.owner === 'joint' ? hh : retireDate[owner];
    const extraLen = (a.extraMonthly ?? 0) > 0 && !plan ? (() => { const o = mk(); for (let t = 0; t < nSteps; t++) o[t] = overlap(stepStart[t], stepEnd[t], -Infinity, extraEnd); return o; })() : null;

    if (isEsop) {
      const e = a.esop!;
      const comp = blank(`${a.id}#company`, pi, T_PRETAX, owner);
      const div = blank(`${a.id}#diversified`, pi, T_PRETAX, owner);
      comp.accessible = never(); div.accessible = never();
      comp.companyG = e.companyGrowthPct / 100;
      comp.companyShift = e.riskModel === 'smallCapShifted';
      const hs = a.holdings ?? [];
      const coPct = hs.length === 0 ? 100 : hs.filter((h) => h.assetClass === 'companyStock').reduce((s, h) => s + h.pctOfAccount, 0);
      const totPct = hs.length === 0 ? 100 : hs.reduce((s, h) => s + h.pctOfAccount, 0);
      const coShare = totPct > 0 ? coPct / totPct : 1;
      for (let t = 0; t < nSteps; t++) comp.weights[t * NC + COMPANY] = 1;
      if (!holdingsInto(hs, (h) => h.assetClass !== 'companyStock', calendarYears, spec, div.weights, div.fee, false)) {
        const b = balancedTables(nSteps, spec); div.weights = b.w; div.fee = b.fee;
      }
      comp.balance0 = a.balance * coShare;
      div.balance0 = a.balance * (1 - coShare);
      comp.plan = plan; comp.group = 's415';
      comp.empLen = plan ? contribLen(plan, owner, pctBased) : null;
      comp.extraAnnual0 = (a.extraMonthly ?? 0) * 12; comp.extraGrowth = extraGrowth; comp.extraLen = extraLen;
      const ci = accounts.push(comp) - 1;
      const di = accounts.push(div) - 1;
      const ri = accounts.push(balancedAccount(`${a.id}#rollover`, pi, T_PRETAX, owner)) - 1;
      let sep = nSteps - 1;
      for (let t = 0; t < nSteps; t++) if (retireDate[owner] <= stepEnd[t] + 1e-9) { sep = t; break; }
      const sepDate = retireDate[owner];
      const service = serviceYearsAt(e.vesting.serviceStart, sepDate);
      esops.push({
        name: a.name, parent: pi, comp: ci, div: di, rollover: ri, owner,
        separationStep: retireDate[owner] <= stepEnd[nSteps - 1] + 1e-9 ? sep : -1,
        serviceAtSeparation: service,
        serviceStartDec: decimalDate(e.vesting.serviceStart),
        steps: e.vesting.steps,
        overrideFrac: e.vestedBalanceOverride !== undefined && a.balance > 0 ? Math.min(1, Math.max(0, e.vestedBalanceOverride / a.balance)) : 0,
        diversify: e.diversify, distribution: e.distribution,
      });
      return;
    }

    const acc = blank(a.id, pi, treatment, owner);
    acc.balance0 = a.balance;
    acc.penaltyEligible = (treatment === T_PRETAX || treatment === T_HSA) && a.type !== 'taxable' && a.type !== 'cash';
    if (isRefund) {
      acc.accessible = never(); // DB-style refund account: no market return until refunded
    } else {
      if (!holdingsInto(a.holdings ?? [], () => true, calendarYears, spec, acc.weights, acc.fee, false)) {
        const b = balancedTables(nSteps, spec); acc.weights = b.w; acc.fee = b.fee;
      }
      acc.accessible = employerPlan ? afterSeparation(owner) : always();
    }
    acc.plan = plan;
    acc.group = limitGroup(a);
    acc.empLen = plan ? contribLen(plan, owner, pctBased) : null;
    acc.extraAnnual0 = (a.extraMonthly ?? 0) * 12; acc.extraGrowth = extraGrowth; acc.extraLen = extraLen;
    const ai = accounts.push(acc) - 1;
    if (plan && treatment === T_PRETAX && (acc.group === 'k402g' || acc.group === 'k457') && (plan.employeeIsRoth || plan.catchUpEnabled)) {
      const sh = blank(`${a.id}#roth`, pi, T_ROTH, owner);
      sh.weights = acc.weights; sh.fee = acc.fee; sh.accessible = acc.accessible; sh.penaltyEligible = false;
      acc.rothShadow = accounts.push(sh) - 1;
    }
    if (isRefund) {
      const refundAge = a.refundAtAge ?? people[owner].retirementAge;
      let step = nSteps - 1;
      for (let t = 0; t < nSteps; t++) if (ageEnd[owner][t] >= refundAge - 1e-9) { step = t; break; }
      const toIra = (a.refundDestination ?? 'trad_ira') === 'trad_ira';
      const ri = toIra ? accounts.push(balancedAccount(`${a.id}#rollover`, pi, T_PRETAX, owner)) - 1 : -1;
      refunds.push({ acct: ai, step, amount: a.refundAmount ?? 0, toIra, rollover: ri });
    }
  });

  // Taxable target for surpluses, RMD excess, ESOP installments, refunds: prefer joint, then me, then any.
  const taxCands = accounts.map((a, i) => ({ a, i })).filter(({ a }) => a.treatment === T_TAXABLE && a.parent >= 0 && parents[a.parent].type !== 'esop' && a.accessible[0] === 1 && !a.id.includes('#'));
  const pick = taxCands.find(({ a }) => parents[a.parent].owner === 'joint') ?? taxCands.find(({ a }) => a.owner === 0) ?? taxCands[0];
  const taxableTarget = pick ? pick.i : accounts.push(balancedAccount('__surplus', -1, T_TAXABLE, 0)) - 1;

  // Withdrawal order: user order, then any missing treatments (HSA last for non-medical spending).
  const order: number[] = [];
  for (const t of A.withdrawal.order) { const c = TREATMENT_CODE[t]; if (c !== undefined && !order.includes(c)) order.push(c); }
  for (const c of [T_TAXABLE, T_PRETAX, T_ROTH, T_HSA]) if (!order.includes(c)) order.push(c);

  return {
    input, nSteps, y0, len, stepStart, stepEnd, calendarYears, ageEnd, ageStart, ageInYear, retireDate,
    householdRetireDate: hh, retirementYearIdx, retiredAtStart: hh <= stepStart[0] + 1e-9, retiredLen, firstRetiredStep,
    hcNominal, ssMeToday: ssToday[0], ssWifeToday: ssToday[1], otherRealToday, otherNominal, otherTaxRealToday, otherTaxNominal,
    pension, pensionTax, salary, rmdDiv, under595,
    accounts, esops, refunds, taxableTarget, parents,
    tOrd, ssTaxRate, gainFraction: A.taxes.taxableGainFraction, ltcg: A.taxes.ltcgPct / 100, penaltyOn: A.taxes.earlyWithdrawalPenalty,
    order, goalMonthlyToday: A.spendingGoalMonthlyToday, strategy: A.withdrawal.strategy,
    irsRows: A.irsLimits, lastLimitYear: lastTableYear(A.irsLimits),
    warnings,
  };
}

export { vestedPct };
