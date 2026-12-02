// Pure DATA migrations for stored records (PLAN.md §4).
//
// Shared by the IndexedDB open path (src/storage/db.ts → migrateStoredData) and backup import
// (src/storage/backup.ts → parseBackup), so an old export file and an old on-device database go through
// exactly the same steps.
//
// How to add a schema change:
//   1. bump SCHEMA_VERSION in schema.ts (e.g. 1 → 2);
//   2. add DATA_MIGRATIONS[1] = (d) => ...   // upgrades data FROM version 1 TO version 2
//   3. add a fixture test in tests/storage/migrations.test.ts with a v1 sample.
// Steps must be pure (no I/O), total (tolerate missing optional fields) and never mutate their input.

import { SCHEMA_VERSION } from './schema';

/** The data payload being migrated: a StoreSnapshot (or an export's `data`) at some older version. */
export type MigratableData = Record<string, unknown>;
export type DataMigration = (data: MigratableData) => MigratableData;

/** DATA_MIGRATIONS[v] migrates data from schema version v to v + 1. Empty while SCHEMA_VERSION is 1. */
export const DATA_MIGRATIONS: Readonly<Record<number, DataMigration>> = {};

/** The oldest schema version we can still migrate from. */
export const MIN_SUPPORTED_VERSION = 1;

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

/**
 * Bring `data` from `fromVersion` to `toVersion` (default: current SCHEMA_VERSION) by running each step
 * in order. Returns a new object; `meta.schemaVersion` (if a meta object is present) is set to the result
 * version. Throws MigrationError for data newer than `toVersion` or with a gap in the step table.
 * `steps` / `minVersion` are injectable for tests.
 */
export function migrateData<T = MigratableData>(
  data: unknown,
  fromVersion: number,
  toVersion: number = SCHEMA_VERSION,
  steps: Readonly<Record<number, DataMigration>> = DATA_MIGRATIONS,
  minVersion: number = MIN_SUPPORTED_VERSION,
): T {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new MigrationError('Data to migrate must be an object');
  }
  if (!Number.isInteger(fromVersion)) throw new MigrationError(`Invalid schema version: ${fromVersion}`);
  if (fromVersion > toVersion) {
    throw new MigrationError(`Data is from a newer version of the app (schema ${fromVersion} > ${toVersion}). Update the app first.`);
  }
  if (fromVersion < minVersion) throw new MigrationError(`Schema version ${fromVersion} is too old to import`);

  let cur: MigratableData = structuredClone(data as MigratableData);
  for (let v = fromVersion; v < toVersion; v++) {
    const step = steps[v];
    if (!step) throw new MigrationError(`No data migration from schema ${v} to ${v + 1}`);
    cur = step(cur);
  }
  const meta = cur.meta;
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    cur = { ...cur, meta: { ...(meta as Record<string, unknown>), schemaVersion: toVersion } };
  }
  return cur as T;
}
