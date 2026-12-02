// Backup export / import (PLAN.md §8).
// The export file is plain JSON containing ALL personal data except the passcode hash. It is the user's
// only copy outside the device, so it is never sent anywhere by the app: the user saves it via the iOS
// share sheet (Files / AirDrop) or a browser download.

import type { AppMeta, ExportFile, ISODate, StoreSnapshot } from '../model/schema';
import { SCHEMA_VERSION } from '../model/schema';
import { migrateData, MigrationError } from '../model/migrations';
import type { Db } from './db';
import { getMeta, isoDate, loadStoreSnapshot, replaceAll, updateMeta } from './repo';

export const BACKUP_REMINDER_DAYS = 30;
export const DEFAULT_SNOOZE_DAYS = 7;
const DAY_MS = 86_400_000;

const appVersion = (): string => (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0');

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

/** Build the export envelope from a store (pure). The passcode is stripped. */
export function buildExportFile(store: StoreSnapshot, now: Date = new Date()): ExportFile {
  const { passcode: _omit, ...meta } = store.meta;
  void _omit;
  return {
    app: 'retirement-planner',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    appVersion: appVersion(),
    data: structuredClone({ ...store, meta }),
  };
}

/** Export everything stored and record meta.lastExportAt = today. */
export async function exportBackup(db?: Db, now: Date = new Date()): Promise<ExportFile> {
  const today = isoDate(now);
  await updateMeta((m) => ({ ...m, lastExportAt: today }), db);
  const store = await loadStoreSnapshot(db);
  return buildExportFile(store, now);
}

/** 'YYYY-MM-DD.retirement-backup.json' (matches the .gitignore patterns). */
export function backupFileName(date: Date = new Date()): string {
  return `${isoDate(date)}.retirement-backup.json`;
}

export type ShareOutcome = 'shared' | 'downloaded' | 'cancelled';

/**
 * Hand the file to the user: Web Share with a File (iOS share sheet → Save to Files / AirDrop) when
 * supported, otherwise a Blob download via <a download>.
 */
export async function shareOrDownload(file: ExportFile, date: Date = new Date()): Promise<ShareOutcome> {
  const name = backupFileName(date);
  const json = JSON.stringify(file, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && typeof File === 'function') {
    const f = new File([blob], name, { type: 'application/json' });
    if (nav.canShare({ files: [f] })) {
      try {
        await nav.share({ files: [f], title: 'Retirement Planner backup' });
        return 'shared';
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return 'cancelled';
        // Fall through to download (e.g. NotAllowedError when not triggered by a user gesture).
      }
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return 'downloaded';
}

// ------------------------------------------------------------------ import

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const ARRAY_KEYS = ['accounts', 'incomeStreams', 'scenarios', 'snapshots'] as const;
const OBJECT_KEYS = ['household', 'healthcare', 'assumptions', 'meta'] as const;

/**
 * Parse and validate a backup file's text. Older schema versions are migrated to the current one.
 * Throws BackupError with a user-presentable message on anything invalid.
 */
export function parseBackup(text: string): ExportFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupError('This file is not valid JSON.');
  }
  if (!isObj(raw) || raw.app !== 'retirement-planner') {
    throw new BackupError('This is not a Retirement Planner backup file.');
  }
  const v = raw.schemaVersion;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new BackupError('The backup has no valid schema version.');
  if (v > SCHEMA_VERSION) {
    throw new BackupError(`This backup was made by a newer version of the app (schema ${v}; this app supports ${SCHEMA_VERSION}). Update the app, then import again.`);
  }
  if (!isObj(raw.data)) throw new BackupError('The backup has no data section.');
  validateData(raw.data);

  let data: Record<string, unknown>;
  try {
    data = migrateData(raw.data, v);
  } catch (e) {
    throw new BackupError(e instanceof MigrationError ? e.message : `Could not upgrade this backup: ${(e as Error).message}`);
  }
  validateData(data);
  const meta = { ...(data.meta as Record<string, unknown>) };
  delete meta.passcode; // never import a passcode
  return {
    app: 'retirement-planner',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
    appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '',
    data: { ...data, meta } as unknown as ExportFile['data'],
  };
}

function validateData(d: Record<string, unknown>): void {
  for (const k of ARRAY_KEYS) {
    if (!Array.isArray(d[k])) throw new BackupError(`The backup is missing its "${k}" list.`);
    for (const item of d[k] as unknown[]) {
      if (!isObj(item) || typeof item.id !== 'string' || !item.id) throw new BackupError(`The backup has an invalid entry in "${k}".`);
    }
  }
  for (const k of OBJECT_KEYS) {
    if (!isObj(d[k])) throw new BackupError(`The backup is missing "${k}".`);
  }
  const expectedIds: Record<(typeof OBJECT_KEYS)[number], string> = {
    household: 'household', healthcare: 'healthcare', assumptions: 'assumptions', meta: 'meta',
  };
  for (const k of OBJECT_KEYS) {
    if ((d[k] as Record<string, unknown>).id !== expectedIds[k]) throw new BackupError(`The backup's "${k}" section is malformed.`);
  }
  for (const s of d.snapshots as Record<string, unknown>[]) {
    if (typeof s.accountId !== 'string' || typeof s.date !== 'string') throw new BackupError('The backup has an invalid balance snapshot.');
  }
}

export interface StoreCounts { accounts: number; incomeStreams: number; scenarios: number; snapshots: number }
export interface ImportSummary {
  incoming: StoreCounts;
  current: StoreCounts | null;   // null when nothing is stored yet
  exportedAt: string;
  appVersion: string;
  incomingIsDemo: boolean;
}

export function countStore(s: Pick<StoreSnapshot, 'accounts' | 'incomeStreams' | 'scenarios' | 'snapshots'>): StoreCounts {
  return {
    accounts: s.accounts.length,
    incomeStreams: s.incomeStreams.length,
    scenarios: s.scenarios.length,
    snapshots: s.snapshots.length,
  };
}

/** Counts for the "Replace all data?" confirm dialog. */
export function summarizeImport(file: ExportFile, current: StoreSnapshot | null): ImportSummary {
  return {
    incoming: countStore(file.data),
    current: current ? countStore(current) : null,
    exportedAt: file.exportedAt,
    appVersion: file.appVersion,
    incomingIsDemo: !!file.data.household.demo,
  };
}

/**
 * Replace ALL stored data with the (already parsed) backup, in one transaction.
 * The device's own passcode (if any) is kept; the backup never carries one.
 */
export async function importBackup(file: ExportFile, db?: Db): Promise<StoreCounts> {
  const local = await getMeta(db);
  const meta: AppMeta = { ...(file.data.meta as AppMeta), schemaVersion: SCHEMA_VERSION };
  delete meta.passcode;
  if (local?.passcode) meta.passcode = local.passcode;
  const store: StoreSnapshot = { ...structuredClone(file.data), meta };
  await replaceAll(store, db);
  return countStore(store);
}

// ------------------------------------------------------------------ reminder

/** Whole days from ISO date a to ISO date b (b - a). */
function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

function addDays(iso: ISODate, days: number): ISODate {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Show the "back up your data" banner?  True when the last export is more than 30 days old, or the user
 * has data but never exported — unless snoozed until a date after today.
 */
export function needsBackupReminder(
  meta: Pick<AppMeta, 'lastExportAt' | 'backupReminderSnoozedUntil'>,
  now: Date = new Date(),
  hasData = true,
): boolean {
  const today = isoDate(now);
  if (meta.backupReminderSnoozedUntil && today < meta.backupReminderSnoozedUntil) return false;
  if (!meta.lastExportAt) return hasData;
  return daysBetween(meta.lastExportAt, today) > BACKUP_REMINDER_DAYS;
}

/** Does the store hold anything worth backing up (non-template accounts, streams, scenarios or snapshots)? */
export function storeHasData(s: Pick<StoreSnapshot, 'accounts' | 'incomeStreams' | 'scenarios' | 'snapshots'>): boolean {
  return s.accounts.some((a) => !a.isTemplate) || s.scenarios.length > 0 || s.snapshots.length > 0
    || s.incomeStreams.some(streamHasAmount);
}

/** Template streams start at $0 — only a stream with a non-zero amount counts as user data. */
function streamHasAmount(x: StoreSnapshot['incomeStreams'][number]): boolean {
  switch (x.kind) {
    case 'socialSecurity': return x.monthlyAt62Today > 0 || x.monthlyAtFraToday > 0 || x.monthlyAt70Today > 0;
    case 'pension': return x.method.kind === 'estimate'
      ? x.method.monthlyAtStart > 0
      : x.method.finalAvgComp > 0 && x.method.years > 0 && x.method.multiplierPct > 0;
    default: return x.monthlyToday > 0;
  }
}

/** Dismissing the banner snoozes it for `days` days (default 7). */
export async function snoozeReminder(days: number = DEFAULT_SNOOZE_DAYS, db?: Db, now: Date = new Date()): Promise<ISODate> {
  const until = addDays(isoDate(now), days);
  await updateMeta((m) => ({ ...m, backupReminderSnoozedUntil: until }), db);
  return until;
}
