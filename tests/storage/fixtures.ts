// Obviously fake data for storage tests. Round numbers only.
import type {
  Account, AppMeta, Assumptions, HealthcareSettings, Household, IncomeStream, Scenario, Snapshot, StoreSnapshot,
} from '../../src/model/schema';
import { SCHEMA_VERSION } from '../../src/model/schema';
import { openDb, type Db } from '../../src/storage/db';

let n = 0;
export const freshDb = (): Promise<Db> => openDb(`test-db-${Date.now()}-${++n}`);

export function makeAccount(id: string, over: Partial<Account> = {}): Account {
  return {
    id, name: `Account ${id}`, owner: 'me', type: '401k', taxTreatment: 'pretax',
    balance: 100_000, balanceAsOf: '2026-01-01', holdings: [
      { id: `${id}-h1`, name: 'Example Index Fund', pctOfAccount: 100, expenseRatioPct: 0.05, assetClass: 'usLarge' },
    ],
    archived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01', ...over,
  };
}

export function makeStore(over: Partial<StoreSnapshot> = {}): StoreSnapshot {
  const household: Household = {
    id: 'household', demo: true,
    people: {
      me: { id: 'me', displayName: 'Alex', birthYear: 1970, birthMonth: 1, retirementAge: 65, salary: 100_000, salaryGrowthPct: 3, medicareAge: 65 },
      wife: { id: 'wife', displayName: 'Sam', birthYear: 1972, birthMonth: 6, retirementAge: 62, salary: 50_000, salaryGrowthPct: 3, medicareAge: 65 },
    },
  };
  const healthcare: HealthcareSettings = {
    id: 'healthcare',
    pre65: { monthlyPremiumToday: 1000, annualOopToday: 2000 },
    post65: { partBMonthlyToday: 200, partDMonthlyToday: 50, supplement: 'medigap', supplementMonthlyToday: 200, annualOopToday: 1000 },
    healthcareInflationPct: 5,
  };
  // Storage doesn't interpret assumptions; a partial object is enough.
  const assumptions = { id: 'assumptions', method: 'monteCarlo', simCount: 5000, seed: 42 } as unknown as Assumptions;
  const meta: AppMeta = {
    id: 'meta', schemaVersion: SCHEMA_VERSION, createdAt: '2026-01-01', onboardingDone: true, marketDataVersion: 'test',
  };
  const incomeStreams: IncomeStream[] = [
    { kind: 'socialSecurity', id: 'ss-me', owner: 'me', monthlyAt62Today: 1400, monthlyAtFraToday: 2000, monthlyAt70Today: 2480, claimAge: 67, spousalEnabled: false },
    { kind: 'other', id: 'oth-1', owner: 'joint', name: 'Rental', monthlyToday: 500, startAge: 60, inflationAdjusted: true, taxablePct: 100 },
  ];
  const scenarios: Scenario[] = [{ id: 'sc-1', name: 'Retire early', createdAt: '2026-01-01', overrides: { spendingGoalMonthlyToday: 6000 } }];
  const snapshots: Snapshot[] = [
    { id: 's1', accountId: 'a1', date: '2026-01-01', balance: 90_000 },
    { id: 's2', accountId: 'a1', date: '2026-02-01', balance: 95_000 },
    { id: 's3', accountId: 'a2', date: '2026-02-15', balance: 10_000, note: 'bonus' },
  ];
  return {
    household, healthcare, assumptions, meta, incomeStreams, scenarios, snapshots,
    accounts: [makeAccount('a1'), makeAccount('a2', { owner: 'wife', type: 'roth_ira', taxTreatment: 'roth' })],
    ...over,
  };
}

/** Sort arrays by id so order-insensitive comparisons work. */
export function normalize(s: StoreSnapshot): StoreSnapshot {
  const by = <T extends { id: string }>(a: T[]) => [...a].sort((x, y) => x.id.localeCompare(y.id));
  return { ...s, accounts: by(s.accounts), incomeStreams: by(s.incomeStreams), scenarios: by(s.scenarios), snapshots: by(s.snapshots) };
}
