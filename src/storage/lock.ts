// Passcode lock (PLAN.md §8).
//
// *** THIS IS A PRIVACY SCREEN, NOT ENCRYPTION. ***
// It stops someone glancing at an unlocked phone from seeing balances. The data in IndexedDB is stored
// in plain text: anyone with access to the unlocked device plus developer tools (or a device backup) can
// read it without the passcode. Only a PBKDF2-SHA256 hash (210,000 iterations, random 16-byte salt) is
// stored in meta.passcode, and it is never included in backup exports. Forgetting the passcode does not
// lose data — "Erase all data" or re-importing a backup clears it. Encryption at rest is a later item.
// (README: document this in the "Privacy" section.)

import type { AppMeta } from '../model/schema';
import type { Db } from './db';
import { getMeta, updateMeta } from './repo';

export const PBKDF2_ITERATIONS = 210_000;
export const SALT_BYTES = 16;
export const LOCK_AFTER_MS = 5 * 60 * 1000;

export type PasscodeRecord = NonNullable<AppMeta['passcode']>;

const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto is unavailable (the app must be served over HTTPS).');
  return s;
};

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function derive(code: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await subtle().importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

/** Compare without early exit, so timing does not reveal how many leading bytes matched. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** Hash a passcode into a storable record (pure apart from random salt). */
export async function createPasscodeRecord(code: string, iterations: number = PBKDF2_ITERATIONS): Promise<PasscodeRecord> {
  if (!code) throw new Error('Passcode must not be empty');
  const salt = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  const hash = await derive(code, salt, iterations);
  return { saltB64: toB64(salt), hashB64: toB64(hash), iterations };
}

export async function verifyAgainstRecord(code: string, rec: PasscodeRecord): Promise<boolean> {
  const hash = await derive(code, fromB64(rec.saltB64), rec.iterations);
  return constantTimeEqual(hash, fromB64(rec.hashB64));
}

export async function setPasscode(code: string, db?: Db): Promise<void> {
  const passcode = await createPasscodeRecord(code);
  await updateMeta((m) => ({ ...m, passcode }), db);
}

export async function clearPasscode(db?: Db): Promise<void> {
  await updateMeta((m) => {
    const { passcode: _drop, ...rest } = m;
    void _drop;
    return rest;
  }, db);
}

export async function hasPasscode(db?: Db): Promise<boolean> {
  return !!(await getMeta(db))?.passcode;
}

/** True if `code` matches the stored passcode. Returns true when no passcode is set. */
export async function verifyPasscode(code: string, db?: Db): Promise<boolean> {
  const rec = (await getMeta(db))?.passcode;
  if (!rec) return true;
  return verifyAgainstRecord(code, rec);
}

/**
 * Lock again when the app returns from the background after >= 5 minutes.
 * `hiddenAtMs` is the time the page became hidden (visibilitychange), or null if it never was.
 */
export function shouldLockOnResume(hiddenAtMs: number | null | undefined, nowMs: number, lockAfterMs: number = LOCK_AFTER_MS): boolean {
  if (hiddenAtMs == null) return false;
  return nowMs - hiddenAtMs >= lockAfterMs;
}
