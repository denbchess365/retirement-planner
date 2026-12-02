import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { DATA_MIGRATIONS, MigrationError, migrateData, type DataMigration } from '../../src/model/migrations';
import { SCHEMA_VERSION } from '../../src/model/schema';
import { migrateStoredData, writeAllRaw } from '../../src/storage/db';
import { loadStoreSnapshot } from '../../src/storage/repo';
import { freshDb, makeStore } from './fixtures';

// A pretend "v0" format: accounts stored their balance as `bal` and meta had no onboardingDone.
const fakeSteps: Record<number, DataMigration> = {
  0: (d) => ({
    ...d,
    accounts: (d.accounts as Record<string, unknown>[]).map(({ bal, ...rest }) => ({ ...rest, balance: bal })),
    meta: { onboardingDone: false, ...(d.meta as object) },
  }),
};

describe('migrateData', () => {
  it('v1 data at the current version is returned unchanged (deep copy)', () => {
    const store = makeStore();
    const out = migrateData(store, SCHEMA_VERSION);
    expect(out).toEqual(store);
    expect(out).not.toBe(store);
    expect(SCHEMA_VERSION).toBe(1);
    expect(Object.keys(DATA_MIGRATIONS)).toEqual([]);
  });

  it('runs steps in order (fake v0 -> v1) without mutating the input', () => {
    const v0 = { accounts: [{ id: 'a1', bal: 5 }], meta: { id: 'meta', schemaVersion: 0 } };
    const frozen = structuredClone(v0);
    const out = migrateData<Record<string, any>>(v0, 0, 1, fakeSteps, 0);
    expect(out.accounts).toEqual([{ id: 'a1', balance: 5 }]);
    expect(out.meta).toEqual({ id: 'meta', schemaVersion: 1, onboardingDone: false });
    expect(v0).toEqual(frozen);
  });

  it('chains multiple steps', () => {
    const steps: Record<number, DataMigration> = {
      1: (d) => ({ ...d, trail: [...((d.trail as string[]) ?? []), '1->2'] }),
      2: (d) => ({ ...d, trail: [...(d.trail as string[]), '2->3'] }),
    };
    expect(migrateData<Record<string, unknown>>({}, 1, 3, steps).trail).toEqual(['1->2', '2->3']);
  });

  it('rejects newer data, gaps, too-old versions and non-objects', () => {
    expect(() => migrateData({}, SCHEMA_VERSION + 1)).toThrow(MigrationError);
    expect(() => migrateData({}, 1, 3, { 1: (d) => d })).toThrow(/No data migration from schema 2/);
    expect(() => migrateData({}, 0)).toThrow(/too old/);
    expect(() => migrateData(null, 1)).toThrow(MigrationError);
    expect(() => migrateData([], 1)).toThrow(MigrationError);
  });
});

describe('migrateStoredData (DB path uses the same pipeline)', () => {
  it('migrates stored v0 records to v1 in place', async () => {
    const db = await freshDb();
    const store = makeStore();
    const v0 = {
      ...store,
      meta: { ...store.meta, schemaVersion: 0 },
      accounts: store.accounts.map(({ balance, ...rest }) => ({ ...rest, bal: balance })),
    };
    await writeAllRaw(db, v0 as never);
    expect(await migrateStoredData(db, { toVersion: 1, steps: fakeSteps, minVersion: 0 })).toBe(true);
    const after = await loadStoreSnapshot(db);
    expect(after.meta.schemaVersion).toBe(1);
    expect(after.accounts.map((a) => a.balance)).toEqual(store.accounts.map((a) => a.balance));
    expect(after.accounts.every((a) => !('bal' in a))).toBe(true);
    // second run: already current
    expect(await migrateStoredData(db, { toVersion: 1, steps: fakeSteps, minVersion: 0 })).toBe(false);
  });

  it('is a no-op on an empty database or current data', async () => {
    const db = await freshDb();
    expect(await migrateStoredData(db)).toBe(false);
    await writeAllRaw(db, makeStore());
    expect(await migrateStoredData(db)).toBe(false);
  });
});
