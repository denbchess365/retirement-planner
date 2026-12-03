// FROZEN CONTRACT — engine input/output and market data (PLAN.md §5, §9).
// The engine is pure: no DOM, no IndexedDB, no Preact. It imports only ./ and ../model/schema types.

import type {
  Account, Assumptions, HealthcareSettings, Household, IncomeStream, ISODate, Money, PersonId, ReturnMethod,
} from '../model/schema';

// ---------------------------------------------------------------- input

/** An account as the engine sees it: scenario overrides already applied, archived accounts removed. */
export interface AccountPlan extends Omit<Account, 'archived' | 'createdAt' | 'updatedAt' | 'notes'> {
  /** Extra fixed monthly savings from a What-If scenario (nominal, grows with salary growth of owner or CPI for joint). */
  extraMonthly?: Money;
}

/**
 * Fully resolved, JSON-serializable input for one projection run.
 * Built by `buildPlanInput(store, scenario?)` in src/model/buildPlanInput.ts.
 */
export interface PlanInput {
  /** Plan start (latest account balanceAsOf, or today if none). Year 1 is pro-rated to the end of that calendar year. */
  startDate: ISODate;
  household: Household;               // retirementAge etc. already overridden
  accounts: AccountPlan[];
  incomeStreams: IncomeStream[];      // SS claim ages already overridden
  healthcare: HealthcareSettings;
  assumptions: Assumptions;           // spending goal, withdrawal, preset etc. already overridden
}

// ---------------------------------------------------------------- market data

export type SeriesId = 'sp500' | 'smallCap' | 'intl' | 'tbill' | 'tbond10' | 'baa' | 'cpi';
export const SERIES_IDS: readonly SeriesId[] = ['sp500', 'smallCap', 'intl', 'tbill', 'tbond10', 'baa', 'cpi'];

/** Shape of data/market/returns.json. Values are annual decimals (0.05 = 5%), nominal. */
export interface ReturnsFile {
  sources: { name: string; url: string; retrievedOn: ISODate; licenseNote: string; series: SeriesId[] }[];
  firstYear: number;
  lastYear: number;
  series: Record<SeriesId, number[]>;          // index 0 = firstYear; no gaps (proxies filled in)
  proxied: Partial<Record<SeriesId, number[]>>; // calendar years whose value is a documented proxy
  notes: string[];
}

/** In-memory form, year-major / series-minor. */
export interface MarketData {
  firstYear: number;
  lastYear: number;
  years: Int16Array;                 // calendar years
  matrix: Float64Array;              // matrix[yearIdx * SERIES_IDS.length + seriesIdx]
  seriesIndex: Record<SeriesId, number>;
  /** yearIdx values where every series is real data (no proxy). For bootstrapEra 'fullDataOnly'. */
  fullDataYearIdx: Int16Array;
}

// ---------------------------------------------------------------- output

export interface Percentiles { p10: number; p25: number; p50: number; p75: number; p90: number }

export interface FanBands {
  p10: Float64Array; p25: Float64Array; p50: Float64Array; p75: Float64Array; p90: Float64Array;
}

/** Per-year cash flows (median path for MC/historical; the only path for deterministic). */
export interface IncomeBreakdown {
  portfolioWithdrawals: Float64Array; // gross withdrawals incl. RMDs used for spending
  pensions: Float64Array;
  ssMe: Float64Array;
  ssWife: Float64Array;
  otherIncome: Float64Array;
  spending: Float64Array;              // living expenses excl. healthcare
  healthcare: Float64Array;
  taxes: Float64Array;
  shortfall: Float64Array;
}

export interface AccountSummary {
  accountId: string;
  /** Median (or deterministic) nominal balance at the household retirement point (end of retirementYearIdx,
   *  or plan start if already retired). For an ESOP this is AFTER forfeiting unvested money at separation. */
  balanceAtRetirement: number;
  vestedAtRetirement?: number;         // ESOP only: vested balance at the owner's separation
  /** ESOP only: unvested balance forfeited at the owner's separation (pre-forfeiture = vested + forfeited). */
  forfeitedAtRetirement?: number;
  unvestedNow?: number;                // ESOP only
  /** Pension-option plan account only: member contributions held in a defined-benefit plan (statement
   *  value). NOT projected and not included in any balance — it funds the linked pension. */
  pensionContributions?: number;
}

export interface HistoricalWindow {
  startYear: number;
  success: boolean;
  endBalance: number;                  // at horizon
  balanceAtRetirement: number;
  depletionAgeMe: number | null;
  wrapped: boolean;                    // window ran past lastYear and wrapped to firstYear
}

/** Everything in a result exists in both nominal and real (today's $) form where money is involved. */
export interface RunResult {
  method: ReturnMethod;
  sims: number;                        // 1 for deterministic; #windows for historical
  calendarYears: Int16Array;           // year of each projection step (step 0 = plan start year)
  ageMe: Float64Array;                 // age at end of each step
  ageWife: Float64Array;
  retirementYearIdx: number;           // step at which the later spouse retires
  horizonYearIdx: number;              // last step

  successPct: number;                  // 0..100
  balanceAtRetirement: { nominal: Percentiles; real: Percentiles };
  fan: { nominal: FanBands; real: FanBands };
  income: { nominal: IncomeBreakdown; real: IncomeBreakdown };
  depletionAgeMe: { p10: number | null; worst: number | null }; // null = never depleted
  accounts: AccountSummary[];
  historical?: {
    windows: HistoricalWindow[];
    best: HistoricalWindow; worst: HistoricalWindow; median: HistoricalWindow;
  };
  sustainableMonthlyToday?: number;    // filled by sustainableIncome()
  warnings: string[];
}

/** Light result sent while a Monte Carlo run is still in progress (preview). */
export interface RunResultLite {
  successPct: number;
  balanceAtRetirementP50: { nominal: number; real: number };
}

export interface MonteCarloOptions {
  sims: number;
  seed: number;
  /** Called after each chunk of sims; return value ignored. */
  onChunk?: (done: number, total: number) => void;
  /** Checked between chunks; returning true aborts (throws AbortedError). */
  shouldAbort?: () => boolean;
  chunkSize?: number;                  // default 250
}

export class AbortedError extends Error {
  constructor() { super('aborted'); this.name = 'AbortedError'; }
}

export type { PersonId };
