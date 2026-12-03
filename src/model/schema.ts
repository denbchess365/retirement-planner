// FROZEN CONTRACT — stored data model (PLAN.md §4).
// Changing anything here requires a schema version bump + a data migration (src/model/migrations.ts).
// All money is USD. Fields ending in `Today` are in today's (plan-start) dollars; others are nominal.

export const SCHEMA_VERSION = 1;

export type PersonId = 'me' | 'wife';
export type Owner = PersonId | 'joint';
export type AccountType =
  | '401k' | '403b_457' | 'state_dc' | 'trad_ira' | 'roth_ira'
  | 'taxable' | 'esop' | 'hsa' | 'cash' | 'other';
export type TaxTreatment = 'pretax' | 'roth' | 'taxable' | 'hsa';

export const ASSET_CLASSES = [
  'usLarge', 'usSmall', 'intlDev', 'em', 'usBonds', 'tips', 'cash', 'targetDate', 'companyStock',
] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];
/** Asset classes that have their own return series (target-date and company stock are derived). */
export type BaseAssetClass = Exclude<AssetClass, 'targetDate' | 'companyStock'>;
export const BASE_ASSET_CLASSES: readonly BaseAssetClass[] = ['usLarge', 'usSmall', 'intlDev', 'em', 'usBonds', 'tips', 'cash'];

export type ReturnMethod = 'deterministic' | 'historical' | 'monteCarlo';
export type Money = number;
export type ISODate = string; // 'YYYY-MM-DD'

// ---- household ----
export interface Person {
  id: PersonId;
  displayName: string;          // "Me" / "Wife" by default
  birthYear: number;
  birthMonth: number;           // 1-12
  retirementAge: number;        // may be fractional, e.g. 62.5
  salary: Money;                // current annual salary, nominal
  salaryGrowthPct: number;      // nominal %/yr
  medicareAge: number;          // default 65
}
export interface Household {
  id: 'household';
  people: Record<PersonId, Person>;
  state?: string;
  demo?: boolean;               // true only for the bundled fake demo household
}

// ---- accounts ----
/** "100% of first 4% + 50% of next 2%" = [{matchPct:100,ofSalaryFromPct:0,ofSalaryToPct:4},{matchPct:50,ofSalaryFromPct:4,ofSalaryToPct:6}] */
export interface MatchTier { matchPct: number; ofSalaryFromPct: number; ofSalaryToPct: number }

export type EmployeeContribution =
  | { mode: 'pctSalary'; pct: number }
  | { mode: 'fixed'; amount: Money; per: 'paycheck' | 'month' | 'year'; paychecksPerYear?: number }
  | { mode: 'none' };

export interface ContributionPlan {
  employee: EmployeeContribution;
  employeeIsRoth?: boolean;
  catchUpEnabled: boolean;          // apply 50+ / 60-63 catch-up up to the limit
  employerMatch: MatchTier[];
  employerNonElectivePct?: number;  // e.g. ESOP / profit-sharing % of pay
  annualIncreasePct: number;        // pctSalary: +pct points/yr; fixed: +%/yr
  maxEmployeePct?: number;          // cap for auto-escalation
  stopAtRetirementOf: PersonId;     // whose retirement ends contributions
}

export interface FundReturns {
  annual?: Record<number, number>;                               // year -> % return
  trailing?: Partial<Record<'1y' | '3y' | '5y' | '10y', number>>; // annualized %
}
export interface Holding {
  id: string;
  ticker?: string;
  name: string;
  pctOfAccount: number;         // holdings sum to 100 (validated in UI)
  expenseRatioPct: number;      // e.g. 0.05 for 0.05%
  assetClass: AssetClass;
  targetYear?: number;          // required when assetClass === 'targetDate'
  fundReturns?: FundReturns;    // display-only benchmark comparison; NEVER used in projections
}

export interface VestingSchedule {
  serviceStart: ISODate;
  steps: { years: number; vestedPct: number }[]; // ascending; default 7-yr graded: 3→20, 4→40, 5→60, 6→80, 7→100
}
export interface EsopSettings {
  vesting: VestingSchedule;
  companyGrowthPct: number;                       // expected company share growth, separate from market
  riskModel: 'fixedRate' | 'smallCapShifted';
  diversify: 'none' | 'statutory55' | 'fullAtRetirement';
  distribution: 'rollToIraAtRetirement' | 'installments5y';
  vestedBalanceOverride?: Money;                  // if the statement shows vested $
  shares?: number;                                // optional: share count from statement
  sharePrice?: Money;                             // optional: latest share price; if both set, UI offers balance = shares × price
}

export interface Account {
  id: string;
  name: string;
  owner: Owner;
  type: AccountType;
  taxTreatment: TaxTreatment;
  balance: Money;
  balanceAsOf: ISODate;
  contributions?: ContributionPlan;
  holdings: Holding[];
  esop?: EsopSettings;
  // State retirement plan (state_dc):
  //  'dc'                    — defined-contribution account, invested and projected like any other.
  //  'pension'               — the balance is the member's contributions to a DEFINED-BENEFIT plan
  //                            (e.g. a public-school pension). It is NOT projected or counted in net worth;
  //                            the linked pension stream is paid instead (no double counting).
  //  'refundOfContributions' — take a refund of contributions at refundAtAge; the linked pension is forfeited.
  stateChoice?: 'dc' | 'refundOfContributions' | 'pension';
  /** PensionStream.id paid by this plan: paid only when stateChoice === 'pension'; never paid on refund. */
  linkedPensionId?: string;
  refundAmount?: Money;
  refundAtAge?: number;
  refundDestination?: 'trad_ira' | 'taxable';
  isTemplate?: boolean;         // preloaded empty template, not yet filled in
  archived: boolean;
  notes?: string;
  createdAt: ISODate;
  updatedAt: ISODate;
}

// ---- income ----
export interface PensionStream {
  kind: 'pension';
  id: string;
  owner: PersonId;
  name: string;
  startAge: number;
  method:
    | { kind: 'estimate'; monthlyAtStart: Money }  // nominal $ at start age, from plan estimate
    | { kind: 'formula'; finalAvgComp: Money; years: number; multiplierPct: number };
  colaPct: number;
  /** 'compound' (default): each increase applies to the current benefit.
   *  'simple': each increase is colaPct of the ORIGINAL benefit (non-compounding, e.g. MPSERS MIP 3%). */
  colaType?: 'compound' | 'simple';
  /** Delay before increases start. In payment year k (k = 0 is the first, possibly partial, calendar year)
   *  the benefit has had max(0, k − colaStartsAfterYears) increases. Default 0 = first increase in the 2nd
   *  payment year; 1 = first increase only after a full year of retirement (3rd payment calendar year). */
  colaStartsAfterYears?: number;
  survivorOptionReductionPct: number;
  taxablePct: number;           // default 100
  planNote?: string;            // free text: plan rules / assumptions to verify
}
export interface SocialSecurityStream {
  kind: 'socialSecurity';
  id: 'ss-me' | 'ss-wife';
  owner: PersonId;
  monthlyAt62Today: Money;
  monthlyAtFraToday: Money;     // = PIA, drives the claiming curve
  monthlyAt70Today: Money;
  claimAge: number;             // 62..70, fractional months allowed (67.5)
  spousalEnabled: boolean;
}
export interface OtherIncomeStream {
  kind: 'other';
  id: string;
  owner: Owner;
  name: string;
  monthlyToday: Money;
  startAge: number;
  endAge?: number;
  inflationAdjusted: boolean;
  taxablePct: number;
}
export type IncomeStream = PensionStream | SocialSecurityStream | OtherIncomeStream;

// ---- healthcare ----
export interface HealthcareSettings {
  id: 'healthcare';
  pre65: { monthlyPremiumToday: Money; annualOopToday: Money };   // per person, while retired & < Medicare age
  post65: {
    partBMonthlyToday: Money;
    partDMonthlyToday: Money;
    supplement: 'medigap' | 'advantage';
    supplementMonthlyToday: Money;
    annualOopToday: Money;
  };                                                                 // per person
  healthcareInflationPct: number;                                    // default 5.0
}

// ---- assumptions ----
export type ReturnTable = Record<BaseAssetClass, number>; // nominal %/yr
export type PresetName = 'conservative' | 'moderate' | 'optimistic' | 'custom';

export interface IrsLimitsRow {
  year: number;
  deferral402g: Money;
  catchUp50: Money;
  superCatchUp60to63: Money;
  annualAdditions415c: Money;
  compLimit401a17: Money;
  iraLimit: Money;
  iraCatchUp50: Money;
  hsaSelf: Money;
  hsaFamily: Money;
  hsaCatchUp55: Money;
  rothCatchUpWageThreshold: Money;
  verified: boolean;            // false = seed value, user should verify at irs.gov
}

export interface GuardrailSettings {
  upperPct: number;             // 20 → cut when WR > WR0 × 1.20
  lowerPct: number;             // 20 → raise when WR < WR0 × 0.80
  adjustPct: number;            // 10
  skipInflationAfterLossYear: boolean;
  floorPctOfGoal: number;       // 75
  ceilingPctOfGoal?: number;
  disableLastYears: number;     // 15
}

export interface GlidePathSpec {
  points: { yearsToTarget: number; equityPct: number }[]; // linear between points; flat beyond ends
  intlShareOfEquityPct: number;  // 40
  tipsShareOfBondsPct: number;   // 20 (rising to 30 at target — engine detail)
  cashShareAtEndPct: number;     // 5
}

export interface Assumptions {
  id: 'assumptions';
  method: ReturnMethod;
  preset: PresetName;
  presets: Record<PresetName, ReturnTable>;
  inflationPct: number;          // deterministic only; historical/MC use the CPI series
  glidePath: GlidePathSpec;
  taxes: {
    federalEffectivePct: number;
    stateEffectivePct: number;
    ltcgPct: number;
    taxableGainFraction: number; // 0..1 share of a taxable withdrawal that is gain
    ssTaxablePct: number;        // 85
    earlyWithdrawalPenalty: boolean;
  };
  rmd: {
    startAgeByBirthYear: { from: number; to: number; age: number }[];
    uniformTable: Record<number, number>; // age -> divisor
  };
  irsLimits: IrsLimitsRow[];
  limitsBeyondTable: 'growWithInflation';
  spendingGoalMonthlyToday: Money;
  withdrawal: {
    strategy: 'fixedReal' | 'pctPortfolio' | 'guardrails';
    pctOfPortfolio: number;      // 4
    guardrails: GuardrailSettings;
    order: TaxTreatment[];       // default ['taxable','pretax','roth']; HSA used for healthcare first
    failureFloorPctOfGoal: number; // 75
  };
  horizonAge: number;            // 95, applied to the younger spouse
  targetSuccessPct: number;      // 90
  simCount: number;              // 5000
  previewSimCount: number;       // 500
  seed: number;                  // 42
  bootstrapBlockYears: number;   // 1
  bootstrapEra: 'all' | 'fullDataOnly';
  displayMode: 'real' | 'nominal';
  rebalance: 'annual';
}

// ---- scenarios, history, meta ----
export interface ScenarioOverrides {
  people?: Partial<Record<PersonId, Partial<Pick<Person, 'retirementAge' | 'salaryGrowthPct'>>>>;
  accountContrib?: Record<string, { employeePct?: number; fixedAmount?: Money }>; // by accountId
  extraMonthlySavings?: { accountId: string; monthly: Money };
  ssClaimAge?: Partial<Record<PersonId, number>>;
  spendingGoalMonthlyToday?: Money;
  allocationOverride?: { equityPct: number };   // re-splits non-target-date holdings to this equity/bond mix
  assumptions?: Partial<Pick<Assumptions, 'preset' | 'withdrawal' | 'horizonAge' | 'inflationPct' | 'method'>>;
}
export interface Scenario { id: string; name: string; createdAt: ISODate; overrides: ScenarioOverrides }

export interface Snapshot { id: string; accountId: string; date: ISODate; balance: Money; note?: string }

export interface AppMeta {
  id: 'meta';
  schemaVersion: number;
  createdAt: ISODate;
  lastExportAt?: ISODate;
  backupReminderSnoozedUntil?: ISODate;
  passcode?: { saltB64: string; hashB64: string; iterations: number };
  onboardingDone: boolean;
  marketDataVersion: string;
}

/** Everything the app stores, in one object. Used by export/import and buildPlanInput. */
export interface StoreSnapshot {
  household: Household;
  accounts: Account[];
  incomeStreams: IncomeStream[];
  healthcare: HealthcareSettings;
  assumptions: Assumptions;
  scenarios: Scenario[];
  snapshots: Snapshot[];
  meta: AppMeta;
}

export interface ExportFile {
  app: 'retirement-planner';
  schemaVersion: number;
  exportedAt: string;            // ISO timestamp
  appVersion: string;
  data: Omit<StoreSnapshot, 'meta'> & { meta: Omit<AppMeta, 'passcode'> };
}
