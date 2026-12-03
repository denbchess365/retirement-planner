// Public engine API (PLAN §5.3, §5.9, §9 row B).
import type { ReturnMethod } from '../model/schema';
import {
  AbortedError, type AccountSummary, type HistoricalWindow, type IncomeBreakdown, type MarketData, type MonteCarloOptions,
  type PlanInput, type RunResult,
} from './types';
import { compile, isPensionMode, type Compiled } from './compile';
import { createSimulator, F_CAPPED, F_EARLY, makePathOut, makeRecorder, type PathOut, type Recorder, type SimOptions, type Simulator } from './simulate';
import { buildMarketTable, drawYearIndices, fillDeterministic, fillFromYears, historicalYearIndex, makePathBuffers, type PathBuffers } from './returns';
import { fanBands, percentileOrNever, percentiles } from './summarize';
import { vestedPct } from './vesting';

/** Minimum number of years drawn per Monte Carlo sim, so scenarios with different horizons share sequences. */
export const MC_DRAW_YEARS = 120;

interface Ctx { c: Compiled; sim: Simulator; path: PathBuffers; out: PathOut; opts: SimOptions }

function context(input: PlanInput, goalOverride?: number, strategyOverride?: SimOptions['strategy']): Ctx {
  const c = compile(input);
  return {
    c, sim: createSimulator(c), path: makePathBuffers(c.nSteps), out: makePathOut(c),
    opts: { goalMonthlyToday: goalOverride ?? c.goalMonthlyToday, strategy: strategyOverride ?? c.strategy },
  };
}

function presetTable(input: PlanInput) {
  const a = input.assumptions;
  return a.presets[a.preset] ?? a.presets.moderate;
}

// ------------------------------------------------------------------ path collection

interface Collected {
  sims: number;
  nominal: Float64Array; real: Float64Array;   // sim-major end-of-step totals
  success: Uint8Array; depletion: Float64Array; // depletion age (Infinity = never)
  depletionStep: Int16Array;
  flags: Int32Array; firstEarly: Int16Array;
  retNom: Float64Array; retReal: Float64Array;
  parentAtRet: Float64Array; vestedAtSep: Float64Array; forfeitedAtSep: Float64Array;
}

function allocCollected(c: Compiled, sims: number): Collected {
  const n = c.nSteps, np = c.parents.length;
  return {
    sims, nominal: new Float64Array(sims * n), real: new Float64Array(sims * n), success: new Uint8Array(sims),
    depletion: new Float64Array(sims), depletionStep: new Int16Array(sims), flags: new Int32Array(sims), firstEarly: new Int16Array(sims),
    retNom: new Float64Array(sims), retReal: new Float64Array(sims), parentAtRet: new Float64Array(sims * np), vestedAtSep: new Float64Array(sims * np), forfeitedAtSep: new Float64Array(sims * np),
  };
}

function store(ctx: Ctx, col: Collected, k: number): void {
  const { c, out } = ctx;
  const n = c.nSteps, np = c.parents.length;
  for (let t = 0; t < n; t++) {
    col.nominal[k * n + t] = out.total[t];
    col.real[k * n + t] = out.total[t] / out.cpiEnd[t];
  }
  col.success[k] = out.success ? 1 : 0;
  col.depletionStep[k] = out.depletionStep;
  col.depletion[k] = out.depletionStep >= 0 ? c.ageEnd[0][out.depletionStep] : Infinity;
  col.flags[k] = out.flags;
  col.firstEarly[k] = out.firstEarlyYear;
  col.retNom[k] = out.retTotal;
  col.retReal[k] = out.retTotal / out.retCpi;
  for (let j = 0; j < np; j++) {
    col.parentAtRet[k * np + j] = out.parentAtRet[j]; col.vestedAtSep[k * np + j] = out.vestedAtSep[j]; col.forfeitedAtSep[k * np + j] = out.forfeitedAtSep[j];
  }
}

function breakdown(rec: Recorder, real: boolean): IncomeBreakdown {
  const f = (a: Float64Array) => (real ? a.map((v, t) => v / rec.cpiStart[t]) : Float64Array.from(a));
  return {
    portfolioWithdrawals: f(rec.portfolioWithdrawals), pensions: f(rec.pensions), ssMe: f(rec.ssMe), ssWife: f(rec.ssWife),
    otherIncome: f(rec.otherIncome), spending: f(rec.spending), healthcare: f(rec.healthcare), taxes: f(rec.taxes), shortfall: f(rec.shortfall),
  };
}

function median(values: Float64Array): number { return percentiles(values).p50; }

function summarizeAccounts(c: Compiled, col: Collected): AccountSummary[] {
  const np = c.parents.length;
  const tmp = new Float64Array(col.sims);
  return c.parents.map((a, j) => {
    for (let k = 0; k < col.sims; k++) tmp[k] = col.parentAtRet[k * np + j];
    const s: AccountSummary = { accountId: a.id, balanceAtRetirement: median(tmp) };
    if (isPensionMode(a)) s.pensionContributions = a.balance;
    const es = c.esops.find((e) => e.parent === j);
    if (es) {
      for (let k = 0; k < col.sims; k++) tmp[k] = col.vestedAtSep[k * np + j];
      s.vestedAtRetirement = median(tmp);
      for (let k = 0; k < col.sims; k++) tmp[k] = col.forfeitedAtSep[k * np + j];
      s.forfeitedAtRetirement = median(tmp);
      const v0 = Math.max(vestedPct(es.steps, c.stepStart[0] - es.serviceStartDec) / 100, es.overrideFrac);
      s.unvestedNow = Math.max(0, a.balance) * (1 - v0);
    }
    return s;
  });
}

function flagWarnings(c: Compiled, col: Collected, method: ReturnMethod): string[] {
  const w: string[] = [];
  let early = 0, capped = 0, firstEarly = 0;
  for (let k = 0; k < col.sims; k++) {
    if (col.flags[k] & F_EARLY) { early++; if (!firstEarly || col.firstEarly[k] < firstEarly) firstEarly = col.firstEarly[k]; }
    if (col.flags[k] & F_CAPPED) capped++;
  }
  const pen = c.penaltyOn ? 'the 10% early-withdrawal penalty is applied' : 'the 10% early-withdrawal penalty is NOT applied (enable it under Taxes)';
  if (early > 0) {
    w.push(method === 'deterministic'
      ? `Pre-tax/HSA withdrawals before age 59½ start in ${firstEarly}; ${pen}. Rule-of-55 and 457(b) exceptions are not modelled.`
      : `In ${((100 * early) / col.sims).toFixed(0)}% of paths, pre-tax/HSA withdrawals happen before age 59½ (earliest ${firstEarly}); ${pen}. Rule-of-55 and 457(b) exceptions are not modelled.`);
  }
  if (capped > 0) w.push('Some planned contributions exceed IRS limits (402(g)/catch-up, 415(c), IRA or HSA) and were capped.');
  return w;
}

function finish(ctx: Ctx, method: ReturnMethod, col: Collected, rec: Recorder, extraWarnings: string[]): RunResult {
  const { c } = ctx;
  const n = c.nSteps;
  let succ = 0;
  for (let k = 0; k < col.sims; k++) succ += col.success[k];
  const ageMe = Float64Array.from(c.ageEnd[0]), ageWife = Float64Array.from(c.ageEnd[1]);
  let worst = Infinity;
  for (let k = 0; k < col.sims; k++) if (col.depletion[k] < worst) worst = col.depletion[k];
  return {
    method,
    sims: col.sims,
    calendarYears: Int16Array.from(c.calendarYears),
    ageMe, ageWife,
    retirementYearIdx: c.retirementYearIdx,
    horizonYearIdx: n - 1,
    successPct: (100 * succ) / col.sims,
    balanceAtRetirement: { nominal: percentiles(col.retNom), real: percentiles(col.retReal) },
    fan: { nominal: fanBands(col.nominal, col.sims, n), real: fanBands(col.real, col.sims, n) },
    income: { nominal: breakdown(rec, false), real: breakdown(rec, true) },
    depletionAgeMe: { p10: percentileOrNever(col.depletion, 0.1), worst: Number.isFinite(worst) ? worst : null },
    accounts: summarizeAccounts(c, col),
    warnings: [...c.warnings, ...flagWarnings(c, col, method), ...extraWarnings],
  };
}

/** Index of the path whose real end balance is the median (ties → lower index). */
function medianPathIndex(col: Collected, n: number): number {
  const idx = Array.from({ length: col.sims }, (_, k) => k);
  idx.sort((a, b) => col.real[a * n + n - 1] - col.real[b * n + n - 1] || a - b);
  return idx[Math.floor((col.sims - 1) / 2)];
}

// ------------------------------------------------------------------ deterministic

export interface DetailedRun { result: RunResult; balances: Record<string, Float64Array>; compiled: Compiled }

/** Deterministic run plus per-internal-account balances (end of each step). For tests / account charts. */
export function runDeterministicDetailed(input: PlanInput): DetailedRun {
  const ctx = context(input);
  const { c } = ctx;
  fillDeterministic(ctx.path, c.nSteps, presetTable(c.input), c.input.assumptions.inflationPct);
  const rec = makeRecorder(c);
  ctx.sim(ctx.path, ctx.opts, ctx.out, rec);
  const col = allocCollected(c, 1);
  store(ctx, col, 0);
  const result = finish(ctx, 'deterministic', col, rec, []);
  const balances: Record<string, Float64Array> = {};
  c.accounts.forEach((a, i) => { balances[a.id] = rec.balances.slice(i * c.nSteps, (i + 1) * c.nSteps); });
  return { result, balances, compiled: c };
}

export function runDeterministic(input: PlanInput): RunResult {
  return runDeterministicDetailed(input).result;
}

// ------------------------------------------------------------------ historical

function proxyWarning(market: MarketData, used: 'all' | 'fullDataOnly'): string[] {
  const n = market.years.length, full = market.fullDataYearIdx.length;
  if (used === 'fullDataOnly' || full >= n) return [];
  return [`${n - full} of ${n} market years (${market.firstYear}–${market.lastYear}) include proxy data (e.g. international returns before the series starts use US large cap). Set bootstrap era to "full data only" to exclude them from Monte Carlo.`];
}

export function runHistorical(input: PlanInput, market: MarketData): RunResult {
  const ctx = context(input);
  const { c } = ctx;
  const mt = buildMarketTable(market);
  const nY = mt.n, n = c.nSteps;
  const col = allocCollected(c, nY);
  const seq = new Uint16Array(n);
  const windows: HistoricalWindow[] = [];
  for (let s = 0; s < nY; s++) {
    for (let t = 0; t < n; t++) seq[t] = historicalYearIndex(s, t, nY);
    fillFromYears(ctx.path, mt, seq, 0, n);
    ctx.sim(ctx.path, ctx.opts, ctx.out, null);
    store(ctx, col, s);
    windows.push({
      startYear: market.firstYear + s,
      success: ctx.out.success,
      endBalance: ctx.out.total[n - 1] / ctx.out.cpiEnd[n - 1],
      balanceAtRetirement: ctx.out.retTotal / ctx.out.retCpi,
      depletionAgeMe: ctx.out.depletionStep >= 0 ? c.ageEnd[0][ctx.out.depletionStep] : null,
      wrapped: s + n - 1 > nY - 1,
    });
  }
  // Rank: successes above failures; failures by later depletion; then by real end balance.
  const key = (w: HistoricalWindow) => (w.success ? 1e15 : 0) + (w.depletionAgeMe ?? 200) * 1e12 + w.endBalance;
  const ranked = [...windows].sort((a, b) => key(a) - key(b));
  const mIdx = medianPathIndex(col, n);
  const rec = makeRecorder(c);
  for (let t = 0; t < n; t++) seq[t] = historicalYearIndex(mIdx, t, nY);
  fillFromYears(ctx.path, mt, seq, 0, n);
  ctx.sim(ctx.path, ctx.opts, ctx.out, rec);
  const wrapped = windows.filter((w) => w.wrapped).length;
  const extra = [
    ...(wrapped > 0 ? [`${wrapped} of ${nY} historical windows wrap past ${market.lastYear} back to ${market.firstYear} (only ${nY - wrapped} windows need no wrap).`] : []),
    ...proxyWarning(market, 'all'),
  ];
  const result = finish(ctx, 'historical', col, rec, extra);
  result.historical = { windows, best: ranked[ranked.length - 1], worst: ranked[0], median: ranked[Math.floor((ranked.length - 1) / 2)] };
  return result;
}

// ------------------------------------------------------------------ Monte Carlo

function mcSequences(c: Compiled, market: MarketData, sims: number, seed: number): { seq: Uint16Array; stride: number } {
  const A = c.input.assumptions;
  const stride = Math.max(MC_DRAW_YEARS, c.nSteps);
  const pool = A.bootstrapEra === 'fullDataOnly' && market.fullDataYearIdx.length > 0 ? market.fullDataYearIdx : null;
  return { seq: drawYearIndices(seed, sims, stride, pool, market.years.length, A.bootstrapBlockYears || 1), stride };
}

export function runMonteCarlo(input: PlanInput, market: MarketData, opts: MonteCarloOptions): RunResult {
  const ctx = context(input);
  const { c } = ctx;
  const sims = Math.max(1, Math.floor(opts.sims));
  const mt = buildMarketTable(market);
  const { seq, stride } = mcSequences(c, market, sims, opts.seed);
  const col = allocCollected(c, sims);
  const chunk = Math.max(1, opts.chunkSize ?? 250);
  for (let k = 0; k < sims; k++) {
    fillFromYears(ctx.path, mt, seq, k * stride, c.nSteps);
    ctx.sim(ctx.path, ctx.opts, ctx.out, null);
    store(ctx, col, k);
    if ((k + 1) % chunk === 0 || k === sims - 1) {
      opts.onChunk?.(k + 1, sims);
      if (k < sims - 1 && opts.shouldAbort?.()) throw new AbortedError();
    }
  }
  const mIdx = medianPathIndex(col, c.nSteps);
  const rec = makeRecorder(c);
  fillFromYears(ctx.path, mt, seq, mIdx * stride, c.nSteps);
  ctx.sim(ctx.path, ctx.opts, ctx.out, rec);
  return finish(ctx, 'monteCarlo', col, rec, proxyWarning(market, input.assumptions.bootstrapEra));
}

// ------------------------------------------------------------------ sustainable income

export interface SustainableOptions {
  method: ReturnMethod;
  sims: number;
  seed: number;
  targetSuccessPct: number;
  /** Checked before each success evaluation; returning true throws AbortedError. */
  shouldAbort?: () => boolean;
}

/** Defaults for omitted options: method = assumptions.method, sims = 1000 (PLAN §5.9),
 *  seed = assumptions.seed, targetSuccessPct = assumptions.targetSuccessPct. */
export const SUSTAINABLE_DEFAULT_SIMS = 1000;

/**
 * Highest monthly spending goal (today's $, fixed-real strategy) whose success rate ≥ target (PLAN §5.9).
 * Deterministic (market null or method 'deterministic'): the spending that just avoids any shortfall
 * through the horizon, to the cent. Historical / MC: bisection with common random numbers
 * (same seed ⇒ same year sequences ⇒ success is monotone in spending), ≤ 14 bisection steps, $25 tolerance.
 */
export function sustainableIncome(input: PlanInput, market: MarketData | null, options: Partial<SustainableOptions> = {}): number {
  const A = input.assumptions;
  const opts: SustainableOptions = {
    method: options.method ?? A.method,
    sims: options.sims ?? SUSTAINABLE_DEFAULT_SIMS,
    seed: options.seed ?? A.seed,
    targetSuccessPct: options.targetSuccessPct ?? A.targetSuccessPct,
    shouldAbort: options.shouldAbort,
  };
  const deterministic = market === null || opts.method === 'deterministic';
  const ctx = context(input, 0, 'fixedReal');
  const { c } = ctx;
  ctx.opts.successOnly = true;
  let successAt: (goal: number) => number;
  if (deterministic) {
    fillDeterministic(ctx.path, c.nSteps, presetTable(c.input), c.input.assumptions.inflationPct);
    successAt = (goal) => { ctx.opts.goalMonthlyToday = goal; ctx.sim(ctx.path, ctx.opts, ctx.out, null); return ctx.out.success ? 100 : 0; };
  } else {
    const mt = buildMarketTable(market);
    let count: number, fill: (k: number) => void;
    if (opts.method === 'historical') {
      count = mt.n;
      const seq = new Uint16Array(c.nSteps);
      fill = (k) => { for (let t = 0; t < c.nSteps; t++) seq[t] = historicalYearIndex(k, t, mt.n); fillFromYears(ctx.path, mt, seq, 0, c.nSteps); };
    } else {
      count = Math.max(1, Math.floor(opts.sims));
      const { seq, stride } = mcSequences(c, market, count, opts.seed);
      fill = (k) => fillFromYears(ctx.path, mt, seq, k * stride, c.nSteps);
    }
    successAt = (goal) => {
      ctx.opts.goalMonthlyToday = goal;
      let s = 0;
      const needFail = count - Math.ceil((opts.targetSuccessPct / 100) * count - 1e-9); // early exit once target is unreachable
      let fails = 0;
      for (let k = 0; k < count; k++) {
        fill(k);
        ctx.sim(ctx.path, ctx.opts, ctx.out, null);
        if (ctx.out.success) s++; else if (++fails > needFail) return (100 * s) / count;
      }
      return (100 * s) / count;
    };
  }
  const target = deterministic ? 100 : opts.targetSuccessPct;
  const ok = (g: number) => {
    if (opts.shouldAbort?.()) throw new AbortedError();
    return successAt(g) >= target - 1e-9;
  };
  if (!ok(0)) return 0;
  let total = 0;
  for (const a of c.accounts) total += a.balance0;
  let lo = 0, hi = Math.max(1000, (total * 0.05) / 12);
  for (let i = 0; i < 40 && ok(hi); i++) { lo = hi; hi *= 2; }
  const tol = deterministic ? 0.005 : 25;
  const maxIter = deterministic ? 60 : 14;
  for (let i = 0; i < maxIter && hi - lo > tol; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid; else hi = mid;
  }
  return lo;
}

export type { RunResult };
