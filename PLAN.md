# Retirement Planner PWA — Architecture Plan (for approval)

Status: **APPROVED 2026-12-02** (separate repo; all §11 recommended defaults accepted).
Numbers marked **SEED — verify** are starting values you must check against official sources.

---

## 0. Non-negotiables (from your requirements)

- 100% client-side. No backend, login, paid APIs, analytics or **runtime network calls**. Works in airplane mode after first load.
- All personal data lives only in IndexedDB on the device. The repo is public: it ships only the historical market dataset, empty templates and obviously fake demo data.
- Engine is pure TypeScript, framework-free, runs in a Web Worker, tests written first.
- Planning tool, not advice. Short disclaimer in Settings + first-run screen.

---

## 1. Stack

| Concern | Choice | Why |
|---|---|---|
| Language/build | TypeScript (strict) + Vite 8 | Same as chess app; fast; first-class worker bundling (`new Worker(new URL(...), {type:'module'})`). |
| UI | Preact 11 + @preact/signals | ~5 KB. App is form- and list-heavy (account CRUD, holdings, tiers, settings tables); hand-rolled DOM diffing in plain TS would cost more code than Preact weighs. Signals give cheap fine-grained updates for live slider results. Matches repo conventions. |
| Charts | **uPlot** (~50 KB min) | Canvas, very fast on iPhone, native `bands` (10–90 / 25–75 percentile fans), time/numeric axes, stacked-area via documented helper. Chart.js (~200 KB) / ECharts (~1 MB) are heavier for no gain. Tiny custom SVG for sparklines/gauges. |
| Storage | `idb` 8 | Typed promise wrapper, already used in repo. |
| PWA | `vite-plugin-pwa` 2 (Workbox, `registerType: 'prompt'`) | Same as chess app; precache + update prompt. |
| Worker RPC | **Hand-rolled typed messages** (~60 lines) | Need run IDs, cancellation and progressive results; Comlink adds a dep and hides those semantics. |
| PRNG | Hand-written `sfc32` (seeded) | 10 lines, fast, reproducible. |
| Tests | vitest (+ `fake-indexeddb` for storage tests) | Same as repo. |
| Formatting | `Intl.NumberFormat` | No dep. |

Runtime deps: `preact`, `@preact/signals`, `idb`, `uplot`. Dev deps: `typescript`, `vite`, `vite-plugin-pwa`, `vitest`, `fake-indexeddb`, `@types/node`. Nothing else without asking.

---

## 2. Repo placement & deploy — DECIDED

Own public repo `denbchess365/retirement-planner`, served by GitHub Pages at
`https://denbchess365.github.io/retirement-planner/`. The project lives at the repo root (paths below
written as `retirement/…` mean the repo root). Own origin path, own IndexedDB database
(`retirement-planner`), own service worker and manifest ⇒ installs as its own home-screen app. No changes
to the chess app.

`.github/workflows/deploy.yml`: on push to `main` → `npm ci` → `npm test` → `node scripts/check-privacy.mjs`
→ `npm run build` → upload `dist/` → deploy to Pages. Pages source must be set to "GitHub Actions" once
in repo Settings → Pages (README explains). `vite.config.ts` keeps `base: './'`.

iOS note for README: a Home-Screen web app has its own storage container, separate from Safari tabs —
always use the installed app. Call `navigator.storage.persist()`.

---

## 3. Folder structure

```
(repo root)
  PLAN.md  README.md  package.json  package-lock.json  tsconfig.json  vite.config.ts  index.html
  .gitignore                     # *.retirement-backup.json, *.retirement-backup*.json, local/, dist/
  .github/workflows/deploy.yml
  data/market/
    raw/                         # source CSVs as downloaded (+ SOURCES.md: URL, retrieval date, licence note)
    returns.json                 # generated, committed; imported by engine
  scripts/
    build-market-data.mjs        # raw CSVs -> data/market/returns.json (+ validation)
    check-privacy.mjs            # scans committed samples/templates for real-looking data
    make-icons.mjs               # renders PNG icons + apple splash images (dev-only, outputs committed)
  public/icons/                  # icon-192/512, maskable-512, apple-touch-icon-180, splash/*.png
  src/
    engine/                      # PURE: no DOM, no IDB, no Preact. Imports only ./ and data JSON.
      types.ts                   # PlanInput, results, enums (shared contract)
      rng.ts                     # sfc32, seeding
      market.ts                  # load returns.json, proxies, year vectors
      returns.ts                 # deterministic / historical / bootstrap return generators
      glidepath.ts               # target-date weights by year
      contributions.ts           # deferrals, match tiers, IRS limits, catch-ups
      vesting.ts                 # ESOP vesting, diversification
      socialSecurity.ts          # claiming-age factors, spousal
      pension.ts                 # DB pension stream, COLA, survivor reduction
      healthcare.ts              # pre-65 / post-65 costs
      rmd.ts                     # RMD start age + Uniform Lifetime Table
      taxes.ts                   # effective-rate tax & gross-up
      withdrawals.ts             # fixed real, % portfolio, guardrails, ordering
      simulate.ts                # single-path annual loop
      run.ts                     # runDeterministic / runHistorical / runMonteCarlo / sustainableIncome
      summarize.ts               # percentiles, success prob, depletion ages
    model/                       # stored-data types + PlanInput builder (pure)
      schema.ts                  # interfaces from §4
      buildPlanInput.ts          # (store snapshot, scenario?) -> PlanInput
      overrides.ts               # apply Scenario overrides
      defaults.ts                # templates, seed assumptions, demo household
      assumptionsRegistry.ts     # id -> {label, explanation, source, seed?, verifyUrl?}
    storage/
      db.ts                      # openDB, stores, migrations
      repo.ts                    # CRUD functions
      backup.ts                  # export/import envelope, migrations, Web Share
      lock.ts                    # passcode privacy screen
    worker/
      protocol.ts                # message types
      engine.worker.ts           # worker entry
      client.ts                  # main-thread wrapper (run ids, cancellation, debounce)
    ui/
      app.tsx  router.ts  state.ts  theme.css  format.ts
      components/                # TabBar, BigNumber, AssumptionChip, Sheet, Slider, FanChart, StackedIncomeChart, ...
      screens/                   # Dashboard, Accounts, AccountEdit, Income, WhatIf, History, Settings, Onboarding
    main.tsx  sw-register.ts
  tests/
    engine/*.test.ts  model/*.test.ts  storage/*.test.ts  data/market.test.ts  qa/*.test.ts
```

---

## 4. Data schema (stored) & IndexedDB

```ts
// ---- enums ----
export type PersonId = 'me' | 'wife';
export type Owner = PersonId | 'joint';
export type AccountType = '401k' | '403b_457' | 'state_dc' | 'trad_ira' | 'roth_ira'
  | 'taxable' | 'esop' | 'hsa' | 'cash' | 'other';
export type TaxTreatment = 'pretax' | 'roth' | 'taxable' | 'hsa';
export enum AssetClass { UsLarge='usLarge', UsSmall='usSmall', IntlDev='intlDev', EmergingMkts='em',
  UsBonds='usBonds', Tips='tips', Cash='cash', TargetDate='targetDate', CompanyStock='companyStock' }
export type ReturnMethod = 'deterministic' | 'historical' | 'monteCarlo';
export type Money = number;   // USD, nominal unless the field name ends in Today ("today's dollars")
export type ISODate = string; // 'YYYY-MM-DD'

// ---- household ----
export interface Person {
  id: PersonId; displayName: string;            // "Me" / "Wife" by default
  birthYear: number; birthMonth: number;        // 1-12
  retirementAge: number;                        // may be fractional, e.g. 62.5
  salary: Money; salaryGrowthPct: number;       // nominal %/yr
  medicareAge: number;                          // default 65
}
export interface Household { id: 'household'; people: Record<PersonId, Person>; state?: string; }

// ---- accounts ----
export interface MatchTier { matchPct: number; ofSalaryFromPct: number; ofSalaryToPct: number; }
// "100% of first 4% + 50% of next 2%" = [{100,0,4},{50,4,6}]
export interface ContributionPlan {
  employee: { mode: 'pctSalary'; pct: number } | { mode: 'fixed'; amount: Money; per: 'paycheck'|'month'|'year'; paychecksPerYear?: number } | { mode: 'none' };
  employeeIsRoth?: boolean;
  catchUpEnabled: boolean;                      // apply 50+ / 60-63 catch-up up to limit
  employerMatch: MatchTier[];
  employerNonElectivePct?: number;              // e.g. ESOP/profit-sharing % of pay
  annualIncreasePct: number;                    // auto-escalation: +pct pts/yr (pctSalary) or +%/yr (fixed)
  maxEmployeePct?: number;                      // cap for auto-escalation
  stopAtRetirementOf: PersonId;                 // whose retirement ends contributions
}
export interface Holding {
  id: string; ticker?: string; name: string; pctOfAccount: number; // sums to 100 (validated)
  expenseRatioPct: number; assetClass: AssetClass;
  targetYear?: number;                          // required if TargetDate
  fundReturns?: { annual?: Record<number, number>; trailing?: Partial<Record<'1y'|'3y'|'5y'|'10y', number>> };
                                                // display-only comparison vs benchmark; NEVER used in projections
}
export interface VestingSchedule { serviceStart: ISODate; steps: { years: number; vestedPct: number }[]; } // default 8-yr graded
export interface EsopSettings {
  vesting: VestingSchedule;
  companyGrowthPct: number;                     // separate from market
  riskModel: 'fixedRate' | 'smallCapShifted';   // see §5.3
  diversify: 'none' | 'statutory55' | 'fullAtRetirement';
  distribution: 'rollToIraAtRetirement' | 'installments5y';
  vestedBalanceOverride?: Money;               // if statement shows vested $
}
export interface Account {
  id: string; name: string; owner: Owner; type: AccountType; taxTreatment: TaxTreatment;
  balance: Money; balanceAsOf: ISODate;
  contributions?: ContributionPlan; holdings: Holding[];
  esop?: EsopSettings;
  stateChoice?: 'dc' | 'refundOfContributions'; refundAmount?: Money; refundAtAge?: number; // state template
  isTemplate?: boolean;                         // preloaded empty template
  archived: boolean; notes?: string; createdAt: ISODate; updatedAt: ISODate;
}

// ---- income ----
export interface PensionStream { kind: 'pension'; id: string; owner: PersonId; name: string; startAge: number;
  method: { kind: 'estimate'; monthlyAtStart: Money } | { kind: 'formula'; finalAvgComp: Money; years: number; multiplierPct: number };
  colaPct: number; survivorOptionReductionPct: number; taxablePct: number; }
export interface SocialSecurityStream { kind: 'socialSecurity'; owner: PersonId;
  monthlyAt62Today: Money; monthlyAtFraToday: Money; monthlyAt70Today: Money; // from SSA statement (today's $)
  claimAge: number;                             // 62..70, months allowed (e.g. 67.5)
  spousalEnabled: boolean; }
export interface OtherIncomeStream { kind: 'other'; id: string; owner: Owner; name: string;
  monthlyToday: Money; startAge: number; endAge?: number; inflationAdjusted: boolean; taxablePct: number; }
export type IncomeStream = PensionStream | SocialSecurityStream | OtherIncomeStream;

// ---- healthcare ----
export interface HealthcareSettings {
  pre65: { monthlyPremiumToday: Money; annualOopToday: Money };      // per person, if retired before Medicare
  post65: { partBMonthlyToday: Money; partDMonthlyToday: Money;
            supplement: 'medigap' | 'advantage'; supplementMonthlyToday: Money; annualOopToday: Money };
  healthcareInflationPct: number;                                     // default 5.0
}

// ---- assumptions ----
export type ReturnTable = Record<Exclude<AssetClass,'targetDate'|'companyStock'>, number>; // nominal %/yr
export interface IrsLimitsRow { year: number; deferral402g: Money; catchUp50: Money; superCatchUp60to63: Money;
  annualAdditions415c: Money; compLimit401a17: Money; iraLimit: Money; iraCatchUp50: Money;
  hsaSelf: Money; hsaFamily: Money; hsaCatchUp55: Money; rothCatchUpWageThreshold: Money; verified: boolean; }
export interface GuardrailSettings { upperPct: number; lowerPct: number; adjustPct: number;
  skipInflationAfterLossYear: boolean; floorPctOfGoal: number; ceilingPctOfGoal?: number; disableLastYears: number; }
export interface Assumptions {
  id: 'assumptions';
  method: ReturnMethod; preset: 'conservative'|'moderate'|'optimistic'|'custom';
  presets: Record<'conservative'|'moderate'|'optimistic'|'custom', ReturnTable>;
  inflationPct: number;                         // deterministic only; historical/MC use CPI series
  glidePath: GlidePathSpec;
  taxes: { federalEffectivePct: number; stateEffectivePct: number; ltcgPct: number;
           taxableGainFraction: number; ssTaxablePct: number; earlyWithdrawalPenalty: boolean };
  rmd: { startAgeByBirthYear: { from: number; to: number; age: number }[]; uniformTable: Record<number, number> };
  irsLimits: IrsLimitsRow[]; limitsBeyondTable: 'growWithInflation';
  spendingGoalMonthlyToday: Money; spendingAfterFirstDeathPct?: number; // v2
  withdrawal: { strategy: 'fixedReal' | 'pctPortfolio' | 'guardrails'; pctOfPortfolio: number;
                guardrails: GuardrailSettings; order: TaxTreatment[];   // default ['taxable','pretax','roth'], HSA for healthcare first
                failureFloorPctOfGoal: number };                        // for pctPortfolio/guardrails success definition
  horizonAge: number;                           // default 95, applied to the younger spouse
  targetSuccessPct: number;                     // for sustainable income, default 90
  simCount: number; previewSimCount: number; seed: number; bootstrapBlockYears: number; // 5000 / 500 / 42 / 1
  bootstrapEra: 'all' | 'fullDataOnly';
  displayMode: 'real' | 'nominal';
  rebalance: 'annual';
}
export interface GlidePathSpec { points: { yearsToTarget: number; equityPct: number }[]; // linear between points
  intlShareOfEquityPct: number; tipsShareOfBondsPct: number; cashShareAtEndPct: number; }

// ---- scenarios, history, meta ----
export interface Scenario { id: string; name: string; createdAt: ISODate; overrides: ScenarioOverrides; }
export interface ScenarioOverrides {                // every field optional; absent = baseline
  people?: Partial<Record<PersonId, Partial<Pick<Person,'retirementAge'|'salaryGrowthPct'>>>>;
  accountContrib?: Record<string /*accountId*/, { employeePct?: number; fixedAmount?: Money }>;
  extraMonthlySavings?: { accountId: string; monthly: Money };     // e.g. Schwab
  ssClaimAge?: Partial<Record<PersonId, number>>;
  spendingGoalMonthlyToday?: Money;
  allocationOverride?: { equityPct: number };                    // scales non-TD holdings to equity/bond split
  assumptions?: Partial<Pick<Assumptions,'preset'|'withdrawal'|'horizonAge'|'inflationPct'>>;
}
export interface Snapshot { id: string; accountId: string; date: ISODate; balance: Money; note?: string; }
export interface AppMeta { id: 'meta'; schemaVersion: number; createdAt: ISODate; lastExportAt?: ISODate;
  lastBackupReminderAt?: ISODate; passcode?: { saltB64: string; hashB64: string; iterations: number };
  onboardingDone: boolean; marketDataVersion: string; }
export interface ExportFile { app: 'retirement-planner'; schemaVersion: number; exportedAt: string;
  appVersion: string; data: { household: Household; accounts: Account[]; incomeStreams: IncomeStream[];
  healthcare: HealthcareSettings; assumptions: Assumptions; scenarios: Scenario[]; snapshots: Snapshot[];
  meta: Omit<AppMeta,'passcode'> }; }
```

**IndexedDB** `retirement-planner`, version = `DB_VERSION` (starts at 1):

| Store | keyPath | Indexes |
|---|---|---|
| `singletons` | `id` (`household`, `healthcare`, `assumptions`, `meta`) | – |
| `accounts` | `id` | `byOwner`, `byArchived` |
| `incomeStreams` | `id` (SS uses `ss-me` / `ss-wife`) | `byOwner` |
| `scenarios` | `id` | `byName` |
| `snapshots` | `id` | `byAccount`, `byAccountDate` [`accountId`,`date`], `byDate` |

Migrations: `upgrade(db, oldVersion)` runs ordered steps `migrations[v]` for structural changes. **Data** migrations are pure functions `migrateData(v → v+1)` in `model/migrations.ts`, shared by DB upgrade **and** backup import (old export files are migrated before import). Each step has a fixture test. Import rejects `schemaVersion` > current.

---

## 5. Engine design

### 5.1 Input
`buildPlanInput(store, scenario?) → PlanInput` (pure, JSON-serializable, all numbers resolved): people with birth dates, phase years; accounts as `{id, taxTreatment, owner, balance, weightsByYear: Float64Array[classes×years] (glide path resolved), feeByYear, contribution rules, esop}`; income streams normalized to annual amounts in start-year dollars; healthcare; assumptions. The plan starts at the latest account `balanceAsOf` date's month; year 1 is pro-rated (remaining months/12 for contributions and returns). Older balances are used as-is and flagged "stale" (> 90 days) on the Dashboard. The worker receives only `PlanInput` + run options.

### 5.2 Annual loop (one path) — order of operations for year `y`
1. **Ages/phases.** Age at year end per person; `working` if age < retirementAge (fractional retirement year pro-rated by months).
2. **Indexes.** `CPI_y` (cumulative, plan start = 1.0): deterministic uses `inflationPct`; historical/MC use the path's CPI series. `HC_y` = healthcare index (`(1+hcInfl)^t`, deterministic in all methods). IRS limits for `y` from table; beyond table: last row × CPI_y, rounded down to $500.
3. **Retirement cash need (start of year, retired years):**
   `need = spending_y + healthcare_y − netIncome_y`, where `spending_y` comes from the withdrawal strategy (§5.5), `healthcare_y` per person (pre-65 while retired & < medicareAge; post-65 after), `netIncome_y` = SS + pension + other, each after tax.
4. **RMDs:** for each pre-tax account whose owner has reached RMD age: `rmd = prevYearEndBalance / divisor(age)`. RMDs are withdrawn first and count toward `need`; any excess (after tax) is reinvested in the taxable account.
5. **Withdrawals (start of year)** to cover remaining `need` in `withdrawal.order`; HSA first for healthcare (tax-free up to healthcare_y). Gross-up for taxes (§5.6). If all accounts are exhausted → record **shortfall** for year `y`.
6. **Contributions (working years, mid-year):** employee deferral (capped by 402(g) + applicable catch-up, by 415(c) with employer money, comp capped at 401(a)(17)); match per tier; ESOP employer contribution; fixed-$ accounts; extra savings overrides. Credited mid-year: contribution grows by `(1+r)^0.5`.
7. **Growth & fees:** per account, `r_acct = Σ_c w_c,y · r_c,y − ER_y` (weights are target weights because of step 8). `B_end = (B_start − W)·(1+r) + C·(1+r)^0.5`.
8. **Rebalance** each account to target weights at year end (implicit in step 7: fixed-weight portfolio).
9. **Vesting/ESOP:** vested% at year end from service years; unvested balance is tracked and forfeited if the person separates before 100%. Diversification moves value from CompanyStock to the account's non-company target mix at the statutory ages if enabled. At retirement: roll to IRA or start 5 equal installments to taxable.
10. **Record** nominal balances per account, total, income by source, taxes, healthcare, spending, shortfall; real = nominal / CPI_y.

Deterministic, historical and MC all call the same `simulatePath(input, returnsProvider)`.

### 5.3 Returns per method
- **Deterministic:** constant nominal returns from the chosen preset table (editable per class). Inflation = `inflationPct`.
- **Historical backtest:** for every start year `s` in the data, year `t` uses actual year `s+t`. Horizon (~60–70 yrs) exceeds most windows ⇒ **wrap circularly** to 1928 after the last year; UI shows the count of windows that needed no wrap. Reports best/worst/median by end balance and by success.
- **Monte Carlo:** each sim draws whole historical **years** (all asset classes + CPI together, preserving cross-correlations) with replacement, seeded `sfc32(seed)`. `bootstrapBlockYears` default 1 (your spec); setting 2–10 uses circular blocks to retain inflation/returns persistence — explained in registry. ≥5,000 sims.
- **Asset-class proxies** (documented in registry & README):

| Class | Series | Notes |
|---|---|---|
| US large cap | S&P 500 TR (Damodaran) | |
| US small cap | French size portfolio (bottom-quintile VW) | see §11 Q2 |
| Intl developed | Free public intl series from first available year | earlier years proxy = US large cap, flagged `proxied` |
| Emerging mkts | = Intl developed series | no free long EM history; stated limitation |
| US bonds | 50% 10-yr Treasury + 50% Baa corporate | rough aggregate-bond proxy |
| TIPS | 3-month T-bill | inflation-tracking short real yield; TIPS history only from 1997 |
| Cash / stable value | 3-month T-bill | |
| Target-date | glide-path mix of the above | |
| Company stock | `fixedRate`: user growth %. `smallCapShifted` (default for MC/historical): small-cap year return − small-cap mean + user growth % (keeps volatility/correlation, mean = your assumption) | single-stock risk is *higher* than small-cap; disclosed |

Expense ratios subtract from every method. Fund historical returns are display-only (Accounts → holding → "vs benchmark").

### 5.4 Target-date glide path (default, editable)
Equity % by years-to-target: `≥25 → 90%`, `0 → 50%`, `−7 (7 yrs after) → 30%`, flat after; linear between points. Equity split 60% US large / 40% intl; bond part split 80% US bonds / 20% TIPS (rising to 30% TIPS at target), 5% cash after target. Labeled "generic industry-typical approximation, not your fund's exact path".

### 5.5 Withdrawal strategies
- **Fixed real:** `spending_y = goalToday × CPI_y`.
- **% of portfolio:** `spending_y = pct × portfolio at start of y` (default 4%).
- **Guardrails (Guyton-Klinger-lite), defaults editable:** `WR0 = spending_1 / portfolio_1`. Each later year: proposed = last spending × (CPI growth), skipping the inflation raise after a negative-return year if `skipInflationAfterLossYear`. `WR = proposed / portfolio`. If `WR > WR0 × 1.20` → cut 10%; if `WR < WR0 × 0.80` → raise 10%. Clamp to `[floorPctOfGoal=75%, ceiling none] × goal × CPI_y`. Cuts disabled in the last 15 years of the horizon.
- **Success definition:** a path succeeds if, every year through the horizon, (a) no shortfall occurs (all needs incl. healthcare & taxes paid) and (b) for %/guardrails, real spending ≥ `failureFloorPctOfGoal` (default 75%) of goal. Horizon = year the younger spouse reaches `horizonAge` (default 95). Both spouses assumed alive throughout (v1 limitation; survivor modeling = later item).
- **Depletion age:** first year total liquid balance hits 0 → Me's age; reported at 10th percentile & worst historical.

### 5.6 Taxes (simple effective rates)
`t_ord = fed + state`. Pre-tax withdrawal gross-up: `gross = net / (1 − t_ord)`. Taxable account: `gross = net / (1 − taxableGainFraction × ltcg)`. Roth/HSA-for-medical: 0. SS: `ssTaxablePct` (default 85%) × t_ord. Pension: `taxablePct` × t_ord. Optional 10% penalty if a non-Roth retirement account is tapped before 59½ (flag + warning; rule-of-55/457 exceptions noted, not modeled).

### 5.7 Social Security, pension, healthcare, RMD, limits — rules
- **SS:** FRA by birth year (1960+ ⇒ 67). The FRA amount (= PIA) drives the curve using SSA factors: early −5/9% per month for first 36 months, −5/12% per month beyond; delayed +2/3% per month to 70. The statement's 62 and 70 values are shown as a cross-check (warn if >2% off). Benefits are in today's $ and COLA'd with CPI. Spousal: `max(0, 50% × spousePIA − ownPIA)` from the later of own claim / spouse's claim, reduced 25/36% per month (first 36) and 5/12% beyond if before own FRA; no delayed credits. **Why not linear interpolation:** linear between 62 and 67 misstates age 64 by ~2 percentage points.
- **Pension:** formula `FAC × years × multiplier%` = annual at start age; × (1 − survivorOptionReductionPct); COLA compounding from start.
- **Healthcare:** per person; retired & age < Medicare → pre-65; ≥ Medicare → B + D + supplement + OOP. All × HC_y. IRMAA not modeled (noted).
- **RMD age** (settings table): born 1951–1959 → 73; born 1960+ → 75. Uniform Lifetime Table (2022+) seeded (73: 26.5, 74: 25.5, 75: 24.6 … 95: 8.9 …) — SEED, verify. Roth IRA and (from 2024) Roth 401(k) have no RMDs.
- **IRS limits table (SEED — verify at irs.gov):**

| Year | 402(g) | Catch-up 50+ | Super 60–63 | 415(c) | 401(a)(17) | IRA | IRA 50+ | HSA self/family | HSA 55+ |
|---|---|---|---|---|---|---|---|---|---|
| 2025 | 23,500 | 7,500 | 11,250 | 70,000 | 350,000 | 7,000 | 1,000 | 4,300 / 8,550 | 1,000 |
| 2026 | 24,500 | 8,000 | 11,250 | 72,000 | 360,000 | 7,500 | 1,100 | 4,400 / 8,750 | 1,000 |

  Super catch-up replaces (not adds to) the 50+ catch-up in the years you turn 60–63. From 2026, catch-ups for prior-year FICA wages > $150,000 (SEED) must be Roth — modeled by routing catch-up to Roth treatment when flagged. Same 402(g) limit is shared across a person's 401k/403b; 457(b) has its own separate limit (the `403b_457` type carries a `sharesLimitWith` flag).
- **Medicare seeds (verify at medicare.gov):** Part B 2026 standard $202.90/mo; Part D, Medigap/Advantage: no default — user enters plan quotes (UI shows typical ranges as hints).

### 5.8 Real vs nominal
Engine stores nominal + per-path CPI index; UI toggle divides by CPI_y (path-specific in MC/historical). Inputs labelled "today's $" are always entered in plan-start dollars.

### 5.9 Sustainable monthly income (today's $)
Headline: **bisection** on `spendingGoalToday` (fixed-real strategy) so MC success = `targetSuccessPct` (default 90%), using **common random numbers** (same seed ⇒ same year sequences ⇒ success is monotone in spending), 1,000 sims, ≤14 iterations, tolerance $25/mo. Secondary: deterministic spending that depletes exactly at horizon (also bisection). Computed lazily after the main run.

### 5.10 Outputs (`RunResult`)
`successPct`, `balanceAtRetirement {p10..p90}` (at the later spouse's retirement), `sustainableMonthlyToday`, `depletionAge {p10, worstHistorical}`, `fan: {years, p10,p25,p50,p75,p90}` (Float64Array), `incomeBySource` (median path / deterministic), `historical: {start, success, endBalance}[]` + best/worst/median, `warnings[]` (early-withdrawal penalty risk, limit capping, proxied data years, wraps).

### 5.11 Performance budget
5,000 sims × ≤75 yrs × ~10 accounts × ≤9 classes ≈ 34M multiply-adds → target **< 400 ms** in worker on a recent iPhone, hard budget 1 s. Techniques: pre-resolve per-account weight/fee tables (`Float64Array`), market data as one `Float64Array[years × series]`, per-sim year indices `Uint16Array`, no per-year object allocation, percentiles via per-year `Float64Array` + `sort` once at end. Benchmark test in `tests/engine/perf.test.ts` (logs, non-failing in CI; asserts < 3 s in Node).

### 5.12 Tests written FIRST (hand-calculable)
1. 5% compound: $100,000, no flows, 10 yrs deterministic → $162,889.46.
2. Mid-year contribution: $10,000 at 5%, 1 yr → $10,246.95.
3. Expense ratio: 7% − 0.5% on $100,000, 1 yr → $106,500.
4. Match tiers: salary $100k, deferral 6%, [100% of 0–4, 50% of 4–6] → $5,000; deferral 3% → $3,000; deferral 10% → $5,000.
5. 402(g) cap: salary $500k, 10% → capped at limit; age 55 + catch-up; age 61 super catch-up replaces catch-up; age 64 back to regular.
6. 401(a)(17): match computed on capped comp.
7. Vesting: 7-yr graded [3→20,4→40,5→60,6→80,7→100]: 2.99 yrs → 0%, 3.0 → 20%, 5.5 → 60%, 7 → 100%; 8-yr graded 12.5%/yr: 3.0 yrs → 37.5%; cliff schedule [3→100] at 2.99 → 0%, 3.0 → 100%; unvested forfeited on separation.
8. RMD: born 1959 → first RMD year age 73; born 1960 → 75; $265,000 at age 73 → $10,000.
9. Inflation: $5,000/mo today at 3% for 10 yrs → $6,719.58 nominal; real display returns 5,000.
10. SS: FRA 67, PIA $2,000: claim 62 → $1,400; 64 → $1,600; 70 → $2,480. Spousal at FRA with own PIA $600 vs spouse PIA $2,000 → $400.
11. Pension formula: $80,000 × 25 × 2% = $40,000/yr; 10% survivor reduction → $36,000; 2% COLA yr 2 → $36,720.
12. Tax gross-up: net $30,000 from pre-tax at 20% → $37,500 gross.
13. Withdrawal order: taxable drained before pre-tax; Roth last; RMD forced even if taxable has funds.
14. Guardrails: WR0 4%, portfolio drop pushes WR to 5% (>4.8%) → 10% cut; floor respected.
15. Depletion: $100k, 0% return, $25k/yr real 0% inflation → balance 0 after the year-4 withdrawal, shortfall from year 5, success=false at horizon 10.
16. PRNG/MC determinism: same seed ⇒ identical percentiles; different seed ⇒ different; bootstrap draws all series from the same year.
17. Historical: start 1929 window uses 1929 returns in year 1; wrap after last year.
18. Glide path: 25 yrs to target → 90% equity; 12.5 → 70%; target → 50%; +7 → 30%.
19. Healthcare: retire at 62 → pre-65 costs 3 yrs then Medicare; HC inflation separate from CPI.
20. Sustainable income: deterministic zero-return case equals `balance / years` (closed form).

---

## 6. Worker protocol (`src/worker/protocol.ts`)

```ts
type ToWorker =
  | { type: 'run'; runId: number; input: PlanInput; method: ReturnMethod; sims: number; seed: number;
      want: { sustainable: boolean; historicalDetail: boolean } }
  | { type: 'cancel'; runId: number };
type FromWorker =
  | { type: 'progress'; runId: number; done: number; total: number; partial?: RunResultLite }
  | { type: 'result'; runId: number; result: RunResult }       // typed arrays transferred
  | { type: 'sustainable'; runId: number; monthlyToday: number }
  | { type: 'error'; runId: number; message: string };
```
- Client keeps `latestRunId`; ignores messages with older IDs. Worker processes MC in chunks of 250 sims, yielding via `MessageChannel` between chunks; a newer `run` or `cancel` aborts the current one. Fallback: if a stale run hasn't yielded within 2 s, `terminate()` and respawn.
- **While dragging** (slider `input`): debounce 120 ms, run deterministic + MC with `previewSimCount` (500). **On release** (`change`): full `simCount` (5,000) + sustainable income. UI marks preview numbers with "≈".
- Scenario compare: runs baseline + up to 3 scenarios sequentially with the same seed (common random numbers ⇒ Δ reflects the change, not noise). "+1% contribution buys me?" = baseline vs baseline with `employeePct+1` for the selected account: Δ success, Δ balance at retirement, Δ sustainable monthly income.

---

## 7. PWA / offline (iPhone-first)

- `vite.config.ts`: `base: './'`, VitePWA `registerType: 'prompt'`, manifest `{ id:'./', name:'Retirement Planner', short_name:'Retirement', start_url:'./', scope:'./', display:'standalone', orientation:'portrait', theme/background dark }`, icons 192/512/maskable-512. `workbox.globPatterns` incl. `json` (market data is bundled into JS anyway), `navigateFallback: 'index.html'`, `runtimeCaching: []`, `cleanupOutdatedCaches`.
- `index.html`: `apple-touch-icon` 180×180, `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style=black-translucent`, `viewport-fit=cover` + safe-area insets for the bottom tab bar.
- iOS splash: generate `apple-touch-startup-image` PNGs for current iPhone sizes via `scripts/make-icons.mjs` (dev-only, outputs committed; ~6 sizes). If too fiddly: plain dark background color (acceptable fallback).
- Update flow: "New version available — Reload" toast (as in chess app); never auto-reload mid-edit.
- Fonts: system font stack (no web fonts).
- **Verify offline:** (1) `npm run build && npm run preview`, Chrome DevTools → Application → Service Workers → Offline, reload every tab; (2) iPhone: install from Safari, open once, enable airplane mode, force-quit, reopen, run a 5,000-sim MC, add/edit an account, export a backup. (3) DevTools Network panel shows zero requests after load. Documented as a QA checklist in README.

---

## 8. Privacy guardrails

- Repo ships only: market data, **empty** templates (names only, no numbers), and a clearly fake demo household ("Alex & Sam Example", round numbers, `demo: true`) loaded only on explicit "Load demo".
- `.gitignore`: `*.retirement-backup.json`, `*.retirement-backup*.json`, `retirement-backup-*.json`, `local/`.
- Export filename: `YYYY-MM-DD.retirement-backup.json` (matches ignore pattern).
- `scripts/check-privacy.mjs` (run in CI and as a vitest test): fails if any committed file under `src/`, `public/`, `data/` (except `data/market/`) contains: a backup envelope (`"app":"retirement-planner"` with `data`), SSN-like `\d{3}-\d{2}-\d{4}`, account-number-like 8+ digit runs, emails, or template accounts with non-zero balances; and that demo data is flagged `demo: true`.
- CSP meta (production build only, injected via a tiny Vite `transformIndexHtml` plugin so dev HMR still works):
  `default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'` + `<meta name="referrer" content="no-referrer">`.
- No analytics, no external fonts/CDNs. Fund "historical returns" are typed in manually by the user — never fetched.
- **Passcode lock = privacy screen, not encryption.** PBKDF2-SHA256 (WebCrypto, 210k iterations, random salt) hash in `meta`; locks on launch/after 5 min in background. Anyone with device access + dev tools can read IDB. **Later item:** optional encryption-at-rest (AES-GCM, key derived from passcode; forgotten passcode = data loss unless a backup exists).
- Backup: `navigator.share({ files:[File] })` when `navigator.canShare({files})` (iOS share sheet → Files/AirDrop), else `<a download>`. Import validates envelope, migrates, shows a diff summary, then replaces all data (single IDB transaction). Reminder banner if `lastExportAt` > 30 days (dismiss = snooze 7 days).

---

## 9. Subagent work breakdown

Contracts are frozen first in commit 2 (`src/engine/types.ts`, `src/model/schema.ts`, `src/worker/protocol.ts`, `data/market/returns.schema`). After that, agents only edit their own folders.

| Agent | Owns | Inputs | Delivers (contract) |
|---|---|---|---|
| **A. Market Data** | `data/market/**`, `scripts/build-market-data.mjs`, `src/engine/market.ts`, `tests/data/**` | §5.3, §11 Q2 decision | `returns.json`: `{ source: {name,url,retrievedOn,licenseNote}[], firstYear, lastYear, series: Record<SeriesId, (number\|null)[]>, proxied: Record<SeriesId, number[]> }` (decimals, annual, nominal). `SeriesId = 'sp500'\|'smallCap'\|'intl'\|'tbill'\|'tbond10'\|'baa'\|'cpi'`. `export function loadMarket(): MarketData` → `{years: Int16Array; matrix: Float64Array /*year-major, series-minor*/; seriesIndex}`; `export function classReturn(m, yearIdx, cls): number` applying proxy table. Validation: contiguous 1928→last full year, no nulls after proxying, spot checks 1931 (S&P ≈ −43.8%), 2008 (S&P ≈ −36.6%, T-bond ≈ +20%), 2022 (S&P ≈ −18.0%, T-bond ≈ −17.8%, CPI ≈ 6.5%), all within tolerance of the source file. |
| **B. Financial Engine** | `src/engine/**` (except market.ts), `src/model/buildPlanInput.ts`, `overrides.ts`, `tests/engine/**`, `tests/model/**` | types.ts; uses a stub `loadMarket` with fixture data until A lands | `runDeterministic(input): RunResult`; `runHistorical(input, market): RunResult`; `runMonteCarlo(input, market, {sims, seed, onChunk?, shouldAbort?}): RunResult`; `sustainableIncome(input, market, opts): number`; `buildPlanInput(snapshot: StoreSnapshot, scenario?: Scenario): PlanInput`. Tests §5.12 first, red → green. |
| **C. Storage & PWA** | `src/storage/**`, `src/worker/**`, `vite.config.ts`, `index.html`, `public/**`, `scripts/make-icons.mjs`, `scripts/check-privacy.mjs`, `.github/workflows/deploy.yml`, `tests/storage/**` | schema.ts, protocol.ts | `openDb(name?)`, `repo.*` CRUD (`listAccounts`, `putAccount`, `archiveAccount`, `getAssumptions`, …), `loadStoreSnapshot(): Promise<StoreSnapshot>`, `exportBackup(): Promise<ExportFile>`, `shareOrDownload(file)`, `importBackup(json): Promise<ImportSummary>`, `migrateData`, `EngineClient { run(req): AsyncIterable<FromWorker>; cancel() }`, lock API. |
| **D. UI** | `src/ui/**`, `src/main.tsx`, `src/model/assumptionsRegistry.ts` (content co-owned with B) | All contracts; mocks `EngineClient` with canned `RunResult` until B+C land | Six screens, components, dark mode, AssumptionChip → sheet with explanation + source. |
| **E. QA (independent)** | `tests/qa/**` only | PLAN.md §5 + public function signatures, **not** engine source | Black-box property tests (monotonicity: more contribution ⇒ ≥ balance; higher spending ⇒ ≤ success; real ≤ nominal when inflation > 0; 0% everything ⇒ closed form), golden-scenario cross-checks computed independently (spreadsheet-style), backup round-trip, offline checklist run, iPhone-viewport screenshots, privacy scan. Files bugs back to owner agents. |

Parallelism: after commit 2, **A, B, C, D run in parallel**; E starts when B exposes signatures (can write tests against the contract immediately, runs them when B lands). Integration (wiring UI → client → worker → engine) is done by D after B+C merge. Single integrator (you/me) merges in commit-plan order.

---

## 10. Commit plan

1. Add architecture plan (this file).
2. Scaffold project (package.json, vite/ts/vitest config, empty app shell) + frozen contracts (`engine/types.ts`, `model/schema.ts`, `worker/protocol.ts`).
3. Market data: raw sources + SOURCES.md, build script, `returns.json`, validation tests.
4. Engine tests first (failing): §5.12 cases.
5. Engine core: rng, returns, glide path, contributions/limits, vesting, simulate loop, deterministic run → tests 1–9, 18 green.
6. Engine income/decumulation: SS, pension, healthcare, RMD, taxes, withdrawals, guardrails → remaining tests green.
7. Engine historical + Monte Carlo + summarize + sustainable income + perf test.
8. Model: defaults (templates, seed assumptions, demo), buildPlanInput, overrides, assumptions registry.
9. Storage: IDB, repo CRUD, migrations, backup export/import, tests.
10. Worker + client (run IDs, chunking, cancel, preview).
11. UI shell: tab bar, theme/dark mode, Settings (assumptions, IRS table, taxes, export/import/reset, disclaimer).
12. UI: Accounts (CRUD, holdings, match tiers, ESOP, templates, archive) + Income streams.
13. UI: Dashboard + Income chart (uPlot fan + stacked income).
14. UI: What-If (sliders, scenarios, compare, +1% quick view).
15. UI: History (snapshots, actual vs projected), backup reminder, passcode lock.
16. PWA: manifest, icons, splash, CSP plugin, update prompt.
17. Privacy guard script + .gitignore + CI wiring; deploy.yml.
18. QA test suite + fixes.
19. README (deploy, install on iPhone, refresh market data, backup/restore, data sources & licences).

---

## 11. Decisions (approved 2026-12-02)

| # | Question | Decision |
|---|---|---|
| Q1 | Repo placement | **Separate public repo** `retirement-planner` (§2). |
| Q2 | Small-cap & international data (not in Damodaran; MSCI EAFE is licensed) | **Kenneth French Data Library** for small cap (size portfolios, bottom quintile VW, 1928→) and international developed (earliest available year; Agent A verifies). Earlier intl years proxied by US large cap, flagged; `bootstrapEra: 'fullDataOnly'` option. |
| Q3 | ESOP vesting | **Updated by user: fully vested after 7 years; first year of participation is 2026; share price entered later.** Default template: classic 7-yr graded (3 yrs → 20%, +20%/yr, 7 yrs → 100%), fully editable — user to confirm the shape (graded vs cliff) in the plan's SPD. Optional `shares`/`sharePrice` fields on EsopSettings. |
| Q4 | Death of one spouse | **Not modeled in v1**; both alive to horizon (95 for the younger spouse). Later item. |
| Q5 | State plan "refund of contributions" destination | **User picks**: roll to Traditional IRA (untaxed) or Taxable (taxed at effective rate). |
| Q6 | Taxes | **Effective rates in v1**; brackets later. |
| Q7 | Sustainable-income success target | **90%**, editable. |
| Q8 | Encryption at rest | **Later**; v1 passcode is a labeled privacy screen. |

---

*Disclaimer text (UI):* "Educational planning estimates, not financial, tax or legal advice. Results depend on assumptions you can view and change. Verify IRS, SSA and Medicare figures with official sources."
