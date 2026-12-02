/*
 * Single-path annual simulation (PLAN §5.2). Deterministic, historical and Monte Carlo all call this.
 *
 * MODELLING DECISIONS (where PLAN.md is silent or ambiguous):
 *
 * Time
 *  - Step 0 = the rest of the plan-start year, from the start month (the day is ignored): length
 *    f0 = (13 − month)/12 years. Returns, CPI and contributions in step 0 are pro-rated: growth (1+r)^f0,
 *    contributions × working time, mid-period contribution growth (1+r)^(f0/2). RMDs in step 0 × f0.
 *    Steps 1.. are whole calendar years. Horizon = Dec 31 of the year the younger spouse turns horizonAge.
 *  - Ages: a person is age x at (birthYear + (birthMonth−1)/12 + x). Retirement/Medicare/claim/pension
 *    start dates are pro-rated within a step by months. IRS age rules (catch-up 50+, super catch-up 60–63,
 *    HSA 55+, RMD age) use age attained by Dec 31 (calendar year − birth year), as the IRS does.
 *  - Spending (the goal) starts when the LATER spouse retires (household earned income stops).
 *    Healthcare is per person from that person's retirement. Pre-retirement living costs are assumed
 *    to be paid from salary. balanceAtRetirement = end of the last step with any working time of the
 *    later retiree (for a whole-age, January birthday retirement = Dec 31 before retiring).
 *  - Medicare costs (Part B/D/supplement/OOP) apply from max(retirement, Medicare age): someone still
 *    working past 65 is assumed to keep employer coverage.
 *
 * Indexes
 *  - CPI index is cumulative, 1.0 at plan start. Flows that happen at the START of a step (spending,
 *    healthcare, income) are priced with CPI at the start of the step; balances are reported at the
 *    END of the step. Real flows = nominal / CPI_start; real balances = nominal / CPI_end.
 *  - Healthcare index = (1 + hcInflation)^(years since plan start), a NOMINAL index, the same in every
 *    method (not tied to the path's CPI).
 *  - IRS limits: table row for the year; before the table = first row; after = last row × path CPI ratio
 *    (CPI(year)/CPI(last table year)), rounded down to $500. If the table ends before the plan starts,
 *    the ratio is measured from plan start.
 *
 * Order within a step (start of year → end of year)
 *  1. income (SS today's $ × CPI; pension nominal with its COLA; other income) and its effective tax.
 *  2. need = spending + healthcare − net income.
 *  3. RMDs from accessible pre-tax accounts: prior year-end balance / divisor. Net RMD reduces need;
 *     any excess (and any income surplus) is deposited into the taxable account at the start of the year.
 *  4. HSA pays healthcare first (tax-free), then buckets in withdrawal.order (missing treatments appended:
 *     taxable, pretax, roth, hsa). Within a bucket, accounts are drawn in proportion to balance (keeps the
 *     mix). Gross-ups: pretax 1/(1−t_ord[−10% penalty]); taxable 1/(1−gainFraction×ltcg); roth 1; HSA for
 *     non-medical spending taxed like pretax (the 20% pre-65 HSA penalty is not modelled).
 *     Remaining need = shortfall.
 *  5. Contributions (credited mid-year), 6. growth r = Σ w·r_c − ER, rebalanced annually (fixed weights).
 *  7. End-of-year events: ESOP diversification / separation / distribution; state refund.
 *
 * Accessibility
 *  - Employer plans (401k, 403b/457, state DC, ESOP) can only be withdrawn from once the owner has
 *    separated (retired) — in-service withdrawals are not modelled; RMDs likewise only apply once
 *    accessible (still-working exception). IRAs, HSA, taxable, cash, other: always.
 *  - 10% early-withdrawal penalty (if enabled) on pre-tax/HSA withdrawals whose owner is < 59½ at the
 *    start of the year; a warning is raised either way. Rule of 55 / 457(b) exceptions not modelled.
 *
 * Contributions
 *  - 401(k) and 403(b) share one 402(g) limit per person; an account of type 403b_457 whose NAME contains
 *    "457" (and not "403") is treated as a governmental 457(b) with its own separate limit (the schema
 *    has no sharesLimitWith flag yet). State DC and ESOP: 415(c) only. IRA: one IRA limit per person.
 *    HSA: family limit + 55 catch-up per account. 415(c) is applied per account.
 *  - Limits are applied to annual-rate amounts, then the result is pro-rated by working time.
 *  - The 401(a)(17) compensation cap limits BOTH the % deferral base and the match base (plan
 *    compensation is capped for all purposes): $400k × 6% ⇒ deferral 6% × $360k = $21,600 (2026).
 *  - Match is computed on the actual (post-limit) deferral % of comp capped at 401(a)(17).
 *  - Roth deferrals (employeeIsRoth) and mandatory-Roth catch-ups (2026+, prior-year salary above the
 *    threshold) go to an internal Roth sub-account of the same plan (same holdings); summaries merge it.
 *  - What-If extraMonthly: added to the employee amount (subject to limits) for accounts with a plan;
 *    otherwise deposited until the owner (joint: household) retires, growing with the owner's salary
 *    growth (joint: CPI).
 *
 * ESOP
 *  - AccountSummary.balanceAtRetirement for an ESOP is AFTER forfeiture of unvested money;
 *    forfeitedAtRetirement reports the forfeited part (pre-forfeiture = the sum of the two).
 *  - Held as two internal sub-accounts: company stock (return = companyGrowthPct, or for 'smallCapShifted'
 *    small-cap year return − small-cap mean + companyGrowthPct; deterministic method ⇒ companyGrowthPct)
 *    and a diversified part (the account's non-company holdings, else the balanced mix).
 *  - Vested % = the schedule step reached by service years (vestedBalanceOverride sets a floor fraction).
 *    At separation (= owner's retirement, end of that step) the unvested part is forfeited.
 *  - statutory55: in the first year with age-in-year ≥ 55 and ≥ 10 years of service, 25% of the
 *    company stock is diversified; at ≥ 60 a further 1/3 of what remains (≈ 50% cumulative).
 *    fullAtRetirement: all company stock diversified at separation.
 *  - rollToIraAtRetirement: vested balance moves to an internal pre-tax "rollover IRA" with the balanced
 *    mix (60% equity split by the glide-path intl share / 40% bonds split by the TIPS share; 0.05% ER).
 *    installments5y: at the end of the separation year and each of the next 4 years, 1/(remaining) of the
 *    ESOP is paid out, taxed at t_ord, and the net deposited in the taxable account (equal fractions, so
 *    the dollar amounts differ with growth). Company stock outside an ESOP is modelled as US small cap.
 *
 * State refund of contributions
 *  - The account earns nothing and can't be withdrawn; at the end of the year the owner reaches
 *    refundAtAge (default: retirement age), refundAmount (or the balance if 0) moves to an internal
 *    rollover IRA (untaxed) or, net of t_ord, to the taxable account.
 *
 * Internal accounts
 *  - The synthetic taxable account (created when there is no taxable account) and rollover IRAs hold the
 *    balanced mix with a 0.05% expense ratio, so reinvested money earns preset − 0.05%.
 *  - Holdings are normalised to sum to 100% (warning if they don't). Accounts without holdings use the
 *    balanced mix.
 *
 * Input sanitising (sanitize.ts, run inside compile())
 *  - NaN / negative money (balances, contributions, income, healthcare, spending goal) ⇒ 0; invalid
 *    ages and assumptions ⇒ defaults (e.g. horizon 95); tax rates clamped to [0, 95%] combined. Each
 *    replacement adds a warning. Negative total wealth at any step also fails the path (defensive).
 *  - balanceAtRetirement: if the household is already retired at plan start, it is the plan-start
 *    balance (not the year-end value).
 *
 * Success / depletion
 *  - Success = no shortfall > $1 in any year and, for pctPortfolio/guardrails, annual real spending never
 *    below failureFloorPctOfGoal of the goal. Depletion = first retired step whose end balance ≤ $1, or
 *    the first shortfall step if earlier; reported as Me's age at the end of that step.
 *  - Guardrails: WR0 is set in the first retired step from the annualised spending; the loss-year test
 *    uses the whole portfolio's previous-year return; cuts disabled while (horizonIdx − t) < disableLastYears.
 */

import type { Compiled } from './compile';
import { T_HSA, T_PRETAX, T_TAXABLE } from './compile';
import { COMPANY, NB, NC } from './classes';
import { annualContribution, baseLimit, blankLimits, catchUpLimit, catchUpMustBeRoth, irsLimitsAt, type AnnualContrib, type AnnualContribArgs, type LimitState } from './contributions';
import { guardrailNext } from './withdrawals';
import { vestedPct } from './vesting';
import type { PathBuffers } from './returns';

export const F_EARLY = 1, F_PENALTY = 2, F_CAPPED = 4, F_SHORTFALL = 8;

export interface PathOut {
  total: Float64Array;       // nominal end-of-step total balance
  cpiEnd: Float64Array;      // cumulative CPI at end of step
  success: boolean;
  depletionStep: number;     // −1 = never
  flags: number;
  firstEarlyYear: number;
  parentAtRet: Float64Array; // per user account, nominal, end of retirementYearIdx
  vestedAtSep: Float64Array; // per user account (ESOP), nominal vested balance at separation
  forfeitedAtSep: Float64Array; // per user account (ESOP), nominal unvested balance forfeited at separation
  retTotal: number;          // nominal total at the retirement point (plan start if already retired)
  retCpi: number;            // CPI at that point
}

export interface Recorder {
  cpiStart: Float64Array;
  portfolioWithdrawals: Float64Array; pensions: Float64Array; ssMe: Float64Array; ssWife: Float64Array;
  otherIncome: Float64Array; spending: Float64Array; healthcare: Float64Array; taxes: Float64Array; shortfall: Float64Array;
  balances: Float64Array;   // nAccounts(internal) × nSteps
}

export interface SimOptions { goalMonthlyToday: number; strategy: 'fixedReal' | 'pctPortfolio' | 'guardrails'; successOnly?: boolean }

export function makePathOut(c: Compiled): PathOut {
  return {
    total: new Float64Array(c.nSteps), cpiEnd: new Float64Array(c.nSteps), success: true, depletionStep: -1, flags: 0, firstEarlyYear: 0,
    parentAtRet: new Float64Array(c.parents.length), vestedAtSep: new Float64Array(c.parents.length),
    forfeitedAtSep: new Float64Array(c.parents.length), retTotal: 0, retCpi: 1,
  };
}

export function makeRecorder(c: Compiled): Recorder {
  const n = c.nSteps, f = () => new Float64Array(n);
  return {
    cpiStart: f(), portfolioWithdrawals: f(), pensions: f(), ssMe: f(), ssWife: f(), otherIncome: f(), spending: f(),
    healthcare: f(), taxes: f(), shortfall: f(), balances: new Float64Array(c.accounts.length * n),
  };
}

export type Simulator = (path: PathBuffers, opts: SimOptions, out: PathOut, rec?: Recorder | null) => void;

export function createSimulator(c: Compiled): Simulator {
  const nA = c.accounts.length, n = c.nSteps;
  const B = new Float64Array(nA), W = new Float64Array(nA), C = new Float64Array(nA), NF = new Float64Array(nA);
  const accs = c.accounts;
  const A = c.input.assumptions;
  const gr = A.withdrawal.guardrails;
  const floorFrac = A.withdrawal.failureFloorPctOfGoal / 100;
  const pctPort = A.withdrawal.pctOfPortfolio / 100;
  const limScratch = blankLimits();
  let lim = limScratch;
  const hasPlans = accs.some((a) => a.plan !== null);
  const contribOut: AnnualContrib = { employee: 0, employeeCatchUp: 0, employer: 0, capped: false };
  const args: AnnualContribArgs = { plan: undefined as never, salary: 0, yearIndex: 0, ageInYear: 0, limits: limScratch, group: 'none', state: undefined, extraAnnual: 0, out: contribOut };
  // shared limit states: [person][0: k402g, 1: k457, 2: ira]
  const shared: LimitState[][] = [[{ base: 0, catchUp: 0 }, { base: 0, catchUp: 0 }, { base: 0, catchUp: 0 }], [{ base: 0, catchUp: 0 }, { base: 0, catchUp: 0 }, { base: 0, catchUp: 0 }]];
  const own: LimitState = { base: 0, catchUp: 0 };
  const esopStage = new Int8Array(c.esops.length);
  const esopRemaining = new Int8Array(c.esops.length);
  const esopSeparated = new Uint8Array(c.esops.length);
  const tOrd = c.tOrd;
  const tt = c.taxableTarget;
  const lastLimitYear = c.lastLimitYear;
  const retStartFactor = new Float64Array(nA).fill(1);
  for (const es of c.esops) {
    if (es.separationStep !== 0) continue;
    const v = Math.max(vestedPct(es.steps, es.serviceAtSeparation) / 100, es.overrideFrac);
    retStartFactor[es.comp] = v; retStartFactor[es.div] = v;
  }

  return (path, opts, out, rec) => {
    for (let i = 0; i < nA; i++) B[i] = accs[i].balance0;
    esopStage.fill(0); esopRemaining.fill(0); esopSeparated.fill(0);
    out.success = true; out.depletionStep = -1; out.flags = 0; out.firstEarlyYear = 0;
    out.parentAtRet.fill(0); out.vestedAtSep.fill(0); out.forfeitedAtSep.fill(0);
    out.retTotal = 0; out.retCpi = 1;
    if (c.retiredAtStart) {
      // Already retired at plan start: the retirement balance is the starting balance, net of ESOP money
      // that will be forfeited at separation (consistent with the year-end definition).
      for (let i = 0; i < nA; i++) if (accs[i].parent >= 0) out.parentAtRet[accs[i].parent] += B[i] * retStartFactor[i];
      for (let i = 0; i < nA; i++) out.retTotal += B[i] * retStartFactor[i];
    }
    let cpi = 1, prevCpi = 1, cpiAtLast = c.y0 > lastLimitYear ? 1 : NaN;
    const goal12 = opts.goalMonthlyToday * 12;
    let lastAnnual = 0, wr0 = 0, prevReturn = 0;
    const strategy = opts.strategy;

    for (let t = 0; t < n; t++) {
      const len = c.len[t];
      const year = c.calendarYears[t];
      let taxes = 0;
      if (year === lastLimitYear) cpiAtLast = cpi;
      if (hasPlans) { lim = irsLimitsAt(c.irsRows, year, year > lastLimitYear ? cpi / (cpiAtLast > 0 ? cpiAtLast : 1) : 1, limScratch); args.limits = lim; }

      // ---- 1. income
      const ssMe = c.ssMeToday[t] * cpi, ssWife = c.ssWifeToday[t] * cpi;
      const other = c.otherRealToday[t] * cpi + c.otherNominal[t];
      const pen = c.pension[t];
      const incomeTax = (ssMe + ssWife) * c.ssTaxRate + c.otherTaxRealToday[t] * cpi + c.otherTaxNominal[t] + c.pensionTax[t];
      taxes += incomeTax;
      const netIncome = ssMe + ssWife + other + pen - incomeTax;
      const hc = c.hcNominal[t];

      // ---- 2. spending
      let portfolio = 0;
      for (let i = 0; i < nA; i++) { portfolio += B[i]; W[i] = 0; C[i] = 0; }
      let spend = 0;
      const rl = c.retiredLen[t];
      if (rl > 1e-9) {
        let annual: number;
        if (strategy === 'fixedReal') annual = goal12 * cpi;
        else if (strategy === 'pctPortfolio') annual = pctPort * Math.max(0, portfolio);
        else if (t === c.firstRetiredStep || wr0 === 0) {
          annual = goal12 * cpi;
          wr0 = portfolio > 0 ? annual / portfolio : 0;
        } else {
          annual = guardrailNext({
            lastSpending: lastAnnual, inflationFactor: cpi / prevCpi, prevYearReturn: prevReturn, portfolio,
            wr0, goalNominal: goal12 * cpi, settings: gr, cutsAllowed: n - 1 - t >= gr.disableLastYears,
          });
        }
        lastAnnual = annual;
        spend = annual * rl;
        if (strategy !== 'fixedReal' && goal12 > 0 && annual / cpi < floorFrac * goal12 - 1e-6) out.success = false;
      }
      let need = spend + hc - netIncome;

      // ---- 3. RMDs
      let rmdGross = 0;
      for (let i = 0; i < nA; i++) {
        const a = accs[i];
        if (a.treatment !== T_PRETAX || !a.accessible[t] || B[i] <= 0) continue;
        const div = c.rmdDiv[a.owner][t];
        if (div <= 0) continue;
        const r = Math.min(B[i], (B[i] / div) * Math.min(1, len));
        W[i] += r; rmdGross += r;
      }
      taxes += rmdGross * tOrd;
      const needBeforeRmd = need;
      need -= rmdGross * (1 - tOrd);
      let grossW = rmdGross > 0 && needBeforeRmd > 0 ? rmdGross * Math.min(1, needBeforeRmd / (rmdGross * (1 - tOrd) || 1)) : 0;

      // ---- 4. withdrawals
      const age0 = c.under595[0][t], age1 = c.under595[1][t];
      if (need > 0 && hc > 0) {
        // HSA pays healthcare first, tax-free
        let avail = 0;
        for (let i = 0; i < nA; i++) if (accs[i].treatment === T_HSA && accs[i].accessible[t]) avail += B[i] - W[i];
        if (avail > 0) {
          const take = Math.min(avail, hc, need);
          const phi = take / avail;
          for (let i = 0; i < nA; i++) if (accs[i].treatment === T_HSA && accs[i].accessible[t]) W[i] += (B[i] - W[i]) * phi;
          need -= take; grossW += take;
        }
      }
      for (let k = 0; k < c.order.length && need > 1e-9; k++) {
        const tr = c.order[k];
        let availNet = 0, early = false;
        for (let i = 0; i < nA; i++) {
          const a = accs[i];
          NF[i] = 0;
          if (a.treatment !== tr || !a.accessible[t]) continue;
          const bal = B[i] - W[i];
          if (bal <= 0) continue;
          let nf: number;
          if (tr === T_TAXABLE) nf = 1 - c.gainFraction * c.ltcg;
          else if (tr === T_PRETAX || tr === T_HSA) {
            const isEarly = a.penaltyEligible && (a.owner === 0 ? age0 : age1) === 1;
            if (isEarly) early = true;
            nf = 1 - tOrd - (isEarly && c.penaltyOn ? 0.1 : 0);
            if (nf < 0.01) nf = 0.01;
          } else nf = 1;
          NF[i] = nf;
          availNet += bal * nf;
        }
        if (availNet <= 0) continue;
        const phi = need >= availNet ? 1 : need / availNet;
        let g = 0;
        for (let i = 0; i < nA; i++) {
          if (NF[i] === 0) continue;
          const w = (B[i] - W[i]) * phi;
          W[i] += w; g += w;
          taxes += w * (1 - NF[i]);
        }
        grossW += g;
        need -= phi * availNet;
        if (early && g > 0) {
          out.flags |= F_EARLY | (c.penaltyOn ? F_PENALTY : 0);
          if (!out.firstEarlyYear) out.firstEarlyYear = year;
        }
      }
      let shortfall = 0;
      if (need > 1e-6) {
        shortfall = need;
        if (shortfall > 1) { out.success = false; out.flags |= F_SHORTFALL; if (out.depletionStep < 0) out.depletionStep = t; }
      } else if (need < 0) {
        B[tt] += -need; // surplus (income or RMD excess) saved in taxable at the start of the year
      }
      if (opts.successOnly && !out.success) return;

      // ---- 5. contributions
      for (let p = 0; hasPlans && p < 2; p++) {
        const age = c.ageInYear[p][t];
        const s = shared[p];
        s[0].base = baseLimit(lim, 'k402g'); s[0].catchUp = catchUpLimit(lim, 'k402g', age);
        s[1].base = baseLimit(lim, 'k457'); s[1].catchUp = catchUpLimit(lim, 'k457', age);
        s[2].base = baseLimit(lim, 'ira'); s[2].catchUp = catchUpLimit(lim, 'ira', age);
      }
      for (let i = 0; i < nA; i++) {
        const a = accs[i];
        if (a.extraLen !== null) {
          const l = a.extraLen[t];
          if (l > 0) C[i] += a.extraAnnual0 * (a.extraGrowth !== a.extraGrowth ? cpi : Math.pow(1 + a.extraGrowth, t)) * l;
        }
        if (a.plan === null || a.empLen === null) continue;
        const wl = a.empLen[t];
        if (wl <= 0) continue;
        const p = a.owner;
        const sal = c.salary[p][t];
        args.plan = a.plan; args.salary = sal; args.yearIndex = t; args.ageInYear = c.ageInYear[p][t]; args.group = a.group;
        args.extraAnnual = a.extraAnnual0 > 0 ? a.extraAnnual0 * (a.extraGrowth !== a.extraGrowth ? cpi : Math.pow(1 + a.extraGrowth, t)) : 0;
        if (a.group === 'k402g') args.state = shared[p][0];
        else if (a.group === 'k457') args.state = shared[p][1];
        else if (a.group === 'ira') args.state = shared[p][2];
        else { own.base = baseLimit(lim, a.group); own.catchUp = catchUpLimit(lim, a.group, args.ageInYear); args.state = own; }
        annualContribution(args);
        if (contribOut.capped) out.flags |= F_CAPPED;
        let toAcct = contribOut.employer, toShadow = 0;
        if (a.rothShadow >= 0) {
          if (a.plan.employeeIsRoth) toShadow += contribOut.employee + contribOut.employeeCatchUp;
          else {
            toAcct += contribOut.employee;
            const prior = t === 0 ? sal / (1 + c.input.household.people[p === 0 ? 'me' : 'wife'].salaryGrowthPct / 100) : c.salary[p][t - 1];
            if (catchUpMustBeRoth(year, prior, lim)) toShadow += contribOut.employeeCatchUp; else toAcct += contribOut.employeeCatchUp;
          }
        } else toAcct += contribOut.employee + contribOut.employeeCatchUp;
        C[i] += toAcct * wl;
        if (toShadow > 0) C[a.rothShadow] += toShadow * wl;
      }

      // ---- 6. growth (fixed target weights ⇒ annual rebalance)
      let gain = 0, baseSum = 0;
      const R = path.cls, ro = t * NB, sc = path.scShift[t];
      for (let i = 0; i < nA; i++) {
        const a = accs[i];
        const w = a.weights, wo = t * NC;
        let r = 0;
        for (let k = 0; k < NB; k++) r += w[wo + k] * R[ro + k];
        const wc = w[wo + COMPANY];
        if (wc !== 0) r += wc * (a.companyG + (a.companyShift ? sc : 0));
        r -= a.fee[t];
        let g1 = 1 + r;
        if (g1 < 0) g1 = 0;
        const base = B[i] - W[i];
        let g: number, gh: number;
        if (len === 1) { g = g1; gh = Math.sqrt(g1); } else { g = Math.pow(g1, len); gh = Math.pow(g1, len / 2); }
        gain += base * (g - 1); baseSum += base;
        B[i] = base * g + C[i] * gh;
      }
      prevReturn = baseSum > 0 ? gain / baseSum : 0;

      // ---- 7. end-of-year events
      for (let e = 0; e < c.esops.length; e++) {
        const es = c.esops[e];
        if (esopSeparated[e]) {
          if (esopRemaining[e] > 0) {
            const tot = B[es.comp] + B[es.div];
            const amt = tot / esopRemaining[e];
            if (tot > 0) { const f = amt / tot; B[es.comp] -= B[es.comp] * f; B[es.div] -= B[es.div] * f; }
            B[tt] += amt * (1 - tOrd); taxes += amt * tOrd;
            esopRemaining[e]--;
          }
          continue;
        }
        const age = c.ageInYear[es.owner][t];
        const service = c.stepEnd[t] - es.serviceStartDec;
        if (es.diversify === 'statutory55' && service >= 10) {
          if (esopStage[e] === 0 && age >= 55) { const m = B[es.comp] * 0.25; B[es.comp] -= m; B[es.div] += m; esopStage[e] = 1; }
          if (esopStage[e] === 1 && age >= 60) { const m = B[es.comp] / 3; B[es.comp] -= m; B[es.div] += m; esopStage[e] = 2; }
        }
        if (t === es.separationStep) {
          esopSeparated[e] = 1;
          const v = Math.max(vestedPct(es.steps, es.serviceAtSeparation) / 100, es.overrideFrac);
          out.forfeitedAtSep[es.parent] = (B[es.comp] + B[es.div]) * (1 - v);
          B[es.comp] *= v; B[es.div] *= v;
          out.vestedAtSep[es.parent] = B[es.comp] + B[es.div];
          if (es.diversify === 'fullAtRetirement') { B[es.div] += B[es.comp]; B[es.comp] = 0; }
          if (es.distribution === 'rollToIraAtRetirement') {
            B[es.rollover] += B[es.comp] + B[es.div]; B[es.comp] = 0; B[es.div] = 0;
          } else {
            esopRemaining[e] = 5;
            const tot = B[es.comp] + B[es.div];
            const amt = tot / 5;
            if (tot > 0) { B[es.comp] *= 0.8; B[es.div] *= 0.8; }
            B[tt] += amt * (1 - tOrd); taxes += amt * tOrd;
            esopRemaining[e] = 4;
          }
        }
      }
      for (let r = 0; r < c.refunds.length; r++) {
        const rf = c.refunds[r];
        if (t !== rf.step) continue;
        const amt = rf.amount > 0 ? rf.amount : B[rf.acct];
        B[rf.acct] = 0;
        if (rf.toIra) B[rf.rollover] += amt; else { B[tt] += amt * (1 - tOrd); taxes += amt * tOrd; }
      }

      // ---- record
      let total = 0;
      for (let i = 0; i < nA; i++) total += B[i];
      prevCpi = cpi;
      const cpiStart = cpi;
      cpi *= len === 1 ? 1 + path.infl[t] : Math.pow(1 + path.infl[t], len);
      out.total[t] = total;
      out.cpiEnd[t] = cpi;
      if (out.depletionStep < 0 && rl > 1e-9 && total <= 1) out.depletionStep = t;
      if (total < -1) out.success = false; // defensive: negative total wealth can never be a success
      if (t === c.retirementYearIdx && !c.retiredAtStart) {
        for (let i = 0; i < nA; i++) if (accs[i].parent >= 0) out.parentAtRet[accs[i].parent] += B[i];
        out.retTotal = total; out.retCpi = cpi;
      }
      if (rec) {
        rec.cpiStart[t] = cpiStart;
        rec.portfolioWithdrawals[t] = grossW; rec.pensions[t] = pen; rec.ssMe[t] = ssMe; rec.ssWife[t] = ssWife;
        rec.otherIncome[t] = other; rec.spending[t] = spend; rec.healthcare[t] = hc; rec.taxes[t] = taxes; rec.shortfall[t] = shortfall;
        for (let i = 0; i < nA; i++) rec.balances[i * n + t] = B[i];
      }
    }
  };
}
