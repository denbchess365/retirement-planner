// Hand-built fixtures for engine tests. No real personal data, no returns.json.
import { loadMarket } from '../../src/engine/market';
import type { AccountPlan, MarketData, PlanInput, ReturnsFile, SeriesId } from '../../src/engine/types';
import { SERIES_IDS } from '../../src/engine/types';
import type { Assumptions, HealthcareSettings, Person, PersonId } from '../../src/model/schema';
import { defaultAssumptions } from '../../src/model/defaults';

export type YearRow = Partial<Record<SeriesId, number>>;

/** Build MarketData from explicit per-year rows (missing series = 0). */
export function fixtureMarket(firstYear: number, rows: YearRow[], proxied: Partial<Record<SeriesId, number[]>> = {}): MarketData {
  const n = rows.length;
  const series = {} as Record<SeriesId, number[]>;
  for (const id of SERIES_IDS) series[id] = rows.map((r) => r[id] ?? 0);
  const file: ReturnsFile = {
    sources: [{ name: 'fixture', url: 'about:blank', retrievedOn: '2026-01-01', licenseNote: 'test', series: [...SERIES_IDS] }],
    firstYear,
    lastYear: firstYear + n - 1,
    series,
    proxied,
    notes: [],
  };
  return loadMarket(file);
}

/** Deterministic pseudo-random synthetic market (roughly realistic means/vols), for perf + property tests. */
export function syntheticMarket(nYears = 98, seed = 7): MarketData {
  let s = seed >>> 0;
  const rnd = () => {
    // xorshift32
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  const gauss = () => {
    const u = Math.max(1e-12, rnd());
    const v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const rows: YearRow[] = [];
  for (let y = 0; y < nYears; y++) {
    const eq = gauss();
    const cpi = 0.03 + 0.03 * gauss();
    rows.push({
      sp500: 0.10 + 0.19 * eq,
      smallCap: 0.12 + 0.28 * (0.8 * eq + 0.6 * gauss()),
      intl: 0.08 + 0.2 * (0.7 * eq + 0.7 * gauss()),
      tbill: Math.max(0, 0.033 + 0.02 * gauss()),
      tbond10: 0.05 + 0.08 * gauss(),
      baa: 0.065 + 0.07 * gauss(),
      cpi,
    });
  }
  return fixtureMarket(1928, rows, { intl: [1928, 1929, 1930] });
}

export function person(id: PersonId, o: Partial<Person> = {}): Person {
  return {
    id,
    displayName: id === 'me' ? 'P1' : 'P2',
    birthYear: 1960,
    birthMonth: 1,
    retirementAge: 64,
    salary: 0,
    salaryGrowthPct: 0,
    medicareAge: 65,
    ...o,
  };
}

export function account(o: Partial<AccountPlan> & { id: string }): AccountPlan {
  return {
    name: o.id,
    owner: 'me',
    type: 'taxable',
    taxTreatment: 'taxable',
    balance: 0,
    balanceAsOf: '2024-01-01',
    holdings: [{ id: 'h1', name: 'US large', pctOfAccount: 100, expenseRatioPct: 0, assetClass: 'usLarge' }],
    ...o,
  };
}

/** Defaults, but with all returns/inflation/taxes/spending zeroed so tests can set only what they need. */
export function zeroAssumptions(o: Partial<Assumptions> = {}): Assumptions {
  const a = defaultAssumptions();
  const zero = { usLarge: 0, usSmall: 0, intlDev: 0, em: 0, usBonds: 0, tips: 0, cash: 0 };
  return {
    ...a,
    method: 'deterministic',
    preset: 'custom',
    presets: { ...a.presets, custom: { ...zero } },
    inflationPct: 0,
    taxes: { federalEffectivePct: 0, stateEffectivePct: 0, ltcgPct: 0, taxableGainFraction: 0, ssTaxablePct: 0, earlyWithdrawalPenalty: false },
    spendingGoalMonthlyToday: 0,
    horizonAge: 73,
    ...o,
  };
}

export function zeroHealthcare(): HealthcareSettings {
  return {
    id: 'healthcare',
    pre65: { monthlyPremiumToday: 0, annualOopToday: 0 },
    post65: { partBMonthlyToday: 0, partDMonthlyToday: 0, supplement: 'medigap', supplementMonthlyToday: 0, annualOopToday: 0 },
    healthcareInflationPct: 0,
  };
}

export interface InputOpts {
  me?: Partial<Person>;
  wife?: Partial<Person>;
  accounts?: AccountPlan[];
  incomeStreams?: PlanInput['incomeStreams'];
  healthcare?: HealthcareSettings;
  assumptions?: Partial<Assumptions>;
  returns?: Partial<Record<keyof Assumptions['presets']['custom'], number>>;
  startDate?: string;
}

/**
 * Default test household: both born Jan 1960, retired at 64 (= 2024-01-01 = plan start),
 * horizon age 73 ⇒ steps 2024..2033 (10 steps). Zero returns, inflation, taxes, spending.
 */
export function makeInput(o: InputOpts = {}): PlanInput {
  const a = zeroAssumptions(o.assumptions);
  if (o.returns) a.presets = { ...a.presets, custom: { ...a.presets.custom, ...o.returns } };
  return {
    startDate: o.startDate ?? '2024-01-01',
    household: { id: 'household', people: { me: person('me', o.me), wife: person('wife', o.wife) } },
    accounts: o.accounts ?? [],
    incomeStreams: o.incomeStreams ?? [],
    healthcare: o.healthcare ?? zeroHealthcare(),
    assumptions: a,
  };
}
