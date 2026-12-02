// IndexedDB schema and connection (PLAN.md §4).
//
// Structural migrations (object stores / indexes) live in `STRUCTURAL_STEPS`, keyed by the DB version
// they upgrade TO, and run in order inside the `versionchange` transaction.
// Data migrations (shape of stored records) are pure functions in src/model/migrations.ts; they are
// applied after open by `migrateStoredData` when meta.schemaVersion < SCHEMA_VERSION, using the same
// code path as backup import.

import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import type {
  Account, AppMeta, Assumptions, HealthcareSettings, Household, IncomeStream, Owner, Scenario, Snapshot,
  StoreSnapshot, ISODate,
} from '../model/schema';
import { SCHEMA_VERSION } from '../model/schema';
import { migrateData, type DataMigration } from '../model/migrations';

export const DB_NAME = 'retirement-planner';
export const DB_VERSION = 1;

export type Singleton = Household | HealthcareSettings | Assumptions | AppMeta;
export type SingletonId = Singleton['id'];

export interface PlannerDB extends DBSchema {
  singletons: { key: SingletonId; value: Singleton };
  accounts: {
    key: string;
    value: Account;
    // NOTE: `archived` is a boolean, which is not a valid IndexedDB key, so `byArchived` only exists to
    // match the PLAN.md §4 table; it indexes nothing. Archive filtering is done in memory (lists are tiny).
    indexes: { byOwner: Owner; byArchived: number };
  };
  incomeStreams: { key: string; value: IncomeStream; indexes: { byOwner: Owner } };
  scenarios: { key: string; value: Scenario; indexes: { byName: string } };
  snapshots: {
    key: string;
    value: Snapshot;
    indexes: { byAccount: string; byAccountDate: [string, ISODate]; byDate: ISODate };
  };
}

export type Db = IDBPDatabase<PlannerDB>;
export type StoreName = StoreNames<PlannerDB>;
export const ALL_STORES: StoreName[] = ['singletons', 'accounts', 'incomeStreams', 'scenarios', 'snapshots'];

type UpgradeTx = IDBPTransaction<PlannerDB, StoreName[], 'versionchange'>;
type StructuralStep = (db: Db, tx: UpgradeTx) => void;

/** STRUCTURAL_STEPS[v] upgrades the database from version v-1 to v. Never edit a shipped step; add a new one. */
export const STRUCTURAL_STEPS: Record<number, StructuralStep> = {
  1: (db) => {
    db.createObjectStore('singletons', { keyPath: 'id' });

    const accounts = db.createObjectStore('accounts', { keyPath: 'id' });
    accounts.createIndex('byOwner', 'owner');
    accounts.createIndex('byArchived', 'archived');

    const streams = db.createObjectStore('incomeStreams', { keyPath: 'id' });
    streams.createIndex('byOwner', 'owner');

    const scenarios = db.createObjectStore('scenarios', { keyPath: 'id' });
    scenarios.createIndex('byName', 'name');

    const snapshots = db.createObjectStore('snapshots', { keyPath: 'id' });
    snapshots.createIndex('byAccount', 'accountId');
    snapshots.createIndex('byAccountDate', ['accountId', 'date']);
    snapshots.createIndex('byDate', 'date');
  },
};

/** Open (and structurally upgrade) the database, then bring stored data up to SCHEMA_VERSION. */
export async function openDb(name: string = DB_NAME): Promise<Db> {
  const db = await openDB<PlannerDB>(name, DB_VERSION, {
    upgrade(db, oldVersion, newVersion, tx) {
      const target = newVersion ?? DB_VERSION;
      for (let v = oldVersion + 1; v <= target; v++) {
        const step = STRUCTURAL_STEPS[v];
        if (!step) throw new Error(`Missing IndexedDB structural migration for version ${v}`);
        step(db, tx);
      }
    },
    blocked() {
      // Another tab holds an older connection open. It closes on its `versionchange` below.
    },
  });
  // If a newer version of the app (another tab) upgrades the DB, release our connection.
  db.addEventListener('versionchange', () => db.close());
  await migrateStoredData(db);
  return db;
}

let persistRequested = false;
/** Ask the browser not to evict our data (iOS / Safari honour this for installed web apps). Called once. */
export function requestPersistentStorage(): void {
  if (persistRequested) return;
  persistRequested = true;
  try {
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    void storage?.persist?.().catch(() => undefined);
  } catch {
    /* ignore */
  }
}

let shared: Promise<Db> | null = null;
/** The app-wide connection (opened lazily). Repo functions use it when no explicit handle is given. */
export function getDb(): Promise<Db> {
  if (!shared) {
    requestPersistentStorage();
    shared = openDb().catch((e) => {
      shared = null;
      throw e;
    });
  }
  return shared;
}

/** Close the shared connection (tests, or before deleting the database). */
export async function closeDb(): Promise<void> {
  const p = shared;
  shared = null;
  if (p) (await p.catch(() => null))?.close();
}

// ------------------------------------------------------------------ raw whole-store read / write

/** Read every store. Returns null if the store has never been initialized (no meta singleton). */
export async function readAllRaw(db: Db): Promise<StoreSnapshot | null> {
  const tx = db.transaction(ALL_STORES, 'readonly');
  const [singles, accounts, incomeStreams, scenarios, snapshots] = await Promise.all([
    tx.objectStore('singletons').getAll(),
    tx.objectStore('accounts').getAll(),
    tx.objectStore('incomeStreams').getAll(),
    tx.objectStore('scenarios').getAll(),
    tx.objectStore('snapshots').getAll(),
  ]);
  await tx.done;
  const byId = new Map(singles.map((s) => [s.id, s]));
  const meta = byId.get('meta') as AppMeta | undefined;
  if (!meta) return null;
  return {
    household: byId.get('household') as Household,
    healthcare: byId.get('healthcare') as HealthcareSettings,
    assumptions: byId.get('assumptions') as Assumptions,
    meta,
    accounts,
    incomeStreams,
    scenarios,
    snapshots,
  };
}

type RwTx = IDBPTransaction<PlannerDB, StoreName[], 'readwrite'>;

/**
 * Queue puts for every record of `store` on `tx` (optionally clearing all stores first) and wait for them.
 * Every request promise gets a handler immediately, so if one put throws (e.g. a record without an id) the
 * aborted siblings don't surface as unhandled rejections.
 */
export async function putWholeStore(tx: RwTx, store: StoreSnapshot, clearFirst: boolean): Promise<void> {
  const ops: Promise<unknown>[] = [];
  const track = (p: Promise<unknown>) => {
    p.catch(() => undefined);
    ops.push(p);
  };
  try {
    if (clearFirst) for (const name of ALL_STORES) track(tx.objectStore(name).clear());
    const singles = tx.objectStore('singletons');
    for (const s of [store.household, store.healthcare, store.assumptions, store.meta]) track(singles.put(s));
    for (const a of store.accounts) track(tx.objectStore('accounts').put(a));
    for (const s of store.incomeStreams) track(tx.objectStore('incomeStreams').put(s));
    for (const s of store.scenarios) track(tx.objectStore('scenarios').put(s));
    for (const s of store.snapshots) track(tx.objectStore('snapshots').put(s));
    await Promise.all(ops);
    await tx.done;
  } catch (e) {
    try { tx.abort(); } catch { /* already finished */ }
    await tx.done.catch(() => undefined);
    throw e;
  }
}

/** Clear every store and write `store`, in ONE readwrite transaction (all-or-nothing). */
export async function writeAllRaw(db: Db, store: StoreSnapshot): Promise<void> {
  await putWholeStore(db.transaction(ALL_STORES, 'readwrite'), store, true);
}

/**
 * Apply pending data migrations to what is stored (no-op when already at the target version).
 * `opts` is for tests (inject a fake migration table); the app always uses the defaults.
 */
export async function migrateStoredData(
  db: Db,
  opts: { toVersion?: number; steps?: Readonly<Record<number, DataMigration>>; minVersion?: number } = {},
): Promise<boolean> {
  const to = opts.toVersion ?? SCHEMA_VERSION;
  const meta = (await db.get('singletons', 'meta')) as AppMeta | undefined;
  if (!meta) return false;
  const from = typeof meta.schemaVersion === 'number' ? meta.schemaVersion : 0;
  if (from >= to) return false; // current, or newer data than this build: leave untouched
  const raw = await readAllRaw(db);
  if (!raw) return false;
  const migrated = migrateData<StoreSnapshot>(raw, from, to, opts.steps, opts.minVersion);
  await writeAllRaw(db, migrated);
  return true;
}
