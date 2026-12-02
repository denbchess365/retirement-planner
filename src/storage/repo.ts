// Typed async CRUD over the IndexedDB stores (PLAN.md §4).
// Every function takes an optional trailing `db` handle (tests pass one from openDb('test-…'));
// without it, the shared app connection from getDb() is used.

import type {
  Account, AppMeta, Assumptions, HealthcareSettings, Household, IncomeStream, ISODate, Money, Owner, Scenario,
  Snapshot, StoreSnapshot,
} from '../model/schema';
import { ALL_STORES, getDb, putWholeStore, readAllRaw, writeAllRaw, type Db } from './db';

const use = (db?: Db): Promise<Db> => (db ? Promise.resolve(db) : getDb());

/** Local calendar date as 'YYYY-MM-DD'. */
export function isoDate(d: Date = new Date()): ISODate {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function newId(prefix = ''): string {
  const c = globalThis.crypto;
  const id = typeof c?.randomUUID === 'function'
    ? c.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}-${id}` : id;
}

// ------------------------------------------------------------------ singletons

export async function getHousehold(db?: Db): Promise<Household | undefined> {
  return (await (await use(db)).get('singletons', 'household')) as Household | undefined;
}
export async function putHousehold(v: Household, db?: Db): Promise<void> {
  await (await use(db)).put('singletons', v);
}
export async function getHealthcare(db?: Db): Promise<HealthcareSettings | undefined> {
  return (await (await use(db)).get('singletons', 'healthcare')) as HealthcareSettings | undefined;
}
export async function putHealthcare(v: HealthcareSettings, db?: Db): Promise<void> {
  await (await use(db)).put('singletons', v);
}
export async function getAssumptions(db?: Db): Promise<Assumptions | undefined> {
  return (await (await use(db)).get('singletons', 'assumptions')) as Assumptions | undefined;
}
export async function putAssumptions(v: Assumptions, db?: Db): Promise<void> {
  await (await use(db)).put('singletons', v);
}
export async function getMeta(db?: Db): Promise<AppMeta | undefined> {
  return (await (await use(db)).get('singletons', 'meta')) as AppMeta | undefined;
}
export async function putMeta(v: AppMeta, db?: Db): Promise<void> {
  await (await use(db)).put('singletons', v);
}
/** Read-modify-write of meta in one transaction. Throws if the store is not initialized. */
export async function updateMeta(patch: (m: AppMeta) => AppMeta, db?: Db): Promise<AppMeta> {
  const d = await use(db);
  const tx = d.transaction('singletons', 'readwrite');
  const cur = (await tx.store.get('meta')) as AppMeta | undefined;
  if (!cur) {
    tx.abort();
    await tx.done.catch(() => undefined);
    throw new Error('Store not initialized (no meta)');
  }
  const next = patch(cur);
  await tx.store.put(next);
  await tx.done;
  return next;
}

// ------------------------------------------------------------------ accounts

export async function listAccounts(opts: { includeArchived?: boolean } = {}, db?: Db): Promise<Account[]> {
  const all = await (await use(db)).getAll('accounts');
  return opts.includeArchived === false ? all.filter((a) => !a.archived) : all;
}
export async function listActiveAccounts(db?: Db): Promise<Account[]> {
  return listAccounts({ includeArchived: false }, db);
}
export async function listAccountsByOwner(owner: Owner, db?: Db): Promise<Account[]> {
  return (await use(db)).getAllFromIndex('accounts', 'byOwner', owner);
}
export async function getAccount(id: string, db?: Db): Promise<Account | undefined> {
  return (await use(db)).get('accounts', id);
}
export async function putAccount(a: Account, db?: Db): Promise<void> {
  await (await use(db)).put('accounts', a);
}
/** Deletes the account AND its balance snapshots (one transaction). Prefer archiveAccount to keep history. */
export async function deleteAccount(id: string, db?: Db): Promise<void> {
  const d = await use(db);
  const tx = d.transaction(['accounts', 'snapshots'], 'readwrite');
  const snaps = tx.objectStore('snapshots');
  const keys = await snaps.index('byAccount').getAllKeys(id);
  await Promise.all([tx.objectStore('accounts').delete(id), ...keys.map((k) => snaps.delete(k))]);
  await tx.done;
}
async function setArchived(id: string, archived: boolean, db?: Db): Promise<Account | undefined> {
  const d = await use(db);
  const tx = d.transaction('accounts', 'readwrite');
  const a = await tx.store.get(id);
  if (a) {
    a.archived = archived;
    a.updatedAt = isoDate();
    await tx.store.put(a);
  }
  await tx.done;
  return a;
}
export const archiveAccount = (id: string, db?: Db) => setArchived(id, true, db);
export const unarchiveAccount = (id: string, db?: Db) => setArchived(id, false, db);

// ------------------------------------------------------------------ income streams

export async function listIncomeStreams(db?: Db): Promise<IncomeStream[]> {
  return (await use(db)).getAll('incomeStreams');
}
export async function putIncomeStream(s: IncomeStream, db?: Db): Promise<void> {
  await (await use(db)).put('incomeStreams', s);
}
export async function deleteIncomeStream(id: string, db?: Db): Promise<void> {
  await (await use(db)).delete('incomeStreams', id);
}

// ------------------------------------------------------------------ scenarios

/** Sorted by name. */
export async function listScenarios(db?: Db): Promise<Scenario[]> {
  return (await use(db)).getAllFromIndex('scenarios', 'byName');
}
export async function putScenario(s: Scenario, db?: Db): Promise<void> {
  await (await use(db)).put('scenarios', s);
}
export async function deleteScenario(id: string, db?: Db): Promise<void> {
  await (await use(db)).delete('scenarios', id);
}

// ------------------------------------------------------------------ snapshots (balance history)

/** All snapshots, sorted by date ascending. */
export async function listSnapshots(db?: Db): Promise<Snapshot[]> {
  return (await use(db)).getAllFromIndex('snapshots', 'byDate');
}
/** One account's snapshots, sorted by date ascending. */
export async function listSnapshotsByAccount(accountId: string, db?: Db): Promise<Snapshot[]> {
  return (await use(db)).getAllFromIndex(
    'snapshots', 'byAccountDate', IDBKeyRange.bound([accountId, ''], [accountId, '￿']),
  );
}
/** Snapshots with from <= date <= to (inclusive ISO dates), sorted by date. */
export async function listSnapshotsByDateRange(from: ISODate, to: ISODate, db?: Db): Promise<Snapshot[]> {
  return (await use(db)).getAllFromIndex('snapshots', 'byDate', IDBKeyRange.bound(from, to));
}
export async function putSnapshot(s: Snapshot, db?: Db): Promise<void> {
  await (await use(db)).put('snapshots', s);
}
export async function deleteSnapshot(id: string, db?: Db): Promise<void> {
  await (await use(db)).delete('snapshots', id);
}

/**
 * Record an account's balance for a month ('YYYY-MM'). If a snapshot already exists for that account in
 * that month it is updated (keeping its id and day); otherwise a new one dated `opts.date` or the 1st
 * of the month is created. Returns the stored snapshot.
 */
export async function upsertMonthlySnapshot(
  accountId: string,
  yyyyMm: string,
  balance: Money,
  opts: { date?: ISODate; note?: string } = {},
  db?: Db,
): Promise<Snapshot> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yyyyMm)) throw new Error(`Invalid month: ${yyyyMm} (want YYYY-MM)`);
  if (opts.date && !opts.date.startsWith(yyyyMm)) throw new Error(`Date ${opts.date} is not in ${yyyyMm}`);
  const d = await use(db);
  const tx = d.transaction('snapshots', 'readwrite');
  const existing = await tx.store.index('byAccountDate')
    .getAll(IDBKeyRange.bound([accountId, `${yyyyMm}-00`], [accountId, `${yyyyMm}-99`]));
  let snap: Snapshot;
  if (existing.length) {
    const [keep, ...dupes] = existing;
    snap = { ...keep, balance, date: opts.date ?? keep.date };
    if (opts.note !== undefined) snap.note = opts.note;
    await Promise.all(dupes.map((s) => tx.store.delete(s.id)));
  } else {
    snap = { id: newId('snap'), accountId, date: opts.date ?? `${yyyyMm}-01`, balance };
    if (opts.note !== undefined) snap.note = opts.note;
  }
  await tx.store.put(snap);
  await tx.done;
  return snap;
}

// ------------------------------------------------------------------ whole store

export class NotInitializedError extends Error {
  constructor() {
    super('The planner store has not been initialized');
    this.name = 'NotInitializedError';
  }
}

/** Everything stored, as one object (input to buildPlanInput and exportBackup). */
export async function loadStoreSnapshot(db?: Db): Promise<StoreSnapshot> {
  const s = await readAllRaw(await use(db));
  if (!s || !s.household || !s.healthcare || !s.assumptions) throw new NotInitializedError();
  return s;
}

/** Replace ALL stored data with `store` in a single transaction: either everything is written or nothing. */
export async function replaceAll(store: StoreSnapshot, db?: Db): Promise<void> {
  await writeAllRaw(await use(db), store);
}

/**
 * First-run seeding: if nothing is stored yet, write `seed()` (e.g. `emptyStore` from model/defaults).
 * Check and write happen in one transaction. Returns true if it seeded.
 */
export async function initializeIfEmpty(seed: () => StoreSnapshot, db?: Db): Promise<boolean> {
  const d = await use(db);
  const tx = d.transaction(ALL_STORES, 'readwrite');
  const meta = await tx.objectStore('singletons').get('meta');
  if (meta) {
    await tx.done;
    return false;
  }
  await putWholeStore(tx, seed(), false);
  return true;
}

/** Erase everything (including the passcode). Call initializeIfEmpty afterwards to re-seed. */
export async function resetAll(db?: Db): Promise<void> {
  const d = await use(db);
  const tx = d.transaction(ALL_STORES, 'readwrite');
  await Promise.all(ALL_STORES.map((n) => tx.objectStore(n).clear()));
  await tx.done;
}
