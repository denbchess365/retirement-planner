import { describe, expect, it } from 'vitest';
import { defaultAssumptions, defaultHealthcare, defaultHousehold, defaultIncomeStreams, demoStore, emptyStore, templateAccounts } from '../../src/model/defaults';
import { buildPlanInput } from '../../src/model/buildPlanInput';
import { runDeterministic } from '../../src/engine/run';
import { BASE_ASSET_CLASSES } from '../../src/model/schema';

describe('defaults', () => {
  it('presets cover every base class and are ordered conservative ≤ moderate ≤ optimistic', () => {
    const a = defaultAssumptions();
    for (const c of BASE_ASSET_CLASSES) {
      expect(a.presets.conservative[c]).toBeLessThanOrEqual(a.presets.moderate[c]);
      expect(a.presets.moderate[c]).toBeLessThanOrEqual(a.presets.optimistic[c]);
      expect(a.presets.custom[c]).toBe(a.presets.moderate[c]);
    }
    expect(a.presets.moderate.usLarge).toBe(7);
    expect(a.inflationPct).toBe(2.5);
  });
  it('IRS seed rows match PLAN §5.7 and are unverified', () => {
    const [r25, r26] = defaultAssumptions().irsLimits;
    expect(r25).toMatchObject({ year: 2025, deferral402g: 23_500, catchUp50: 7_500, superCatchUp60to63: 11_250, annualAdditions415c: 70_000, compLimit401a17: 350_000, iraLimit: 7_000, iraCatchUp50: 1_000, hsaSelf: 4_300, hsaFamily: 8_550, hsaCatchUp55: 1_000, verified: false });
    expect(r26).toMatchObject({ year: 2026, deferral402g: 24_500, catchUp50: 8_000, superCatchUp60to63: 11_250, annualAdditions415c: 72_000, compLimit401a17: 360_000, iraLimit: 7_500, iraCatchUp50: 1_100, hsaSelf: 4_400, hsaFamily: 8_750, hsaCatchUp55: 1_000, rothCatchUpWageThreshold: 150_000, verified: false });
  });
  it('Uniform Lifetime Table spot values, 72–120 complete and decreasing', () => {
    const t = defaultAssumptions().rmd.uniformTable;
    expect([t[72], t[73], t[75], t[80], t[90], t[95], t[100], t[110], t[120]]).toEqual([27.4, 26.5, 24.6, 20.2, 12.2, 8.9, 6.4, 3.5, 2.0]);
    for (let a = 73; a <= 120; a++) expect(t[a]).toBeLessThan(t[a - 1]);
  });
  it('healthcare seeds', () => {
    const h = defaultHealthcare();
    expect(h.post65.partBMonthlyToday).toBe(202.9);
    expect(h.post65.partDMonthlyToday).toBe(0);
    expect(h.pre65.monthlyPremiumToday).toBe(0);
    expect(h.healthcareInflationPct).toBe(5);
  });
  it('placeholder household and income streams carry no real data', () => {
    const h = defaultHousehold();
    expect(h.people.me).toMatchObject({ displayName: 'Me', birthYear: 1970, retirementAge: 65, salary: 0 });
    expect(h.people.wife).toMatchObject({ displayName: 'Wife', birthYear: 1970, salary: 0 });
    const s = defaultIncomeStreams();
    expect(s.map((x) => x.kind === 'socialSecurity' ? x.id : x.kind === 'pension' ? x.name : '')).toEqual(['ss-me', 'ss-wife', 'Wife — MPSERS pension (MIP)']);
  });
  it('exactly five empty templates; ESOP has the 7-year graded schedule', () => {
    const t = templateAccounts('2026-12-02T10:00:00Z');
    expect(t.map((a) => a.name)).toEqual(['Wife — MPSERS (MIP)', 'Schwab — Me', 'Schwab — Wife', 'ESOP', '401(k)']);
    for (const a of t) { expect(a.balance).toBe(0); expect(a.isTemplate).toBe(true); expect(a.archived).toBe(false); }
    const e = t.find((a) => a.type === 'esop')!.esop!;
    expect(e.vesting.serviceStart).toBe('2026-12-02');
    expect(e.vesting.steps).toEqual([{ years: 3, vestedPct: 20 }, { years: 4, vestedPct: 40 }, { years: 5, vestedPct: 60 }, { years: 6, vestedPct: 80 }, { years: 7, vestedPct: 100 }]);
    expect(e).toMatchObject({ companyGrowthPct: 6, riskModel: 'smallCapShifted', diversify: 'statutory55', distribution: 'rollToIraAtRetirement' });
    const st = t.find((a) => a.type === 'state_dc')!;
    expect(st).toMatchObject({ owner: 'wife', stateChoice: 'pension', linkedPensionId: 'pension-wife', taxTreatment: 'pretax' });
    const pen = defaultIncomeStreams().find((x) => x.id === 'pension-wife');
    expect(pen).toMatchObject({ kind: 'pension', startAge: 60, colaPct: 3, colaType: 'simple', colaStartsAfterYears: 1, method: { kind: 'formula', multiplierPct: 1.5 } });
  });
  it('empty store runs without NaN', () => {
    const r = runDeterministic(buildPlanInput(emptyStore('2026-12-02')));
    expect(Number.isFinite(r.successPct)).toBe(true);
    expect(Array.from(r.fan.nominal.p50).every(Number.isFinite)).toBe(true);
  });
  it('demo store is flagged fake and produces sane numbers', () => {
    const s = demoStore();
    expect(s.household.demo).toBe(true);
    expect(s.household.people.me.displayName).toBe('Alex Example');
    expect(s.household.people.wife.displayName).toBe('Sam Example');
    expect(s.accounts.find((a) => a.type === 'esop')!.esop!.vesting.steps.at(-1)).toEqual({ years: 7, vestedPct: 100 });
    const r = runDeterministic(buildPlanInput(s));
    expect(r.balanceAtRetirement.nominal.p50).toBeGreaterThan(500_000);
    expect(Array.from(r.fan.real.p50).every(Number.isFinite)).toBe(true);
    expect(r.income.nominal.ssMe.some((x) => x > 0)).toBe(true);
    expect(r.income.nominal.pensions.some((x) => x > 0)).toBe(true);
  });
});
