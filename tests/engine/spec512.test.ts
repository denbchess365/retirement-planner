// PLAN.md §5.12 — the 20 hand-calculable tests, written before the engine.
import { describe, expect, it } from 'vitest';
import { account, fixtureMarket, makeInput, zeroHealthcare } from './fixtures';
import { runDeterministic, runDeterministicDetailed, runHistorical, runMonteCarlo, sustainableIncome } from '../../src/engine/run';
import { annualContribution, irsLimitsFor, matchAmount } from '../../src/engine/contributions';
import { serviceYearsAt, vestedPct } from '../../src/engine/vesting';
import { rmdAmount, rmdDivisor, rmdStartAge } from '../../src/engine/rmd';
import { claimFactor, fullRetirementAge, spousalMonthly, ssMonthly } from '../../src/engine/socialSecurity';
import { pensionAnnualAtStart, pensionAnnualInYear } from '../../src/engine/pension';
import { grossUpPretax, grossUpTaxable } from '../../src/engine/taxes';
import { guardrailNext } from '../../src/engine/withdrawals';
import { drawYearIndices, historicalYearIndex } from '../../src/engine/returns';
import { glideEquityPct, glideWeights } from '../../src/engine/glidepath';
import { defaultAssumptions } from '../../src/model/defaults';
import type { ContributionPlan, PensionStream } from '../../src/model/schema';

const A = defaultAssumptions();
const row2026 = A.irsLimits.find((r) => r.year === 2026)!;

describe('§5.12 #1 compound growth', () => {
  it('$100,000 at 5% for 10 years → $162,889.46', () => {
    const r = runDeterministic(makeInput({ accounts: [account({ id: 'a', balance: 100_000 })], returns: { usLarge: 5 } }));
    expect(r.horizonYearIdx).toBe(9);
    expect(r.fan.nominal.p50[9]).toBeCloseTo(162_889.46, 2);
    expect(r.calendarYears[0]).toBe(2024);
    expect(r.calendarYears[9]).toBe(2033);
  });
});

describe('§5.12 #2 mid-year contribution', () => {
  it('$10,000 contributed at 5% for 1 year → $10,246.95', () => {
    const plan: ContributionPlan = {
      employee: { mode: 'fixed', amount: 10_000, per: 'year' }, catchUpEnabled: false, employerMatch: [],
      annualIncreasePct: 0, stopAtRetirementOf: 'me',
    };
    const r = runDeterministic(makeInput({
      me: { retirementAge: 70 }, wife: { retirementAge: 70 },
      accounts: [account({ id: 'a', contributions: plan })], returns: { usLarge: 5 },
    }));
    expect(r.fan.nominal.p50[0]).toBeCloseTo(10_246.95, 2);
  });
});

describe('§5.12 #3 expense ratio', () => {
  it('7% − 0.5% ER on $100,000 for 1 year → $106,500', () => {
    const r = runDeterministic(makeInput({
      accounts: [account({ id: 'a', balance: 100_000, holdings: [{ id: 'h', name: 'x', pctOfAccount: 100, expenseRatioPct: 0.5, assetClass: 'usLarge' }] })],
      returns: { usLarge: 7 },
    }));
    expect(r.fan.nominal.p50[0]).toBeCloseTo(106_500, 6);
  });
});

describe('§5.12 #4 match tiers', () => {
  const tiers = [{ matchPct: 100, ofSalaryFromPct: 0, ofSalaryToPct: 4 }, { matchPct: 50, ofSalaryFromPct: 4, ofSalaryToPct: 6 }];
  it('6% → $5,000; 3% → $3,000; 10% → $5,000', () => {
    expect(matchAmount(tiers, 6, 100_000)).toBeCloseTo(5_000, 6);
    expect(matchAmount(tiers, 3, 100_000)).toBeCloseTo(3_000, 6);
    expect(matchAmount(tiers, 10, 100_000)).toBeCloseTo(5_000, 6);
  });
  it('through annualContribution (pctSalary 6%, salary $100k)', () => {
    const plan: ContributionPlan = { employee: { mode: 'pctSalary', pct: 6 }, catchUpEnabled: false, employerMatch: tiers, annualIncreasePct: 0, stopAtRetirementOf: 'me' };
    const c = annualContribution({ plan, salary: 100_000, yearIndex: 0, ageInYear: 40, limits: row2026, group: 'k402g' });
    expect(c.employee).toBeCloseTo(6_000, 6);
    expect(c.employer).toBeCloseTo(5_000, 6);
  });
});

describe('§5.12 #5 402(g) + catch-ups', () => {
  const plan = (catchUp: boolean): ContributionPlan => ({ employee: { mode: 'pctSalary', pct: 10 }, catchUpEnabled: catchUp, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: 'me' });
  const at = (age: number, catchUp = true) =>
    annualContribution({ plan: plan(catchUp), salary: 500_000, yearIndex: 0, ageInYear: age, limits: row2026, group: 'k402g' });
  it('salary $500k at 10% is capped at 402(g) = $24,500 (2026)', () => {
    const c = at(45);
    expect(c.employee + c.employeeCatchUp).toBeCloseTo(24_500, 6);
    expect(c.capped).toBe(true);
  });
  it('age 55 adds the $8,000 catch-up', () => {
    const c = at(55);
    expect(c.employee).toBeCloseTo(24_500, 6);
    expect(c.employeeCatchUp).toBeCloseTo(8_000, 6);
  });
  it('age 55 without catch-up enabled stays at 402(g)', () => {
    const c = at(55, false);
    expect(c.employee + c.employeeCatchUp).toBeCloseTo(24_500, 6);
  });
  it('age 61 super catch-up $11,250 replaces the regular catch-up', () => {
    const c = at(61);
    expect(c.employeeCatchUp).toBeCloseTo(11_250, 6);
    expect(c.employee + c.employeeCatchUp).toBeCloseTo(35_750, 6);
  });
  it('age 64 is back to the regular catch-up', () => {
    expect(at(64).employeeCatchUp).toBeCloseTo(8_000, 6);
  });
  it('402(g) is shared across a person’s 401k/403b accounts', () => {
    const state = { base: row2026.deferral402g, catchUp: 0 };
    const c1 = annualContribution({ plan: plan(false), salary: 200_000, yearIndex: 0, ageInYear: 45, limits: row2026, group: 'k402g', state });
    const c2 = annualContribution({ plan: plan(false), salary: 200_000, yearIndex: 0, ageInYear: 45, limits: row2026, group: 'k402g', state });
    expect(c1.employee).toBeCloseTo(20_000, 6);
    expect(c2.employee).toBeCloseTo(4_500, 6);
  });
  it('limits beyond the table grow with CPI, rounded down to $500', () => {
    const r = irsLimitsFor(A.irsLimits, 2030, 1.1);
    expect(r.deferral402g).toBe(26_500); // 24,500 × 1.1 = 26,950 → 26,500
    expect(irsLimitsFor(A.irsLimits, 2025, 1.5).deferral402g).toBe(23_500);
  });
});

describe('§5.12 #6 401(a)(17)', () => {
  it('match is computed on capped compensation', () => {
    const tiers = [{ matchPct: 100, ofSalaryFromPct: 0, ofSalaryToPct: 4 }, { matchPct: 50, ofSalaryFromPct: 4, ofSalaryToPct: 6 }];
    const plan: ContributionPlan = { employee: { mode: 'pctSalary', pct: 6 }, catchUpEnabled: false, employerMatch: tiers, annualIncreasePct: 0, stopAtRetirementOf: 'me' };
    const c = annualContribution({ plan, salary: 500_000, yearIndex: 0, ageInYear: 45, limits: row2026, group: 'k402g' });
    // comp = 360,000: deferral 6% = 21,600; match 4% + 1% = 18,000 (not 25,000)
    expect(c.employee).toBeCloseTo(21_600, 6);
    expect(c.employer).toBeCloseTo(18_000, 6);
  });
});

describe('§5.12 #7 vesting', () => {
  const graded8 = Array.from({ length: 8 }, (_, i) => ({ years: i + 1, vestedPct: 12.5 * (i + 1) }));
  const graded7 = [{ years: 3, vestedPct: 20 }, { years: 4, vestedPct: 40 }, { years: 5, vestedPct: 60 }, { years: 6, vestedPct: 80 }, { years: 7, vestedPct: 100 }];
  it('8-yr graded 12.5%/yr: 3.0 yrs → 37.5%', () => {
    expect(vestedPct(graded8, 3.0)).toBeCloseTo(37.5, 9);
    expect(vestedPct(graded8, 0.5)).toBe(0);
    expect(vestedPct(graded8, 8)).toBe(100);
  });
  it('cliff [3→100]: 2.99 → 0%, 3.0 → 100%', () => {
    expect(vestedPct([{ years: 3, vestedPct: 100 }], 2.99)).toBe(0);
    expect(vestedPct([{ years: 3, vestedPct: 100 }], 3.0)).toBe(100);
  });
  it('7-yr graded (default): 2.99 → 0%, 3.0 → 20%, 5.5 → 60%, 7 → 100%', () => {
    expect(vestedPct(graded7, 2.99)).toBe(0);
    expect(vestedPct(graded7, 3.0)).toBe(20);
    expect(vestedPct(graded7, 5.5)).toBe(60);
    expect(vestedPct(graded7, 7)).toBe(100);
  });
  it('service years from an ISO start date', () => {
    expect(serviceYearsAt('2021-01-01', 2024.0)).toBeCloseTo(3.0, 9);
  });
  it('unvested balance is forfeited on separation', () => {
    const input = makeInput({
      accounts: [account({
        id: 'esop', type: 'esop', taxTreatment: 'pretax', balance: 100_000,
        holdings: [{ id: 'c', name: 'Co', pctOfAccount: 100, expenseRatioPct: 0, assetClass: 'companyStock' }],
        esop: { vesting: { serviceStart: '2021-01-01', steps: graded8 }, companyGrowthPct: 0, riskModel: 'fixedRate', diversify: 'none', distribution: 'rollToIraAtRetirement' },
      })],
    });
    const d = runDeterministicDetailed(input);
    expect(d.result.fan.nominal.p50[0]).toBeCloseTo(37_500, 6);
    expect(d.result.accounts.find((a) => a.accountId === 'esop')!.unvestedNow).toBeCloseTo(62_500, 6);
  });
});

describe('§5.12 #8 RMD', () => {
  it('start age by birth year', () => {
    expect(rmdStartAge(A.rmd, 1959)).toBe(73);
    expect(rmdStartAge(A.rmd, 1960)).toBe(75);
    expect(rmdStartAge(A.rmd, 1950)).toBe(72);
  });
  it('$265,000 at age 73 → $10,000', () => {
    expect(rmdDivisor(A.rmd, 73)).toBe(26.5);
    expect(rmdAmount(265_000, 73, A.rmd)).toBeCloseTo(10_000, 9);
  });
});

describe('§5.12 #9 inflation', () => {
  it('$5,000/mo at 3% for 10 years → $6,719.58 nominal, $5,000 real', () => {
    const r = runDeterministic(makeInput({
      accounts: [account({ id: 'a', balance: 10_000_000 })],
      assumptions: { inflationPct: 3, spendingGoalMonthlyToday: 5_000, horizonAge: 75 },
    }));
    expect(r.income.nominal.spending[10] / 12).toBeCloseTo(6_719.58, 2);
    expect(r.income.real.spending[10] / 12).toBeCloseTo(5_000, 6);
  });
});

describe('§5.12 #10 Social Security', () => {
  it('FRA by birth year', () => {
    expect(fullRetirementAge(1960)).toBe(67);
    expect(fullRetirementAge(1975)).toBe(67);
    expect(fullRetirementAge(1955)).toBeCloseTo(66 + 2 / 12, 9);
    expect(fullRetirementAge(1959)).toBeCloseTo(66 + 10 / 12, 9);
    expect(fullRetirementAge(1950)).toBe(66);
  });
  it('PIA $2,000, FRA 67: 62 → $1,400; 64 → $1,600; 67 → $2,000; 70 → $2,480', () => {
    expect(ssMonthly(2_000, 62, 67)).toBeCloseTo(1_400, 9);
    expect(ssMonthly(2_000, 64, 67)).toBeCloseTo(1_600, 9);
    expect(ssMonthly(2_000, 67, 67)).toBeCloseTo(2_000, 9);
    expect(ssMonthly(2_000, 70, 67)).toBeCloseTo(2_480, 9);
    expect(claimFactor(67.5, 67)).toBeCloseTo(1.04, 9);
  });
  it('spousal at FRA: own PIA $600 vs spouse PIA $2,000 → $400', () => {
    expect(spousalMonthly(600, 2_000, 67, 67)).toBeCloseTo(400, 9);
    expect(spousalMonthly(1_200, 2_000, 67, 67)).toBe(0);
    // 36 months early: 25% reduction of the $400 excess
    expect(spousalMonthly(600, 2_000, 64, 67)).toBeCloseTo(300, 9);
  });
  it('in the engine, today’s $ × CPI', () => {
    const r = runDeterministic(makeInput({
      me: { birthYear: 1962 },
      incomeStreams: [{ kind: 'socialSecurity', id: 'ss-me', owner: 'me', monthlyAt62Today: 1_400, monthlyAtFraToday: 2_000, monthlyAt70Today: 2_480, claimAge: 62, spousalEnabled: false }],
      assumptions: { inflationPct: 2 },
    }));
    expect(r.income.nominal.ssMe[0]).toBeCloseTo(16_800, 6);
    expect(r.income.nominal.ssMe[1]).toBeCloseTo(16_800 * 1.02, 6);
    expect(r.warnings.some((w) => w.includes('Social Security'))).toBe(false);
  });
});

describe('§5.12 #11 pension', () => {
  const p: PensionStream = {
    kind: 'pension', id: 'p', owner: 'me', name: 'Pension', startAge: 64,
    method: { kind: 'formula', finalAvgComp: 80_000, years: 25, multiplierPct: 2 },
    colaPct: 2, survivorOptionReductionPct: 10, taxablePct: 100,
  };
  it('$80,000 × 25 × 2% = $40,000; 10% survivor → $36,000; 2% COLA yr 2 → $36,720', () => {
    expect(pensionAnnualAtStart({ ...p, survivorOptionReductionPct: 0 })).toBeCloseTo(40_000, 9);
    expect(pensionAnnualAtStart(p)).toBeCloseTo(36_000, 9);
    expect(pensionAnnualInYear(p, 1)).toBeCloseTo(36_720, 9);
  });
  it('in the engine: nominal, not CPI-linked', () => {
    const r = runDeterministic(makeInput({ incomeStreams: [p], assumptions: { inflationPct: 3 } }));
    expect(r.income.nominal.pensions[0]).toBeCloseTo(36_000, 6);
    expect(r.income.nominal.pensions[1]).toBeCloseTo(36_720, 6);
  });
});

describe('§5.12 #12 tax gross-up', () => {
  it('net $30,000 from pre-tax at 20% → $37,500 gross', () => {
    expect(grossUpPretax(30_000, 0.2, false)).toBeCloseTo(37_500, 9);
    expect(grossUpTaxable(30_000, 0.5, 0.2)).toBeCloseTo(30_000 / 0.9, 9);
  });
  it('in the engine', () => {
    const r = runDeterministic(makeInput({
      accounts: [account({ id: 'ira', type: 'trad_ira', taxTreatment: 'pretax', balance: 1_000_000 })],
      assumptions: { spendingGoalMonthlyToday: 2_500, taxes: { federalEffectivePct: 15, stateEffectivePct: 5, ltcgPct: 0, taxableGainFraction: 0, ssTaxablePct: 85, earlyWithdrawalPenalty: false } },
    }));
    expect(r.income.nominal.portfolioWithdrawals[0]).toBeCloseTo(37_500, 6);
    expect(r.income.nominal.taxes[0]).toBeCloseTo(7_500, 6);
    expect(r.fan.nominal.p50[0]).toBeCloseTo(1_000_000 - 37_500, 6);
  });
});

describe('§5.12 #13 withdrawal order + RMD', () => {
  it('taxable before pre-tax, Roth last; RMD forced even when taxable has funds', () => {
    // Both born 1950 ⇒ RMD age 72; in 2024 age-in-year 74 (divisor 25.5), 2025: 75 (24.6).
    const input = makeInput({
      me: { birthYear: 1950 }, wife: { birthYear: 1950 },
      accounts: [
        account({ id: 'tx', balance: 50_000 }),
        account({ id: 'pre', type: 'trad_ira', taxTreatment: 'pretax', balance: 200_000 }),
        account({ id: 'roth', type: 'roth_ira', taxTreatment: 'roth', balance: 100_000 }),
      ],
      assumptions: { spendingGoalMonthlyToday: 40_000 / 12, horizonAge: 77 },
    });
    const d = runDeterministicDetailed(input);
    const rmd1 = 200_000 / 25.5;
    expect(d.balances.pre[0]).toBeCloseTo(200_000 - rmd1, 6);
    expect(d.balances.tx[0]).toBeCloseTo(50_000 - (40_000 - rmd1), 6);
    expect(d.balances.roth[0]).toBeCloseTo(100_000, 6);
    const pre0 = 200_000 - rmd1;
    const rmd2 = pre0 / 24.6;
    const tx0 = 50_000 - (40_000 - rmd1);
    expect(d.balances.tx[1]).toBeCloseTo(0, 6);
    expect(d.balances.pre[1]).toBeCloseTo(pre0 - rmd2 - (40_000 - rmd2 - tx0), 6);
    expect(d.balances.roth[1]).toBeCloseTo(100_000, 6);
  });
  it('RMD excess is reinvested in taxable after tax', () => {
    const d = runDeterministicDetailed(makeInput({
      me: { birthYear: 1950 }, wife: { birthYear: 1950 },
      accounts: [account({ id: 'tx', balance: 0 }), account({ id: 'pre', type: 'trad_ira', taxTreatment: 'pretax', balance: 255_000 })],
      assumptions: { horizonAge: 76, taxes: { federalEffectivePct: 20, stateEffectivePct: 0, ltcgPct: 0, taxableGainFraction: 0, ssTaxablePct: 85, earlyWithdrawalPenalty: false } },
    }));
    expect(d.balances.pre[0]).toBeCloseTo(245_000, 6);
    expect(d.balances.tx[0]).toBeCloseTo(8_000, 6);
  });
});

describe('§5.12 #14 guardrails', () => {
  const g = A.withdrawal.guardrails;
  const base = { lastSpending: 40_000, inflationFactor: 1, prevYearReturn: 0.01, wr0: 0.04, goalNominal: 40_000, settings: g, cutsAllowed: true };
  it('WR 5% > 4.8% ⇒ 10% cut', () => {
    expect(guardrailNext({ ...base, portfolio: 800_000 })).toBeCloseTo(36_000, 6);
  });
  it('inside the band ⇒ unchanged', () => {
    expect(guardrailNext({ ...base, portfolio: 1_000_000 })).toBeCloseTo(40_000, 6);
  });
  it('WR < 3.2% ⇒ 10% raise', () => {
    expect(guardrailNext({ ...base, portfolio: 1_500_000 })).toBeCloseTo(44_000, 6);
  });
  it('floor 75% of goal is respected', () => {
    expect(guardrailNext({ ...base, lastSpending: 31_000, portfolio: 500_000 })).toBeCloseTo(30_000, 6);
  });
  it('cuts disabled in the last years', () => {
    expect(guardrailNext({ ...base, portfolio: 800_000, cutsAllowed: false })).toBeCloseTo(40_000, 6);
  });
  it('inflation raise skipped after a loss year', () => {
    expect(guardrailNext({ ...base, inflationFactor: 1.03, prevYearReturn: -0.1, portfolio: 1_000_000, goalNominal: 41_200 })).toBeCloseTo(40_000, 6);
    expect(guardrailNext({ ...base, inflationFactor: 1.03, prevYearReturn: 0.05, portfolio: 1_000_000, goalNominal: 41_200 })).toBeCloseTo(41_200, 6);
  });
});

describe('§5.12 #15 depletion', () => {
  it('$100k, 0% return, $25k/yr ⇒ 0 after year-4 withdrawal, shortfall from year 5, fails', () => {
    const r = runDeterministic(makeInput({
      accounts: [account({ id: 'a', balance: 100_000 })],
      assumptions: { spendingGoalMonthlyToday: 25_000 / 12 },
    }));
    expect(r.fan.nominal.p50[2]).toBeCloseTo(25_000, 6);
    expect(r.fan.nominal.p50[3]).toBeCloseTo(0, 6);
    expect(r.income.nominal.shortfall[3]).toBeCloseTo(0, 6);
    expect(r.income.nominal.shortfall[4]).toBeCloseTo(25_000, 6);
    expect(r.successPct).toBe(0);
    expect(r.depletionAgeMe.p10).toBeCloseTo(r.ageMe[3], 9);
    expect(r.depletionAgeMe.worst).toBeCloseTo(68, 9);
  });
});

describe('§5.12 #16 PRNG / MC determinism', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ sp500: (i - 10) / 100, cpi: i / 1000 }));
  const m = fixtureMarket(1950, rows);
  const input = makeInput({ accounts: [account({ id: 'a', balance: 100_000 })], assumptions: { spendingGoalMonthlyToday: 400 } });
  it('same seed ⇒ identical results; different seed ⇒ different', () => {
    const a = runMonteCarlo(input, m, { sims: 200, seed: 1 });
    const b = runMonteCarlo(input, m, { sims: 200, seed: 1 });
    const c = runMonteCarlo(input, m, { sims: 200, seed: 2 });
    expect(Array.from(a.fan.nominal.p50)).toEqual(Array.from(b.fan.nominal.p50));
    expect(a.balanceAtRetirement).toEqual(b.balanceAtRetirement);
    expect(Array.from(a.fan.nominal.p50)).not.toEqual(Array.from(c.fan.nominal.p50));
  });
  it('bootstrap draws all series from the same year', () => {
    const one = makeInput({ accounts: [account({ id: 'a', balance: 100_000 })], assumptions: { horizonAge: 64 } });
    for (let seed = 1; seed < 20; seed++) {
      const r = runMonteCarlo(one, m, { sims: 1, seed });
      const nominal = r.fan.nominal.p50[0];
      const idx = Math.round((nominal / 100_000 - 1) * 100) + 10; // sp500 = (i-10)/100
      expect(r.fan.real.p50[0]).toBeCloseTo(nominal / (1 + idx / 1000), 6);
    }
  });
  it('year-index draws: circular blocks and fullDataOnly pool', () => {
    const seq = drawYearIndices(3, 10, 12, null, 30, 4);
    for (let s = 0; s < 10; s++) {
      for (let t = 0; t < 12; t++) {
        if (t % 4 !== 0) expect(seq[s * 12 + t]).toBe((seq[s * 12 + t - 1] + 1) % 30);
      }
    }
    const pool = Int16Array.from([5, 6, 7]);
    const seq2 = drawYearIndices(3, 50, 10, pool, 30, 1);
    for (const v of seq2) expect([5, 6, 7]).toContain(v);
  });
});

describe('§5.12 #17 historical windows', () => {
  it('start-1929 window uses 1929 returns in year 1 and wraps after the last year', () => {
    const m = fixtureMarket(1928, [{ sp500: 0.1 }, { sp500: 0.2 }, { sp500: -0.5 }]);
    expect(historicalYearIndex(1, 0, 3)).toBe(1);
    expect(historicalYearIndex(1, 2, 3)).toBe(0);
    // horizon age 66 ⇒ steps 2024, 2025, 2026
    const r = runHistorical(makeInput({ accounts: [account({ id: 'a', balance: 100 })], assumptions: { horizonAge: 66 } }), m);
    const w = r.historical!.windows;
    expect(w.length).toBe(3);
    expect(w[1].startYear).toBe(1929);
    expect(w[1].wrapped).toBe(true);
    expect(w[0].wrapped).toBe(false);
    expect(w[1].endBalance).toBeCloseTo(100 * 1.2 * 0.5 * 1.1, 9);
    expect(r.warnings.some((s) => s.includes('wrap'))).toBe(true);
  });
});

describe('§5.12 #18 glide path', () => {
  const gp = A.glidePath;
  it('25 → 90%; 12.5 → 70%; 0 → 50%; −7 → 30%', () => {
    expect(glideEquityPct(gp, 30)).toBeCloseTo(90, 9);
    expect(glideEquityPct(gp, 25)).toBeCloseTo(90, 9);
    expect(glideEquityPct(gp, 12.5)).toBeCloseTo(70, 9);
    expect(glideEquityPct(gp, 0)).toBeCloseTo(50, 9);
    expect(glideEquityPct(gp, -7)).toBeCloseTo(30, 9);
    expect(glideEquityPct(gp, -20)).toBeCloseTo(30, 9);
  });
  it('weights split equity 60/40 US/intl and sum to 1', () => {
    const w = glideWeights(gp, 25);
    expect(w[0]).toBeCloseTo(0.54, 9); // usLarge
    expect(w[2]).toBeCloseTo(0.36, 9); // intlDev
    expect(Array.from(w).reduce((s, x) => s + x, 0)).toBeCloseTo(1, 9);
    const end = glideWeights(gp, -7);
    expect(end[6]).toBeCloseTo(0.05, 9); // cash 5% after target
    expect(Array.from(end).reduce((s, x) => s + x, 0)).toBeCloseTo(1, 9);
  });
});

describe('§5.12 #19 healthcare', () => {
  it('retire at 62 → pre-65 costs for 3 years, then Medicare; HC inflation separate from CPI', () => {
    const hc = zeroHealthcare();
    hc.pre65.monthlyPremiumToday = 500;
    hc.post65.partBMonthlyToday = 200;
    hc.healthcareInflationPct = 5;
    const r = runDeterministic(makeInput({
      me: { birthYear: 1962, retirementAge: 62 }, wife: { birthYear: 1962, retirementAge: 99 },
      accounts: [account({ id: 'a', balance: 1_000_000 })],
      healthcare: hc, assumptions: { inflationPct: 2, horizonAge: 70 },
    }));
    expect(r.income.nominal.healthcare[0]).toBeCloseTo(6_000, 6);
    expect(r.income.nominal.healthcare[1]).toBeCloseTo(6_300, 6);
    expect(r.income.nominal.healthcare[2]).toBeCloseTo(6_000 * 1.05 ** 2, 6);
    expect(r.income.nominal.healthcare[3]).toBeCloseTo(2_400 * 1.05 ** 3, 6);
  });
});

describe('§5.12 #20 sustainable income', () => {
  it('deterministic zero-return case equals balance / years', () => {
    // horizon age 93 ⇒ 30 steps (2024..2053), all retired.
    const input = makeInput({ accounts: [account({ id: 'a', balance: 300_000 })], assumptions: { horizonAge: 93 } });
    const m = sustainableIncome(input, null, { method: 'deterministic', sims: 1, seed: 1, targetSuccessPct: 90 });
    expect(m).toBeCloseTo(300_000 / 30 / 12, 1);
  });
});
