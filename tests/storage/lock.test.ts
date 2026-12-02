import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  LOCK_AFTER_MS, PBKDF2_ITERATIONS, clearPasscode, constantTimeEqual, createPasscodeRecord, hasPasscode, setPasscode,
  shouldLockOnResume, verifyAgainstRecord, verifyPasscode,
} from '../../src/storage/lock';
import { getMeta, replaceAll } from '../../src/storage/repo';
import { freshDb, makeStore } from './fixtures';

describe('passcode privacy screen', () => {
  it('set / verify / wrong code / clear', async () => {
    const db = await freshDb();
    await replaceAll(makeStore(), db);
    expect(await hasPasscode(db)).toBe(false);
    expect(await verifyPasscode('anything', db)).toBe(true);

    await setPasscode('2468', db);
    expect(await hasPasscode(db)).toBe(true);
    const rec = (await getMeta(db))!.passcode!;
    expect(rec.iterations).toBe(PBKDF2_ITERATIONS);
    expect(atob(rec.saltB64).length).toBe(16);
    expect(atob(rec.hashB64).length).toBe(32);
    expect(JSON.stringify(rec)).not.toContain('2468');

    expect(await verifyPasscode('2468', db)).toBe(true);
    expect(await verifyPasscode('2469', db)).toBe(false);
    expect(await verifyPasscode('', db)).toBe(false);

    await clearPasscode(db);
    expect(await hasPasscode(db)).toBe(false);
    expect((await getMeta(db))!).not.toHaveProperty('passcode');
  }, 20_000);

  it('uses a random salt per record', async () => {
    const a = await createPasscodeRecord('1111', 1000);
    const b = await createPasscodeRecord('1111', 1000);
    expect(a.saltB64).not.toBe(b.saltB64);
    expect(a.hashB64).not.toBe(b.hashB64);
    expect(await verifyAgainstRecord('1111', a)).toBe(true);
    expect(await verifyAgainstRecord('1112', a)).toBe(false);
    await expect(createPasscodeRecord('')).rejects.toThrow();
  });

  it('constantTimeEqual', () => {
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 0]))).toBe(false);
  });

  it('shouldLockOnResume: 5-minute rule', () => {
    const t = 1_000_000;
    expect(shouldLockOnResume(null, t)).toBe(false);
    expect(shouldLockOnResume(t, t + LOCK_AFTER_MS - 1)).toBe(false);
    expect(shouldLockOnResume(t, t + LOCK_AFTER_MS)).toBe(true);
    expect(LOCK_AFTER_MS).toBe(300_000);
  });
});
