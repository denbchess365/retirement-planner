import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import * as repo from '../../src/storage/repo';
import { ALL_STORES, DB_VERSION, openDb } from '../../src/storage/db';
import { freshDb, makeAccount, makeStore, normalize } from './fixtures';

describe('db schema', () => {
  it('creates the PLAN §4 stores and indexes', async () => {
    const db = await freshDb();
    expect(db.version).toBe(DB_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual([...ALL_STORES].sort());
    const tx = db.transaction(ALL_STORES);
    expect([...tx.objectStore('accounts').indexNames].sort()).toEqual(['byArchived', 'byOwner']);
    expect([...tx.objectStore('incomeStreams').indexNames]).toEqual(['byOwner']);
    expect([...tx.objectStore('scenarios').indexNames]).toEqual(['byName']);
    expect([...tx.objectStore('snapshots').indexNames].sort()).toEqual(['byAccount', 'byAccountDate', 'byDate']);
    db.close();
  });

  it('reopening an existing database keeps data', async () => {
    const name = `reopen-${Date.now()}`;
    const db1 = await openDb(name);
    await repo.replaceAll(makeStore(), db1);
    db1.close();
    const db2 = await openDb(name);
    expect((await repo.listAccounts({}, db2)).length).toBe(2);
    db2.close();
  });
});

describe('repo CRUD', () => {
  it('initializeIfEmpty seeds once and loadStoreSnapshot round-trips', async () => {
    const db = await freshDb();
    await expect(repo.loadStoreSnapshot(db)).rejects.toThrow(repo.NotInitializedError);
    const store = makeStore();
    expect(await repo.initializeIfEmpty(() => store, db)).toBe(true);
    expect(await repo.initializeIfEmpty(() => { throw new Error('must not be called'); }, db)).toBe(false);
    expect(normalize(await repo.loadStoreSnapshot(db))).toEqual(normalize(store));
  });

  it('singletons get/put', async () => {
    const db = await freshDb();
    await repo.replaceAll(makeStore(), db);
    const h = (await repo.getHousehold(db))!;
    h.people.me.retirementAge = 60;
    await repo.putHousehold(h, db);
    expect((await repo.getHousehold(db))!.people.me.retirementAge).toBe(60);
    const hc = (await repo.getHealthcare(db))!;
    await repo.putHealthcare({ ...hc, healthcareInflationPct: 6 }, db);
    expect((await repo.getHealthcare(db))!.healthcareInflationPct).toBe(6);
    const a = (await repo.getAssumptions(db))!;
    await repo.putAssumptions({ ...a, seed: 7 }, db);
    expect((await repo.getAssumptions(db))!.seed).toBe(7);
    const m = (await repo.getMeta(db))!;
    await repo.putMeta({ ...m, onboardingDone: false }, db);
    expect((await repo.getMeta(db))!.onboardingDone).toBe(false);
  });

  it('accounts: put/get/list/byOwner/archive/unarchive/delete (with snapshots)', async () => {
    const db = await freshDb();
    await repo.replaceAll(makeStore(), db);
    await repo.putAccount(makeAccount('a3', { owner: 'joint', type: 'taxable', taxTreatment: 'taxable' }), db);
    expect((await repo.listAccounts({}, db)).map((a) => a.id).sort()).toEqual(['a1', 'a2', 'a3']);
    expect((await repo.listAccountsByOwner('wife', db)).map((a) => a.id)).toEqual(['a2']);
    expect((await repo.getAccount('a3', db))!.type).toBe('taxable');

    const archived = await repo.archiveAccount('a1', db);
    expect(archived!.archived).toBe(true);
    expect((await repo.listActiveAccounts(db)).map((a) => a.id).sort()).toEqual(['a2', 'a3']);
    expect((await repo.listAccounts({}, db)).length).toBe(3);
    await repo.unarchiveAccount('a1', db);
    expect((await repo.listActiveAccounts(db)).length).toBe(3);
    expect(await repo.archiveAccount('nope', db)).toBeUndefined();

    await repo.deleteAccount('a1', db);
    expect(await repo.getAccount('a1', db)).toBeUndefined();
    expect((await repo.listSnapshots(db)).map((s) => s.accountId)).toEqual(['a2']);
  });

  it('income streams and scenarios', async () => {
    const db = await freshDb();
    await repo.replaceAll(makeStore(), db);
    await repo.putIncomeStream({ kind: 'pension', id: 'p1', owner: 'wife', name: 'Pension', startAge: 60,
      method: { kind: 'estimate', monthlyAtStart: 2000 }, colaPct: 0, survivorOptionReductionPct: 0, taxablePct: 100 }, db);
    expect((await repo.listIncomeStreams(db)).map((s) => s.id).sort()).toEqual(['oth-1', 'p1', 'ss-me']);
    await repo.deleteIncomeStream('oth-1', db);
    expect((await repo.listIncomeStreams(db)).length).toBe(2);

    await repo.putScenario({ id: 'sc-0', name: 'A first', createdAt: '2026-03-01', overrides: {} }, db);
    expect((await repo.listScenarios(db)).map((s) => s.name)).toEqual(['A first', 'Retire early']);
    await repo.deleteScenario('sc-1', db);
    expect((await repo.listScenarios(db)).map((s) => s.id)).toEqual(['sc-0']);
  });

  it('snapshots: list sorted, by account, by date range, put/delete', async () => {
    const db = await freshDb();
    await repo.replaceAll(makeStore(), db);
    expect((await repo.listSnapshots(db)).map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect((await repo.listSnapshotsByAccount('a1', db)).map((s) => s.id)).toEqual(['s1', 's2']);
    expect((await repo.listSnapshotsByDateRange('2026-02-01', '2026-02-28', db)).map((s) => s.id)).toEqual(['s2', 's3']);
    await repo.putSnapshot({ id: 's4', accountId: 'a1', date: '2025-12-31', balance: 1 }, db);
    expect((await repo.listSnapshotsByAccount('a1', db))[0].id).toBe('s4');
    await repo.deleteSnapshot('s4', db);
    expect((await repo.listSnapshots(db)).length).toBe(3);
  });

  it('upsertMonthlySnapshot creates once per account-month and updates in place', async () => {
    const db = await freshDb();
    await repo.replaceAll(makeStore({ snapshots: [] }), db);
    const s1 = await repo.upsertMonthlySnapshot('a1', '2026-03', 1000, {}, db);
    expect(s1.date).toBe('2026-03-01');
    const s2 = await repo.upsertMonthlySnapshot('a1', '2026-03', 2000, { note: 'updated' }, db);
    expect(s2.id).toBe(s1.id);
    expect(s2.date).toBe('2026-03-01');
    await repo.upsertMonthlySnapshot('a1', '2026-04', 3000, { date: '2026-04-30' }, db);
    await repo.upsertMonthlySnapshot('a2', '2026-03', 500, {}, db);
    const a1 = await repo.listSnapshotsByAccount('a1', db);
    expect(a1.map((s) => [s.date, s.balance, s.note])).toEqual([['2026-03-01', 2000, 'updated'], ['2026-04-30', 3000, undefined]]);
    expect((await repo.listSnapshots(db)).length).toBe(3);
    await expect(repo.upsertMonthlySnapshot('a1', '2026-13', 1, {}, db)).rejects.toThrow(/Invalid month/);
    await expect(repo.upsertMonthlySnapshot('a1', '2026-03', 1, { date: '2026-04-01' }, db)).rejects.toThrow();
  });

  it('replaceAll replaces everything, and is atomic when a write fails', async () => {
    const db = await freshDb();
    const original = makeStore();
    await repo.replaceAll(original, db);

    const next = makeStore({ accounts: [makeAccount('z1')], snapshots: [], scenarios: [] });
    await repo.replaceAll(next, db);
    expect(normalize(await repo.loadStoreSnapshot(db))).toEqual(normalize(next));

    // A record without its keyPath makes put() throw mid-transaction: nothing must change.
    const broken = makeStore({ accounts: [makeAccount('ok'), { name: 'no id' } as never] });
    await expect(repo.replaceAll(broken, db)).rejects.toBeTruthy();
    expect(normalize(await repo.loadStoreSnapshot(db))).toEqual(normalize(next));
  });

  it('resetAll erases everything', async () => {
    const db = await freshDb();
    await repo.replaceAll(makeStore(), db);
    await repo.resetAll(db);
    await expect(repo.loadStoreSnapshot(db)).rejects.toThrow(repo.NotInitializedError);
    expect(await repo.listAccounts({}, db)).toEqual([]);
  });

  it('updateMeta throws when not initialized', async () => {
    const db = await freshDb();
    await expect(repo.updateMeta((m) => m, db)).rejects.toThrow(/not initialized/);
  });
});
