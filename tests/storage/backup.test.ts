import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import {
  BackupError, backupFileName, buildExportFile, exportBackup, importBackup, needsBackupReminder, parseBackup,
  shareOrDownload, snoozeReminder, storeHasData, summarizeImport,
} from '../../src/storage/backup';
import { getMeta, loadStoreSnapshot, replaceAll } from '../../src/storage/repo';
import { setPasscode, verifyPasscode } from '../../src/storage/lock';
import { SCHEMA_VERSION, type ExportFile } from '../../src/model/schema';
import { freshDb, makeAccount, makeStore, normalize } from './fixtures';

const NOW = new Date(2026, 5, 15, 12); // 2026-06-15 local
const envelopeText = (over: Record<string, unknown> = {}) => JSON.stringify({ ...buildExportFile(makeStore(), NOW), ...over });

describe('export / import round trip', () => {
  it('export -> JSON -> parse -> import deep-equals the store (minus passcode), keeping the local passcode', async () => {
    const src = await freshDb();
    const store = makeStore();
    await replaceAll(store, src);
    await setPasscode('1234', src);

    const file = await exportBackup(src, NOW);
    expect(file.app).toBe('retirement-planner');
    expect(file.schemaVersion).toBe(SCHEMA_VERSION);
    expect(file.data.meta).not.toHaveProperty('passcode');
    expect(file.data.meta.lastExportAt).toBe('2026-06-15');
    expect((await getMeta(src))!.lastExportAt).toBe('2026-06-15');
    expect((await getMeta(src))!.passcode).toBeTruthy();

    const parsed = parseBackup(JSON.stringify(file));
    expect(parsed).toEqual(file);

    // Import into a device that has its own passcode and different data.
    const dst = await freshDb();
    await replaceAll(makeStore({ accounts: [makeAccount('other')] }), dst);
    await setPasscode('9999', dst);
    const counts = await importBackup(parsed, dst);
    expect(counts).toEqual({ accounts: 2, incomeStreams: 2, scenarios: 1, snapshots: 3 });

    const after = await loadStoreSnapshot(dst);
    const { passcode, ...metaNoPass } = after.meta;
    expect(passcode).toBeTruthy();
    expect(await verifyPasscode('9999', dst)).toBe(true);
    expect(await verifyPasscode('1234', dst)).toBe(false);
    const expected = { ...store, meta: { ...store.meta, lastExportAt: '2026-06-15' } };
    expect(normalize({ ...after, meta: metaNoPass })).toEqual(normalize(expected));
  }, 20_000);

  it('import into a fresh device without passcode stores none', async () => {
    const dst = await freshDb();
    await importBackup(parseBackup(envelopeText()), dst);
    expect((await getMeta(dst))!.passcode).toBeUndefined();
  });

  it('parseBackup strips a passcode smuggled into a file', () => {
    const f = JSON.parse(envelopeText());
    f.data.meta.passcode = { saltB64: 'x', hashB64: 'y', iterations: 1 };
    expect(parseBackup(JSON.stringify(f)).data.meta).not.toHaveProperty('passcode');
  });
});

describe('parseBackup validation', () => {
  it('rejects non-JSON, wrong app id, future schema version, missing arrays/sections', () => {
    expect(() => parseBackup('not json')).toThrow(BackupError);
    expect(() => parseBackup(envelopeText({ app: 'something-else' }))).toThrow(/not a Retirement Planner backup/);
    expect(() => parseBackup(envelopeText({ schemaVersion: SCHEMA_VERSION + 1 }))).toThrow(/newer version/);
    expect(() => parseBackup(envelopeText({ schemaVersion: 'x' }))).toThrow(BackupError);
    expect(() => parseBackup(envelopeText({ data: undefined }))).toThrow(/no data/);
    for (const k of ['accounts', 'incomeStreams', 'scenarios', 'snapshots']) {
      const f = JSON.parse(envelopeText());
      delete f.data[k];
      expect(() => parseBackup(JSON.stringify(f))).toThrow(new RegExp(k));
    }
    for (const k of ['household', 'healthcare', 'assumptions', 'meta']) {
      const f = JSON.parse(envelopeText());
      f.data[k] = [];
      expect(() => parseBackup(JSON.stringify(f))).toThrow(BackupError);
    }
    const f = JSON.parse(envelopeText());
    f.data.accounts.push({ name: 'no id' });
    expect(() => parseBackup(JSON.stringify(f))).toThrow(/invalid entry in "accounts"/);
  });
});

describe('summarizeImport / helpers', () => {
  it('counts incoming and current data', () => {
    const file = parseBackup(envelopeText());
    const s = summarizeImport(file, makeStore({ accounts: [], snapshots: [] }));
    expect(s.incoming).toEqual({ accounts: 2, incomeStreams: 2, scenarios: 1, snapshots: 3 });
    expect(s.current).toEqual({ accounts: 0, incomeStreams: 2, scenarios: 1, snapshots: 0 });
    expect(s.incomingIsDemo).toBe(true);
    expect(summarizeImport(file, null).current).toBeNull();
  });

  it('backupFileName uses the local date', () => {
    expect(backupFileName(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05.retirement-backup.json');
  });

  it('storeHasData ignores templates and zeroed Social Security', () => {
    const empty = makeStore({
      accounts: [makeAccount('t', { isTemplate: true, balance: 0 })], scenarios: [], snapshots: [],
      incomeStreams: [{ kind: 'socialSecurity', id: 'ss-me', owner: 'me', monthlyAt62Today: 0, monthlyAtFraToday: 0, monthlyAt70Today: 0, claimAge: 67, spousalEnabled: false }],
    });
    expect(storeHasData(empty)).toBe(false);
    expect(storeHasData(makeStore())).toBe(true);
  });
});

describe('backup reminder', () => {
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 9);
  it('reminds only after more than 30 days', () => {
    const meta = { lastExportAt: '2026-01-01' };
    expect(needsBackupReminder(meta, at(2026, 1, 31))).toBe(false); // 30 days
    expect(needsBackupReminder(meta, at(2026, 2, 1))).toBe(true);   // 31 days
  });
  it('never exported: remind only if there is data', () => {
    expect(needsBackupReminder({}, at(2026, 1, 1), true)).toBe(true);
    expect(needsBackupReminder({}, at(2026, 1, 1), false)).toBe(false);
  });
  it('honours snooze until (exclusive) the snooze date', () => {
    const meta = { lastExportAt: '2026-01-01', backupReminderSnoozedUntil: '2026-03-08' };
    expect(needsBackupReminder(meta, at(2026, 3, 7))).toBe(false);
    expect(needsBackupReminder(meta, at(2026, 3, 8))).toBe(true);
  });
  it('snoozeReminder stores today + 7 days by default', async () => {
    const db = await freshDb();
    await replaceAll(makeStore(), db);
    expect(await snoozeReminder(undefined, db, at(2026, 3, 1))).toBe('2026-03-08');
    expect((await getMeta(db))!.backupReminderSnoozedUntil).toBe('2026-03-08');
    expect(await snoozeReminder(30, db, at(2026, 12, 15))).toBe('2027-01-14');
  });
});

describe('shareOrDownload', () => {
  const file = buildExportFile(makeStore(), NOW) as ExportFile;
  it('uses the Web Share API with a File when canShare({files})', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { canShare: () => true, share });
    try {
      expect(await shareOrDownload(file, NOW)).toBe('shared');
      const arg = share.mock.calls[0][0];
      expect(arg.files[0].name).toBe('2026-06-15.retirement-backup.json');
      expect(JSON.parse(await arg.files[0].text())).toEqual(file);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('reports cancel when the share sheet is dismissed', async () => {
    vi.stubGlobal('navigator', { canShare: () => true, share: () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })) });
    try {
      expect(await shareOrDownload(file, NOW)).toBe('cancelled');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('falls back to an <a download> link', async () => {
    const a = { click: vi.fn(), remove: vi.fn(), style: {} as Record<string, string>, href: '', download: '', rel: '' };
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', { createElement: () => a, body: { appendChild: vi.fn() } });
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    try {
      expect(await shareOrDownload(file, NOW)).toBe('downloaded');
      expect(a.download).toBe('2026-06-15.retirement-backup.json');
      expect(a.href).toBe('blob:x');
      expect(a.click).toHaveBeenCalled();
    } finally {
      created.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
