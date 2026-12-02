// QA — backup round-trip, privacy guard, no runtime network calls, CSP, seeds.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExportFile, importBackup, parseBackup, backupFileName } from '../../src/storage/backup';
import { openDb } from '../../src/storage/db';
import { loadStoreSnapshot, replaceAll } from '../../src/storage/repo';
import { createPasscodeRecord } from '../../src/storage/lock';
import { demoStore, defaultAssumptions, UNIFORM_LIFETIME_TABLE } from '../../src/model/defaults';
import { SCHEMA_VERSION, type StoreSnapshot } from '../../src/model/schema';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const sortById = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
const norm = (s: StoreSnapshot) => ({
  ...s,
  accounts: sortById(s.accounts), incomeStreams: sortById(s.incomeStreams as { id: string }[]),
  scenarios: sortById(s.scenarios), snapshots: sortById(s.snapshots),
});

describe('backup round trip', () => {
  it('export → JSON → parseBackup → import reproduces the StoreSnapshot; schemaVersion present; passcode excluded', async () => {
    const store = demoStore('2026-01-01');
    store.scenarios = [{ id: 'sc1', name: 'Retire early', createdAt: '2026-01-02', overrides: { people: { me: { retirementAge: 60 } }, spendingGoalMonthlyToday: 6_000 } }];
    store.snapshots = [{ id: 'sn1', accountId: 'demo-401k', date: '2025-12-31', balance: 295_000, note: 'Dec' }];
    store.meta = { ...store.meta, passcode: await createPasscodeRecord('2468', 1_000) };

    const src = await openDb('qa-src');
    await replaceAll(store, src);
    const loaded = await loadStoreSnapshot(src);
    const file = buildExportFile(loaded, new Date('2026-03-01T00:00:00Z'));
    const text = JSON.stringify(file);
    expect(file.schemaVersion).toBe(SCHEMA_VERSION);
    expect(text).not.toMatch(/passcode|hashB64|saltB64/);
    expect(backupFileName(new Date('2026-03-01T12:00:00Z'))).toMatch(/^2026-03-0\d\.retirement-backup\.json$/);

    const parsed = parseBackup(text);
    const dst = await openDb('qa-dst');
    await importBackup(parsed, dst);
    const back = await loadStoreSnapshot(dst);
    const { passcode: _p, ...metaNoPass } = store.meta;
    void _p;
    expect(norm(back)).toEqual(norm({ ...store, meta: metaNoPass }));
    expect(back.meta.passcode).toBeUndefined();
  });

  it('rejects a backup from a newer schema and non-backup JSON', () => {
    const f = buildExportFile(demoStore('2026-01-01'));
    expect(() => parseBackup(JSON.stringify({ ...f, schemaVersion: SCHEMA_VERSION + 1 }))).toThrow();
    expect(() => parseBackup('{"hello":1}')).toThrow();
    expect(() => parseBackup('not json')).toThrow();
  });
});

describe('privacy', () => {
  it('scripts/check-privacy.mjs passes on the repo', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts/check-privacy.mjs')], { encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });

  it('.gitignore covers backup files', () => {
    const gi = readFileSync(join(ROOT, '.gitignore'), 'utf8');
    for (const pat of ['*.retirement-backup.json', '*.retirement-backup*.json', 'retirement-backup-*.json', 'local/']) expect(gi).toContain(pat);
    // git itself agrees
    const out = execFileSync('git', ['check-ignore', '2026-01-01.retirement-backup.json', 'retirement-backup-x.json', 'local/x.json'], { cwd: ROOT, encoding: 'utf8' });
    expect(out.trim().split('\n')).toHaveLength(3);
  });

  it('demo household is flagged demo and uses obviously fake names', () => {
    const s = demoStore();
    expect(s.household.demo).toBe(true);
    expect(s.household.people.me.displayName).toMatch(/Example/);
    expect(s.household.people.wife.displayName).toMatch(/Example/);
  });

  function walk(dir: string, out: string[] = []): string[] {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(ts|tsx|js|mjs|css|html)$/.test(n)) out.push(p);
    }
    return out;
  }

  it('no runtime network calls in src/ (fetch, XHR, WebSocket, EventSource, sendBeacon, remote imports, external URLs)', () => {
    const offenders: string[] = [];
    const patterns = [/\bfetch\s*\(/, /XMLHttpRequest/, /new\s+WebSocket/, /EventSource/, /sendBeacon/, /import\s*\(\s*['"]https?:/, /from\s+['"]https?:/];
    for (const f of walk(join(ROOT, 'src'))) {
      const lines = readFileSync(f, 'utf8').split('\n');
      lines.forEach((l, i) => {
        if (/^\s*(\/\/|\*)/.test(l)) return;
        if (patterns.some((p) => p.test(l))) offenders.push(`${f}:${i + 1}: ${l.trim()}`);
        const urls = l.match(/https?:\/\/[^\s'"`)]+/g) ?? [];
        for (const u of urls) if (!/(irs\.gov|ssa\.gov|medicare\.gov|healthcare\.gov|cms\.gov|www\.w3\.org|stern\.nyu\.edu|dartmouth\.edu|github\.com)/.test(u)) offenders.push(`${f}:${i + 1}: URL ${u}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('production CSP: connect-src self, no external script origins', () => {
    const vite = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const both = vite + html;
    expect(both).toMatch(/Content-Security-Policy/);
    expect(both).toMatch(/connect-src 'self'/);
    expect(both).toMatch(/default-src 'self'/);
    expect(both).toMatch(/object-src 'none'/);
    expect(both).toMatch(/no-referrer/);
    expect(html).not.toMatch(/<script[^>]+src=["']https?:/);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:/);
  });
});

describe('seeds vs PLAN §5.7 and official tables', () => {
  it('IRS limits 2025/2026 match PLAN §5.7', () => {
    const [r25, r26] = defaultAssumptions().irsLimits;
    expect([r25.year, r25.deferral402g, r25.catchUp50, r25.superCatchUp60to63, r25.annualAdditions415c, r25.compLimit401a17, r25.iraLimit, r25.iraCatchUp50, r25.hsaSelf, r25.hsaFamily, r25.hsaCatchUp55])
      .toEqual([2025, 23_500, 7_500, 11_250, 70_000, 350_000, 7_000, 1_000, 4_300, 8_550, 1_000]);
    expect([r26.year, r26.deferral402g, r26.catchUp50, r26.superCatchUp60to63, r26.annualAdditions415c, r26.compLimit401a17, r26.iraLimit, r26.iraCatchUp50, r26.hsaSelf, r26.hsaFamily, r26.hsaCatchUp55])
      .toEqual([2026, 24_500, 8_000, 11_250, 72_000, 360_000, 7_500, 1_100, 4_400, 8_750, 1_000]);
    expect(r26.rothCatchUpWageThreshold).toBe(150_000);
  });

  it('Uniform Lifetime Table matches the official IRS 2022+ table (Pub. 590-B App. B Table III), ages 72–120', () => {
    // QA's independent transcription of the official table.
    const official: Record<number, number> = {
      72: 27.4, 73: 26.5, 74: 25.5, 75: 24.6, 76: 23.7, 77: 22.9, 78: 22.0, 79: 21.1, 80: 20.2, 81: 19.4, 82: 18.5,
      83: 17.7, 84: 16.8, 85: 16.0, 86: 15.2, 87: 14.4, 88: 13.7, 89: 12.9, 90: 12.2, 91: 11.5, 92: 10.8, 93: 10.1,
      94: 9.5, 95: 8.9, 96: 8.4, 97: 7.8, 98: 7.3, 99: 6.8, 100: 6.4, 101: 6.0, 102: 5.6, 103: 5.2, 104: 4.9, 105: 4.6,
      106: 4.3, 107: 4.1, 108: 3.9, 109: 3.7, 110: 3.5, 111: 3.4, 112: 3.3, 113: 3.1, 114: 3.0, 115: 2.9, 116: 2.8,
      117: 2.7, 118: 2.5, 119: 2.3, 120: 2.0,
    };
    const mismatches = Object.entries(official).filter(([age, d]) => UNIFORM_LIFETIME_TABLE[Number(age)] !== d);
    expect(mismatches).toEqual([]);
  });

  it('RMD start ages: 1951–1959 → 73, 1960+ → 75', () => {
    const t = defaultAssumptions().rmd.startAgeByBirthYear;
    const age = (y: number) => t.find((r) => y >= r.from && y <= r.to)!.age;
    expect(age(1951)).toBe(73);
    expect(age(1959)).toBe(73);
    expect(age(1960)).toBe(75);
    expect(age(1990)).toBe(75);
  });
});
