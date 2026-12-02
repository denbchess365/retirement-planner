// QA phase 2 — regression guards for non-UI logic exercised by the browser walkthrough (see QA_REPORT.md, Phase 2).
// The `P2 repro` block holds reproductions of confirmed phase-2 issues and is EXPECTED TO FAIL until fixed.
import { describe, expect, it } from 'vitest';
import { backupFileName, buildExportFile, needsBackupReminder, parseBackup, storeHasData } from '../../src/storage/backup';
import { demoStore, emptyStore } from '../../src/model/defaults';
import { moneyCompact, moneyAxis } from '../../src/ui/format';
import { matchInfo } from '../../src/ui/logic';

describe('QA phase 2 — backup reminder & file name', () => {
  it('reminder: shown after > 30 days, not at 30, never for an untouched empty store', () => {
    const now = new Date(2026, 11, 2); // 2026-12-02 local
    expect(needsBackupReminder({ lastExportAt: '2026-12-02' }, now)).toBe(false);
    expect(needsBackupReminder({ lastExportAt: '2026-11-10' }, now)).toBe(false); // 22 days
    expect(needsBackupReminder({ lastExportAt: '2026-11-02' }, now)).toBe(false); // 30 days
    expect(needsBackupReminder({ lastExportAt: '2026-11-01' }, now)).toBe(true);  // 31 days
    expect(needsBackupReminder({ lastExportAt: '2026-10-01', backupReminderSnoozedUntil: '2026-12-09' }, now)).toBe(false);
    expect(needsBackupReminder({ lastExportAt: '2026-10-01', backupReminderSnoozedUntil: '2026-12-02' }, now)).toBe(true);
  });

  it('file name matches *.retirement-backup.json', () => {
    expect(backupFileName(new Date(2026, 11, 2))).toBe('2026-12-02.retirement-backup.json');
    expect(backupFileName()).toMatch(/^\d{4}-\d{2}-\d{2}\.retirement-backup\.json$/);
  });

  it('export → parse keeps IRS-table edits, healthcare, holdings, match tiers, ESOP and scenarios byte-identical', () => {
    const s = demoStore('2026-12-02');
    s.assumptions.irsLimits[0].deferral402g = 24_600;
    s.assumptions.irsLimits[0].verified = true;
    s.healthcare.pre65.monthlyPremiumToday = 777;
    s.scenarios.push({ id: 'scn-x', name: 'QA', createdAt: '2026-12-02', overrides: { retirementAge: { me: 58 } } } as never);
    const parsed = parseBackup(JSON.stringify(buildExportFile(s)));
    const { passcode: _p, ...meta } = s.meta;
    void _p;
    expect(parsed.data).toEqual({ ...s, meta });
  });
});

describe('QA phase 2 — 401(k) match sentence numbers seen in the UI', () => {
  it('100% of first 4% + 50% of next 2% at 6% of $95,000 = $4,750 (full match)', () => {
    const plan = {
      employee: { mode: 'pctSalary' as const, pct: 6 }, catchUpEnabled: true, annualIncreasePct: 0, stopAtRetirementOf: 'me' as const,
      employerMatch: [{ matchPct: 100, ofSalaryFromPct: 0, ofSalaryToPct: 4 }, { matchPct: 50, ofSalaryFromPct: 4, ofSalaryToPct: 6 }],
    };
    const info = matchInfo(plan, 95_000, 360_000);
    expect(info.match).toBeCloseTo(4_750, 6);
    expect(info.maxMatch).toBeCloseTo(4_750, 6);
  });
});

describe('QA phase 2 — P2 repro (expected to fail until fixed)', () => {
  it('P2-3 (MINOR): a brand-new empty store counts as "has data" (the 0-value template pension), so the backup nag shows right after onboarding', () => {
    const now = new Date(2026, 11, 2);
    const empty = emptyStore('2026-12-02');
    expect(storeHasData(empty)).toBe(false);
    expect(needsBackupReminder(empty.meta, now, storeHasData(empty))).toBe(false);
  });

  it('P2-4 (MINOR): amounts ≥ $1 trillion are shown as "$1024B" / "$20000B" instead of trillions', () => {
    expect(moneyCompact(1.024e12)).toMatch(/T$/);
    expect(moneyAxis(2e13).length).toBeLessThanOrEqual(6);
  });
});
