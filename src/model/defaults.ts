// Seed defaults, empty templates and an obviously FAKE demo household.
// No real personal data may ever appear in this file (the repo is public).
// Every number marked SEED must be verified by the user against the cited official source.

import {
  SCHEMA_VERSION,
  type Account, type Assumptions, type HealthcareSettings, type Household, type IncomeStream, type ISODate,
  type IrsLimitsRow, type Person, type PersonId, type ReturnTable, type StoreSnapshot, type VestingSchedule,
} from './schema';

// ---------------------------------------------------------------- assumptions

/*
 * Nominal %/yr return presets per base asset class.
 * "moderate" ≈ long-run US history (1928→, Damodaran / French data: S&P 500 ≈ 10% arithmetic, ≈ 9.8% CAGR;
 * small cap ≈ 11–12% CAGR; 10-yr Treasury ≈ 4.6%; Baa ≈ 6.9%; T-bill ≈ 3.3%) minus a haircut of roughly
 * 2.5–4 points for today's higher valuations and lower starting yields, in line with published 10–20 yr
 * capital-market assumptions (Vanguard, BlackRock, JPMorgan LTCMA ranges 2024–2026).
 * "conservative" ≈ moderate − 1.5 (equities) / − 1 (bonds); "optimistic" ≈ moderate + 1.5 / + 0.5.
 * These are geometric (compound) expectations; they are applied as constant annual returns in the
 * deterministic method only. Historical and Monte Carlo methods use the actual series.
 */
const MODERATE: ReturnTable = { usLarge: 7, usSmall: 7.5, intlDev: 7, em: 7.5, usBonds: 4.5, tips: 4, cash: 3 };
const CONSERVATIVE: ReturnTable = { usLarge: 5.5, usSmall: 6, intlDev: 5.5, em: 6, usBonds: 3.5, tips: 3.25, cash: 2.5 };
const OPTIMISTIC: ReturnTable = { usLarge: 8.5, usSmall: 9, intlDev: 8.5, em: 9, usBonds: 5, tips: 4.5, cash: 3.5 };

/** IRS limits — SEED, verify at irs.gov (Notice 2024-80 for 2025, Notice 2025-67 for 2026). */
export function defaultIrsLimits(): IrsLimitsRow[] {
  return [
    {
      year: 2025, deferral402g: 23_500, catchUp50: 7_500, superCatchUp60to63: 11_250, annualAdditions415c: 70_000,
      compLimit401a17: 350_000, iraLimit: 7_000, iraCatchUp50: 1_000, hsaSelf: 4_300, hsaFamily: 8_550, hsaCatchUp55: 1_000,
      rothCatchUpWageThreshold: 145_000, verified: false,
    },
    {
      year: 2026, deferral402g: 24_500, catchUp50: 8_000, superCatchUp60to63: 11_250, annualAdditions415c: 72_000,
      compLimit401a17: 360_000, iraLimit: 7_500, iraCatchUp50: 1_100, hsaSelf: 4_400, hsaFamily: 8_750, hsaCatchUp55: 1_000,
      rothCatchUpWageThreshold: 150_000, verified: false,
    },
  ];
}

/**
 * IRS Uniform Lifetime Table (Treas. Reg. §1.401(a)(9)-9(c), effective for distribution years 2022+).
 * SEED — verify at irs.gov (Publication 590-B, Appendix B, Table III). Age 120 = "120 and over".
 */
export const UNIFORM_LIFETIME_TABLE: Record<number, number> = {
  72: 27.4, 73: 26.5, 74: 25.5, 75: 24.6, 76: 23.7, 77: 22.9, 78: 22.0, 79: 21.1, 80: 20.2,
  81: 19.4, 82: 18.5, 83: 17.7, 84: 16.8, 85: 16.0, 86: 15.2, 87: 14.4, 88: 13.7, 89: 12.9, 90: 12.2,
  91: 11.5, 92: 10.8, 93: 10.1, 94: 9.5, 95: 8.9, 96: 8.4, 97: 7.8, 98: 7.3, 99: 6.8, 100: 6.4,
  101: 6.0, 102: 5.6, 103: 5.2, 104: 4.9, 105: 4.6, 106: 4.3, 107: 4.1, 108: 3.9, 109: 3.7, 110: 3.5,
  111: 3.4, 112: 3.3, 113: 3.1, 114: 3.0, 115: 2.9, 116: 2.8, 117: 2.7, 118: 2.5, 119: 2.3, 120: 2.0,
};

export function defaultAssumptions(): Assumptions {
  return {
    id: 'assumptions',
    method: 'monteCarlo',
    preset: 'moderate',
    presets: { conservative: { ...CONSERVATIVE }, moderate: { ...MODERATE }, optimistic: { ...OPTIMISTIC }, custom: { ...MODERATE } },
    inflationPct: 2.5,            // ≈ Fed 2% target + a margin; CPI-U 1928→ averaged ≈ 3%
    glidePath: {
      points: [{ yearsToTarget: 25, equityPct: 90 }, { yearsToTarget: 0, equityPct: 50 }, { yearsToTarget: -7, equityPct: 30 }],
      intlShareOfEquityPct: 40,
      tipsShareOfBondsPct: 20,
      cashShareAtEndPct: 5,
    },
    taxes: {
      federalEffectivePct: 12,     // effective (average) rate, not marginal — user should set from last return
      stateEffectivePct: 4,
      ltcgPct: 15,
      taxableGainFraction: 0.5,
      ssTaxablePct: 85,
      earlyWithdrawalPenalty: true,
    },
    rmd: {
      // SECURE 2.0: born ≤1950 → 72 (all such people have already started); 1951–1959 → 73; 1960+ → 75.
      startAgeByBirthYear: [
        { from: 1900, to: 1950, age: 72 },
        { from: 1951, to: 1959, age: 73 },
        { from: 1960, to: 2100, age: 75 },
      ],
      uniformTable: { ...UNIFORM_LIFETIME_TABLE },
    },
    irsLimits: defaultIrsLimits(),
    limitsBeyondTable: 'growWithInflation',
    spendingGoalMonthlyToday: 0, // user fills in
    withdrawal: {
      strategy: 'fixedReal',
      pctOfPortfolio: 4,
      guardrails: {
        upperPct: 20, lowerPct: 20, adjustPct: 10, skipInflationAfterLossYear: true,
        floorPctOfGoal: 75, disableLastYears: 15,
      },
      order: ['taxable', 'pretax', 'roth'],
      failureFloorPctOfGoal: 75,
    },
    horizonAge: 95,
    targetSuccessPct: 90,
    simCount: 5000,
    previewSimCount: 500,
    seed: 42,
    bootstrapBlockYears: 1,
    bootstrapEra: 'all',
    displayMode: 'real',
    rebalance: 'annual',
  };
}

// ---------------------------------------------------------------- healthcare

export function defaultHealthcare(): HealthcareSettings {
  return {
    id: 'healthcare',
    // Pre-Medicare (ACA / COBRA) premium varies hugely by state, age and subsidy: user enters a quote.
    pre65: { monthlyPremiumToday: 0, annualOopToday: 0 },
    post65: {
      partBMonthlyToday: 202.9,     // SEED: 2026 standard Part B premium (CMS) — verify at medicare.gov
      partDMonthlyToday: 0,         // no default: plan-specific; user enters a quote
      supplement: 'medigap',
      supplementMonthlyToday: 0,    // no default: Medigap / Advantage premiums vary by plan and state
      annualOopToday: 0,
    },
    healthcareInflationPct: 5.0,    // medical cost trend; historically ~1.5–2 pts above CPI
  };
}

// ---------------------------------------------------------------- household (placeholders only)

function placeholderPerson(id: PersonId): Person {
  return {
    id, displayName: id === 'me' ? 'Me' : 'Wife',
    birthYear: 1970, birthMonth: 1, // placeholder — user fills in
    retirementAge: 65, salary: 0, salaryGrowthPct: 3, medicareAge: 65,
  };
}

export function defaultHousehold(): Household {
  return { id: 'household', people: { me: placeholderPerson('me'), wife: placeholderPerson('wife') } };
}

// ---------------------------------------------------------------- accounts

/** Classic 7-year graded ESOP schedule (20%/yr from year 3). Check your plan's SPD. */
export function sevenYearGraded(serviceStart: ISODate): VestingSchedule {
  return {
    serviceStart,
    steps: [
      { years: 3, vestedPct: 20 }, { years: 4, vestedPct: 40 }, { years: 5, vestedPct: 60 },
      { years: 6, vestedPct: 80 }, { years: 7, vestedPct: 100 },
    ],
  };
}

const iso = (nowISO: string): ISODate => nowISO.slice(0, 10);

/** Exactly five empty templates (balance 0, isTemplate). Names only — no numbers. */
export function templateAccounts(nowISO: string): Account[] {
  const d = iso(nowISO);
  const base = { balance: 0, balanceAsOf: d, holdings: [], isTemplate: true, archived: false, createdAt: d, updatedAt: d };
  return [
    {
      // Member contributions to a defined-benefit plan: by default the pension option is assumed, so the balance
      // funds the linked pension and is not projected separately (see compile.ts isPensionMode).
      ...base, id: 'tpl-state', name: 'Wife — MPSERS (MIP)', owner: 'wife', type: 'state_dc', taxTreatment: 'pretax',
      stateChoice: 'pension', linkedPensionId: 'pension-wife',
      notes: 'Michigan Public School Employees Retirement System — Member Investment Plan (Graded contribution tier; confirmed). Balance = member contributions; check the balance and other plan details in miAccount / ORS.',
    },
    { ...base, id: 'tpl-schwab-me', name: 'Schwab — Me', owner: 'me', type: 'taxable', taxTreatment: 'taxable' },
    { ...base, id: 'tpl-schwab-wife', name: 'Schwab — Wife', owner: 'wife', type: 'taxable', taxTreatment: 'taxable' },
    {
      ...base, id: 'tpl-esop', name: 'ESOP', owner: 'me', type: 'esop', taxTreatment: 'pretax',
      holdings: [{ id: 'tpl-esop-co', name: 'Company stock', pctOfAccount: 100, expenseRatioPct: 0, assetClass: 'companyStock' }],
      esop: {
        vesting: sevenYearGraded(d),
        companyGrowthPct: 6,
        riskModel: 'smallCapShifted',
        diversify: 'statutory55',
        distribution: 'rollToIraAtRetirement',
      },
    },
    {
      ...base, id: 'tpl-401k', name: '401(k)', owner: 'me', type: '401k', taxTreatment: 'pretax',
      contributions: {
        employee: { mode: 'pctSalary', pct: 0 }, catchUpEnabled: true, employerMatch: [],
        annualIncreasePct: 0, stopAtRetirementOf: 'me',
      },
    },
  ];
}

// ---------------------------------------------------------------- income

export function defaultIncomeStreams(): IncomeStream[] {
  return [
    { kind: 'socialSecurity', id: 'ss-me', owner: 'me', monthlyAt62Today: 0, monthlyAtFraToday: 0, monthlyAt70Today: 0, claimAge: 67, spousalEnabled: true },
    { kind: 'socialSecurity', id: 'ss-wife', owner: 'wife', monthlyAt62Today: 0, monthlyAtFraToday: 0, monthlyAt70Today: 0, claimAge: 67, spousalEnabled: true },
    {
      // MPSERS Member Investment Plan (Graded tier) defaults. Confirmed by the user: plan tier, 1.5% × best-3-year
      // final average compensation × years. VERIFY: 3% simple COLA timing, eligibility ages, survivor reductions
      // (assumptions registry entry 'mpsersMip'). Final average compensation and years are left at 0 for the user.
      kind: 'pension', id: 'pension-wife', owner: 'wife', name: 'Wife — MPSERS pension (MIP)', startAge: 60,
      method: { kind: 'formula', finalAvgComp: 0, years: 0, multiplierPct: 1.5 },
      colaPct: 3, colaType: 'simple', colaStartsAfterYears: 1, survivorOptionReductionPct: 0, taxablePct: 100,
      planNote: 'MPSERS MIP, Graded tier (confirmed): pension = 1.5% × final average compensation (average of best 3 years) × years of service; a refund of contributions forfeits the pension. VERIFY with ORS / annual statement: 3% non-compounding increase each October after a full year of retirement; normal retirement commonly age 60 with 10 years or any age with 30 years; survivor options reduce the benefit.',
    },
  ];
}

// ---------------------------------------------------------------- stores

export function emptyStore(nowISO: string): StoreSnapshot {
  const d = iso(nowISO);
  return {
    household: defaultHousehold(),
    accounts: templateAccounts(nowISO),
    incomeStreams: defaultIncomeStreams(),
    healthcare: defaultHealthcare(),
    assumptions: defaultAssumptions(),
    scenarios: [],
    snapshots: [],
    meta: { id: 'meta', schemaVersion: SCHEMA_VERSION, createdAt: d, onboardingDone: false, marketDataVersion: '' },
  };
}

/**
 * Obviously FAKE demo household ("Alex Example" / "Sam Example", round numbers, demo: true),
 * loaded only on an explicit "Load demo". For UI development and QA.
 */
export function demoStore(nowISO = '2026-01-01'): StoreSnapshot {
  const d = iso(nowISO);
  const y = Number(d.slice(0, 4));
  const meta = { archived: false, createdAt: d, updatedAt: d, balanceAsOf: d };
  const h = (id: string, name: string, pct: number, er: number, assetClass: Account['holdings'][number]['assetClass'], targetYear?: number) =>
    ({ id, name, pctOfAccount: pct, expenseRatioPct: er, assetClass, ...(targetYear ? { targetYear } : {}) });
  const store = emptyStore(nowISO);
  store.household = {
    id: 'household', demo: true,
    people: {
      me: { id: 'me', displayName: 'Alex Example', birthYear: 1975, birthMonth: 1, retirementAge: 65, salary: 100_000, salaryGrowthPct: 3, medicareAge: 65 },
      wife: { id: 'wife', displayName: 'Sam Example', birthYear: 1977, birthMonth: 1, retirementAge: 62, salary: 80_000, salaryGrowthPct: 3, medicareAge: 65 },
    },
  };
  store.accounts = [
    {
      ...meta, id: 'demo-401k', name: 'Demo 401(k)', owner: 'me', type: '401k', taxTreatment: 'pretax', balance: 300_000,
      holdings: [h('demo-401k-td', 'Target 2040 fund', 80, 0.1, 'targetDate', 2040), h('demo-401k-sc', 'Small-cap index', 20, 0.05, 'usSmall')],
      contributions: {
        employee: { mode: 'pctSalary', pct: 8 }, catchUpEnabled: true,
        employerMatch: [{ matchPct: 100, ofSalaryFromPct: 0, ofSalaryToPct: 4 }, { matchPct: 50, ofSalaryFromPct: 4, ofSalaryToPct: 6 }],
        annualIncreasePct: 0, stopAtRetirementOf: 'me',
      },
    },
    {
      ...meta, id: 'demo-esop', name: 'Demo ESOP', owner: 'me', type: 'esop', taxTreatment: 'pretax', balance: 50_000,
      holdings: [h('demo-esop-co', 'Company stock', 100, 0, 'companyStock')],
      contributions: { employee: { mode: 'none' }, catchUpEnabled: false, employerMatch: [], employerNonElectivePct: 5, annualIncreasePct: 0, stopAtRetirementOf: 'me' },
      esop: { vesting: sevenYearGraded(`${y - 4}-01-01`), companyGrowthPct: 6, riskModel: 'smallCapShifted', diversify: 'statutory55', distribution: 'rollToIraAtRetirement' },
    },
    {
      ...meta, id: 'demo-state', name: 'Demo state DC plan', owner: 'wife', type: 'state_dc', taxTreatment: 'pretax', balance: 100_000, stateChoice: 'dc',
      holdings: [h('demo-state-td', 'Target 2040 fund', 100, 0.15, 'targetDate', 2040)],
      contributions: { employee: { mode: 'pctSalary', pct: 6 }, catchUpEnabled: false, employerMatch: [], employerNonElectivePct: 5, annualIncreasePct: 0, stopAtRetirementOf: 'wife' },
    },
    {
      ...meta, id: 'demo-brokerage', name: 'Demo brokerage (joint)', owner: 'joint', type: 'taxable', taxTreatment: 'taxable', balance: 100_000,
      holdings: [h('demo-brk-us', 'US total market', 60, 0.03, 'usLarge'), h('demo-brk-intl', 'Intl index', 20, 0.05, 'intlDev'), h('demo-brk-bd', 'Bond index', 20, 0.03, 'usBonds')],
      contributions: { employee: { mode: 'fixed', amount: 500, per: 'month' }, catchUpEnabled: false, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: 'me' },
    },
    {
      ...meta, id: 'demo-roth', name: 'Demo Roth IRA', owner: 'wife', type: 'roth_ira', taxTreatment: 'roth', balance: 50_000,
      holdings: [h('demo-roth-us', 'US index', 100, 0.03, 'usLarge')],
      contributions: { employee: { mode: 'fixed', amount: 7_000, per: 'year' }, catchUpEnabled: true, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: 'wife' },
    },
    {
      ...meta, id: 'demo-hsa', name: 'Demo HSA', owner: 'me', type: 'hsa', taxTreatment: 'hsa', balance: 20_000,
      holdings: [h('demo-hsa-us', 'US index', 100, 0.05, 'usLarge')],
      contributions: { employee: { mode: 'fixed', amount: 4_000, per: 'year' }, catchUpEnabled: true, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: 'me' },
    },
  ];
  store.incomeStreams = [
    { kind: 'socialSecurity', id: 'ss-me', owner: 'me', monthlyAt62Today: 2_100, monthlyAtFraToday: 3_000, monthlyAt70Today: 3_720, claimAge: 67, spousalEnabled: true },
    { kind: 'socialSecurity', id: 'ss-wife', owner: 'wife', monthlyAt62Today: 1_400, monthlyAtFraToday: 2_000, monthlyAt70Today: 2_480, claimAge: 67, spousalEnabled: true },
    {
      kind: 'pension', id: 'pension-wife', owner: 'wife', name: 'Demo state pension', startAge: 62,
      method: { kind: 'estimate', monthlyAtStart: 1_000 }, colaPct: 1, survivorOptionReductionPct: 0, taxablePct: 100,
    },
  ];
  store.healthcare = {
    ...defaultHealthcare(),
    pre65: { monthlyPremiumToday: 1_000, annualOopToday: 3_000 },
    post65: { partBMonthlyToday: 202.9, partDMonthlyToday: 50, supplement: 'medigap', supplementMonthlyToday: 200, annualOopToday: 2_000 },
  };
  store.assumptions = { ...defaultAssumptions(), spendingGoalMonthlyToday: 7_000 };
  store.meta = { ...store.meta, onboardingDone: true, marketDataVersion: 'demo' };
  return store;
}
