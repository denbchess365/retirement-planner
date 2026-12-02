import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/check-privacy.mjs', import.meta.url));
const run = (args: string[] = []) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

function fixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'privacy-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

// Built at runtime so this test file itself never contains the patterns it checks for.
const d = (n: number, ch = '7') => ch.repeat(n);
const SSN = `${d(3, '1')}-${d(2, '2')}-${d(4, '3')}`;
const EMAIL = ['jane.doe', 'gmail.com'].join('@');
const ENVELOPE = JSON.stringify({ app: 'retirement-planner', schemaVersion: 1, data: { accounts: [] } });

describe('scripts/check-privacy.mjs', () => {
  it('passes on the current repository', () => {
    const r = run();
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('passes on clean files and allowed patterns', () => {
    const dir = fixture({
      'src/a.ts': `const x = 1_000_000; // see noreply@anthropic.com or someone@example.com\nconst y = 0.123456789012;\n`,
      'data/market/returns.json': `{"n": ${d(12)}}`,
      'package-lock.json': `{"n": ${d(12)}, "e": "${EMAIL}"}`,
      'other/ignored.txt': SSN,
    });
    try {
      const r = run(['--root', dir]);
      expect(r.status, r.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['backup file name', { 'public/2026-01-01.retirement-backup.json': '{}' }, /backup file/],
    ['backup envelope', { 'tests/fixture.json': ENVELOPE }, /backup envelope/],
    ['SSN', { 'src/x.ts': `const s = '${SSN}';` }, /SSN-like/],
    ['email', { 'README.md': `contact ${EMAIL}` }, /e-mail address/],
    ['account number', { 'data/sample.json': `{"acct": "${d(10)}"}` }, /9\+ digit/],
  ])('fails on %s', (_name, files, msg) => {
    const dir = fixture(files as Record<string, string>);
    try {
      const r = run(['--root', dir]);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(msg);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
