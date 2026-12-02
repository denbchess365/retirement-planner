// QA — engine math vs PLAN §5, with independently computed (spreadsheet-style) expectations.
import { describe, expect, it } from 'vitest';
import { runDeterministic, runDeterministicDetailed } from '../../src/engine';
import { account, holding, input, MATCH_100_4_50_2, neutralStore, plan, ss } from './helpers';
import type { StoreSnapshot } from '../../src/model/schema';

const p50 = (s: StoreSnapshot) => runDeterministic(input(s)).fan.nominal.p50;

describe('compound growth', () => {
  it('single taxable account at fixed 5%, zero inflation → 100,000 × 1.05^n every year', () => {
    const s = neutralStore({ ret: 5 });
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000 })];
    const bal = p50(s);
    let ref = 100_000;
    for (let n = 0; n < bal.length; n++) {
      ref *= 1.05;
      expect(bal[n]).toBeCloseTo(ref, 4);
    }
    expect(bal[9]).toBeCloseTo(162_889.46, 2); // PLAN §5.12 #1
  });

  it('expense ratio subtracts: 7% − 0.5% ER → 106,500 after 1 yr; 6.5% compounding after', () => {
    const s = neutralStore({ ret: 7 });
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000, holdings: [holding('usLarge', 100, 0.5)] })];
    const bal = p50(s);
    expect(bal[0]).toBeCloseTo(106_500, 4);
    expect(bal[4]).toBeCloseTo(100_000 * 1.065 ** 5, 3);
  });

  it('weighted ER across holdings (60% @0.10, 40% @1.00 → 0.46%)', () => {
    const s = neutralStore({ ret: 5 });
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000, holdings: [holding('usLarge', 60, 0.1), holding('usBonds', 40, 1.0)] })];
    expect(p50(s)[0]).toBeCloseTo(100_000 * (1 + 0.05 - 0.0046), 3);
  });

  it('mid-year contributions: 10,000/yr at 5% → 10,246.95 after yr 1; recursion B=(B·1.05)+10,000·√1.05', () => {
    const s = neutralStore({ ret: 5 });
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', contributions: plan({ employee: { mode: 'fixed', amount: 10_000, per: 'year' } }) })];
    const bal = p50(s);
    expect(bal[0]).toBeCloseTo(10_246.95, 2);
    let ref = 0;
    // me born 1970 retires at 65 = Jan 2035 → 9 working steps (2026..2034)
    for (let n = 0; n < 12; n++) {
      ref = ref * 1.05 + (n < 9 ? 10_000 * Math.sqrt(1.05) : 0);
      expect(bal[n]).toBeCloseTo(ref, 3);
    }
  });

  it('monthly fixed contribution = 12 × amount', () => {
    const s = neutralStore({ ret: 0 });
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', contributions: plan({ employee: { mode: 'fixed', amount: 500, per: 'month' } }) })];
    expect(p50(s)[0]).toBeCloseTo(6_000, 6);
  });

  it('100% bonds account grows at the bond rate', () => {
    const s = neutralStore({ ret: 0 });
    s.assumptions.presets.custom.usBonds = 4.5;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000, holdings: [holding('usBonds', 100, 0.03)] })];
    expect(p50(s)[0]).toBeCloseTo(100_000 * (1.045 - 0.0003), 3);
  });
});

/** 401(k) step-0 contribution total (employee + employer) with 0% returns. Person 'me' born `born`. */
function k401(born: number, salary: number, pct: number, extra: Partial<Parameters<typeof plan>[0]> = {}) {
  const s = neutralStore({ ret: 0, born });
  s.household.people.me.salary = salary;
  s.accounts = [account({ id: 'k', type: '401k', taxTreatment: 'pretax', contributions: plan({ employee: { mode: 'pctSalary', pct }, employerMatch: MATCH_100_4_50_2, ...extra }) })];
  return p50(s);
}

describe('employer match, IRS limits', () => {
  it.each([
    [3, 3_000 + 3_000],
    [5, 5_000 + 4_500],
    [6, 6_000 + 5_000],
    [10, 10_000 + 5_000],
  ])('salary 100k, deferral %d%% → employee + match = %d', (pct, total) => {
    expect(k401(1990, 100_000, pct)[0]).toBeCloseTo(total, 4);
  });

  it('402(g) cap: salary 300k, 10% → 24,500 (2026) + match 5% × 300k', () => {
    expect(k401(1990, 300_000, 10)[0]).toBeCloseTo(24_500 + 15_000, 4);
  });

  it('catch-up at 50+: age 55 in 2026 → 24,500 + 8,000 + match', () => {
    expect(k401(1971, 300_000, 15)[0]).toBeCloseTo(32_500 + 15_000, 4);
  });

  it('catch-up disabled → no catch-up', () => {
    expect(k401(1971, 300_000, 15, { catchUpEnabled: false })[0]).toBeCloseTo(24_500 + 15_000, 4);
  });

  it('age 49 → no catch-up', () => {
    expect(k401(1977, 300_000, 15)[0]).toBeCloseTo(24_500 + 15_000, 4);
  });

  it.each([[1966, 60], [1965, 61], [1963, 63]])('super catch-up 60–63 replaces 50+: born %d (age %d) → 24,500 + 11,250', (born) => {
    expect(k401(born, 300_000, 15)[0]).toBeCloseTo(35_750 + 15_000, 4);
  });

  it.each([[1967, 59], [1962, 64]])('NOT super catch-up: born %d (age %d) → 24,500 + 8,000', (born) => {
    expect(k401(born, 300_000, 15)[0]).toBeCloseTo(32_500 + 15_000, 4);
  });

  it('401(a)(17): salary 400k, 6% → match on 360k comp = 18,000 (engine also applies the 6% election to capped comp: 21,600)', () => {
    // NOTE (QA_REPORT N-2): the engine caps the employee deferral base at 401(a)(17) too → 6% × 360k = 21,600.
    expect(k401(1990, 400_000, 6, { employerMatch: [] })[0]).toBeCloseTo(21_600, 4);
    expect(k401(1990, 400_000, 6)[0] - k401(1990, 400_000, 6, { employerMatch: [] })[0]).toBeCloseTo(18_000, 4);
  });

  it('415(c): 24,500 deferral + 20% non-elective of 300k (60k) capped at 72,000 total', () => {
    const r = k401(1990, 300_000, 10, { employerMatch: [], employerNonElectivePct: 20 });
    expect(r[0]).toBeCloseTo(72_000, 4);
  });

  it('IRS limits beyond the table grow with inflation (3%), rounded down to $500', () => {
    const s = neutralStore({ ret: 0, born: 1990 });
    s.assumptions.inflationPct = 3;
    s.household.people.me.salary = 1_000_000;
    s.accounts = [account({ id: 'k', type: '401k', taxTreatment: 'pretax', contributions: plan({ employee: { mode: 'pctSalary', pct: 10 } }) })];
    const bal = p50(s);
    const floor500 = (x: number) => Math.floor(x / 500) * 500;
    let cum = 0;
    for (let t = 0; t < 6; t++) {
      cum += floor500(24_500 * 1.03 ** t + 1e-9);
      expect(bal[t]).toBeCloseTo(cum, 4);
    }
  });

  it('salary growth applies to %-of-salary deferrals (3%/yr)', () => {
    const s = neutralStore({ ret: 0, born: 1990 });
    s.household.people.me.salary = 100_000;
    s.household.people.me.salaryGrowthPct = 3;
    s.accounts = [account({ id: 'k', type: '401k', taxTreatment: 'pretax', contributions: plan({ employee: { mode: 'pctSalary', pct: 6 }, employerMatch: MATCH_100_4_50_2 }) })];
    const bal = p50(s);
    expect(bal[0]).toBeCloseTo(11_000, 4);
    expect(bal[1] - bal[0]).toBeCloseTo(11_000 * 1.03, 4);
  });

  it('IRA contribution capped at IRA limit (7,500 in 2026; +1,100 catch-up at 50+)', () => {
    const mk = (born: number) => {
      const s = neutralStore({ ret: 0, born });
      s.accounts = [account({ id: 'ira', type: 'roth_ira', taxTreatment: 'roth', contributions: plan({ employee: { mode: 'fixed', amount: 20_000, per: 'year' } }) })];
      return p50(s)[0];
    };
    expect(mk(1990)).toBeCloseTo(7_500, 4);
    expect(mk(1970)).toBeCloseTo(8_600, 4);
  });
});

describe('ESOP vesting', () => {
  function esopStore(retire: number, balance = 100_000) {
    const s = neutralStore({ ret: 0, born: 1970, retire });
    s.accounts = [account({
      id: 'esop', type: 'esop', taxTreatment: 'pretax', balance, holdings: [holding('companyStock')],
      esop: {
        vesting: { serviceStart: '2026-01-01', steps: [{ years: 3, vestedPct: 20 }, { years: 4, vestedPct: 40 }, { years: 5, vestedPct: 60 }, { years: 6, vestedPct: 80 }, { years: 7, vestedPct: 100 }] },
        companyGrowthPct: 5, riskModel: 'fixedRate', diversify: 'none', distribution: 'rollToIraAtRetirement',
      },
    })];
    return s;
  }

  it('unvestedNow = whole balance at 0 years of service; fully vested after 7+ years (retire 65 → 9 yrs)', () => {
    const r = runDeterministic(input(esopStore(65)));
    const a = r.accounts.find((x) => x.accountId === 'esop')!;
    expect(a.unvestedNow).toBeCloseTo(100_000, 4);
    expect(a.balanceAtRetirement).toBeCloseTo(100_000 * 1.05 ** 9, 2);
    expect(a.vestedAtRetirement).toBeCloseTo(a.balanceAtRetirement, 2);
  });

  it.each([
    [60, 4, 0.4],   // separation end of 2029 → 4.0 yrs service → 40%
    [61, 5, 0.6],
    [62, 6, 0.8],
    [59, 3, 0.2],
    [58, 2, 0.0],
  ])('retire at %d → %d yrs service → vested %d fraction; unvested forfeited at separation', (retire, yrs, frac) => {
    const r = runDeterministic(input(esopStore(retire)));
    const a = r.accounts.find((x) => x.accountId === 'esop')!;
    const balAtRet = 100_000 * 1.05 ** yrs;
    // the engine reports balanceAtRetirement AFTER forfeiture (= vested). Pre-separation balance is in the fan.
    expect(r.fan.nominal.p50[r.retirementYearIdx - 1]).toBeCloseTo(100_000 * 1.05 ** (yrs - 1), 2);
    expect(a.vestedAtRetirement).toBeCloseTo(balAtRet * frac, 2);
    expect(r.balanceAtRetirement.nominal.p50).toBeCloseTo(balAtRet * frac, 2);
    // after separation: vested part only, rolled to an IRA (0% market, 0.05% rollover ER)
    const after = r.fan.nominal.p50[r.retirementYearIdx + 1];
    expect(after).toBeCloseTo(balAtRet * frac * (1 - 0.0005), 2);
  });
});

describe('RMDs', () => {
  function rmdStore(born: number, bal: number) {
    const s = neutralStore({ ret: 0, born, retire: 50 });
    s.accounts = [account({ id: 'ira', type: 'trad_ira', taxTreatment: 'pretax', balance: bal })];
    return s;
  }
  const iraPath = (s: StoreSnapshot) => runDeterministicDetailed(input(s)).balances['ira'];

  it('born 1953 (age 73 in 2026): $265,000 → RMD 10,000 (÷26.5); next year ÷25.5 of prior year-end', () => {
    const b = iraPath(rmdStore(1953, 265_000));
    expect(b[0]).toBeCloseTo(255_000, 4);
    expect(b[1]).toBeCloseTo(255_000 - 255_000 / 25.5, 4);
    expect(b[2]).toBeCloseTo(b[1] - b[1] / 24.6, 4);
  });

  it('born 1959 → first RMD in the year they turn 73 (2032)', () => {
    const b = iraPath(rmdStore(1959, 100_000));
    const yrs = runDeterministic(input(rmdStore(1959, 100_000))).calendarYears;
    const first = Array.from(b).findIndex((v) => v < 100_000 - 0.01);
    expect(yrs[first]).toBe(2032);
    expect(b[first]).toBeCloseTo(100_000 - 100_000 / 26.5, 4);
  });

  it('born 1960 → first RMD in the year they turn 75 (2035), divisor 24.6', () => {
    const b = iraPath(rmdStore(1960, 100_000));
    const yrs = runDeterministic(input(rmdStore(1960, 100_000))).calendarYears;
    const first = Array.from(b).findIndex((v) => v < 100_000 - 0.01);
    expect(yrs[first]).toBe(2035);
    expect(b[first]).toBeCloseTo(100_000 - 100_000 / 24.6, 4);
  });

  it('Roth IRA has no RMD', () => {
    const s = neutralStore({ ret: 0, born: 1950, retire: 50 });
    s.accounts = [account({ id: 'roth', type: 'roth_ira', taxTreatment: 'roth', balance: 100_000 })];
    const b = runDeterministicDetailed(input(s)).balances['roth'];
    expect(b[b.length - 1]).toBeCloseTo(100_000, 4);
  });

  it('RMD excess (no spending) is reinvested: total wealth unchanged at 0% return / 0 tax (except 0.05% ER of the synthetic taxable account)', () => {
    const r = runDeterministic(input(rmdStore(1953, 265_000)));
    expect(r.fan.nominal.p50[0]).toBeCloseTo(265_000 - 10_000 * 0.0005, 4);
    expect(r.fan.nominal.p50[5]).toBeGreaterThan(265_000 * 0.999);
  });

  it('RMD excess is taxed at t_ord when reinvested (20%)', () => {
    const s = rmdStore(1953, 265_000);
    s.assumptions.taxes.federalEffectivePct = 15;
    s.assumptions.taxes.stateEffectivePct = 5;
    const r = runDeterministic(input(s));
    expect(r.fan.nominal.p50[0]).toBeCloseTo(265_000 - 2_000 - 8_000 * 0.0005, 4);
  });
});

describe('inflation, real vs nominal', () => {
  function retiredSpender(goal: number, infl: number) {
    const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
    s.assumptions.inflationPct = infl;
    s.assumptions.spendingGoalMonthlyToday = goal;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 10_000_000 })];
    return runDeterministic(input(s));
  }

  it('$5,000/mo today at 3% → 6,719.58/mo nominal after 10 yrs; real stays 5,000', () => {
    const r = retiredSpender(5_000, 3);
    expect(r.income.nominal.spending[0]).toBeCloseTo(60_000, 4);
    expect(r.income.nominal.spending[10] / 12).toBeCloseTo(6_719.58, 2);
    expect(r.income.real.spending[10] / 12).toBeCloseTo(5_000, 4);
  });

  it('real balance = nominal / CPI_end (1.03^(t+1)) every year', () => {
    const r = retiredSpender(5_000, 3);
    for (let t = 0; t < r.fan.nominal.p50.length; t++) {
      expect(r.fan.real.p50[t]).toBeCloseTo(r.fan.nominal.p50[t] / 1.03 ** (t + 1), 3);
    }
  });

  it('balance path with 0% return = 10M − Σ 60,000·1.03^t', () => {
    const r = retiredSpender(5_000, 3);
    let b = 10_000_000;
    for (let t = 0; t < 10; t++) {
      b -= 60_000 * 1.03 ** t;
      expect(r.fan.nominal.p50[t]).toBeCloseTo(b, 3);
    }
  });

  it('balanceAtRetirement real = nominal / CPI', () => {
    const s = neutralStore({ ret: 5 });
    s.assumptions.inflationPct = 2;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000 })];
    const r = runDeterministic(input(s));
    expect(r.balanceAtRetirement.nominal.p50).toBeCloseTo(100_000 * 1.05 ** 9, 2);
    expect(r.balanceAtRetirement.real.p50).toBeCloseTo(100_000 * (1.05 / 1.02) ** 9, 2);
  });
});

describe('Social Security', () => {
  /** Annual SS (real = today's $, inflation 0) for `owner` in calendar year `year`. */
  function ssYear(born: number, streams: ReturnType<typeof ss>[], year: number, who: 'ssMe' | 'ssWife' = 'ssMe', wifeBorn = born) {
    const s = neutralStore({ ret: 0, born, retire: 50 });
    s.household.people.wife.birthYear = wifeBorn;
    s.incomeStreams = streams;
    const r = runDeterministic(input(s));
    const idx = Array.from(r.calendarYears).indexOf(year);
    return r.income.real[who][idx] / 12;
  }

  it.each([
    [62, 1_400], [63, 1_500], [64, 1_600], [65, 2_000 * (1 - 24 * 5 / 9 / 100)], [66, 2_000 * (1 - 12 * 5 / 9 / 100)],
    [67, 2_000], [67.5, 2_080], [68, 2_160], [70, 2_480],
  ])('FRA 67, PIA 2,000: claim %d → %d/mo', (age, monthly) => {
    // born Jan 1964 → 62 in 2026; read 2035 (age 71, all claims started)
    expect(ssYear(1964, [ss('me', 2_000, age)], 2035)).toBeCloseTo(monthly, 2);
  });

  it.each([
    [1954, 0.75], // FRA 66: 48 months early → 36×5/9 + 12×5/12 = 25%
    [1955, 1 - (20 + 14 * 5 / 12) / 100],   // FRA 66+2mo → 50 months
    [1959, 1 - (20 + 22 * 5 / 12) / 100],   // FRA 66+10mo → 58 months
    [1960, 0.7],
  ])('FRA by birth year: born %d claiming at 62 → factor', (born, factor) => {
    expect(ssYear(born, [ss('me', 2_000, 62)], 2030) / 2_000).toBeCloseTo(factor, 4);
  });

  it('delayed credit for FRA 66 (born 1954) claiming at 70: +32%', () => {
    expect(ssYear(1954, [ss('me', 2_000, 70)], 2030)).toBeCloseTo(2_640, 2);
  });

  it('spousal at FRA: own PIA 600 vs spouse PIA 2,000 → 600 + 400 = 1,000 total for wife', () => {
    expect(ssYear(1960, [ss('me', 2_000, 67), ss('wife', 600, 67)], 2030, 'ssWife')).toBeCloseTo(1_000, 2);
  });

  it('spousal reduced when claimed at 62 (own 70% of 600 = 420; spousal excess 400 × 65% = 260)', () => {
    expect(ssYear(1964, [ss('me', 2_000, 62), ss('wife', 600, 62)], 2030, 'ssWife')).toBeCloseTo(680, 2);
  });

  it('spousal starts only once the worker spouse has claimed', () => {
    // wife claims 62 in 2026, me (same age) claims 70 in 2034 → 2028 wife gets own only
    expect(ssYear(1964, [ss('me', 2_000, 70), ss('wife', 600, 62)], 2028, 'ssWife')).toBeCloseTo(420, 2);
  });

  it('spousal disabled → own benefit only', () => {
    expect(ssYear(1960, [ss('me', 2_000, 67), ss('wife', 600, 67, false)], 2030, 'ssWife')).toBeCloseTo(600, 2);
  });

  it('SS is COLA’d with CPI: nominal = today × CPI_start', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 50 });
    s.assumptions.inflationPct = 3;
    s.incomeStreams = [ss('me', 2_000, 67)];
    const r = runDeterministic(input(s));
    const i = Array.from(r.calendarYears).indexOf(2030);
    expect(r.income.nominal.ssMe[i]).toBeCloseTo(24_000 * 1.03 ** 4, 2);
  });
});

describe('pension', () => {
  it('formula 80,000 × 25 × 2% = 40,000; −10% survivor → 36,000; 2% COLA → 36,720 yr 2', () => {
    const s = neutralStore({ ret: 0, born: 1966, retire: 55 });
    s.assumptions.inflationPct = 3;
    s.incomeStreams = [{ kind: 'pension', id: 'p', owner: 'wife', name: 'P', startAge: 60, method: { kind: 'formula', finalAvgComp: 80_000, years: 25, multiplierPct: 2 }, colaPct: 2, survivorOptionReductionPct: 10, taxablePct: 100 }];
    const r = runDeterministic(input(s));
    expect(r.income.nominal.pensions[0]).toBeCloseTo(36_000, 4);
    expect(r.income.nominal.pensions[1]).toBeCloseTo(36_720, 4);
    expect(r.income.real.pensions[1]).toBeCloseTo(36_720 / 1.03, 3);
  });

  it('estimate method: monthlyAtStart × 12 nominal, starts at startAge', () => {
    const s = neutralStore({ ret: 0, born: 1970, retire: 55 });
    s.incomeStreams = [{ kind: 'pension', id: 'p', owner: 'wife', name: 'P', startAge: 60, method: { kind: 'estimate', monthlyAtStart: 1_000 }, colaPct: 0, survivorOptionReductionPct: 0, taxablePct: 100 }];
    const r = runDeterministic(input(s));
    const ys = Array.from(r.calendarYears);
    expect(r.income.nominal.pensions[ys.indexOf(2029)]).toBe(0);
    expect(r.income.nominal.pensions[ys.indexOf(2030)]).toBeCloseTo(12_000, 4);
  });
});

describe('taxes and withdrawal order', () => {
  function retired(accts: { id: string; t: 'pretax' | 'roth' | 'taxable'; bal: number }[], goalAnnual: number, tax = { fed: 15, state: 5 }, born = 1960) {
    const s = neutralStore({ ret: 0, born, retire: 55 });
    s.assumptions.spendingGoalMonthlyToday = goalAnnual / 12;
    s.assumptions.taxes.federalEffectivePct = tax.fed;
    s.assumptions.taxes.stateEffectivePct = tax.state;
    s.accounts = accts.map((a) => account({ id: a.id, type: a.t === 'pretax' ? 'trad_ira' : a.t === 'roth' ? 'roth_ira' : 'taxable', taxTreatment: a.t, balance: a.bal }));
    return runDeterministicDetailed(input(s));
  }

  it('pre-tax: net 30,000 at 20% → gross 37,500, tax 7,500', () => {
    const d = retired([{ id: 'ira', t: 'pretax', bal: 1_000_000 }], 30_000);
    expect(d.balances['ira'][0]).toBeCloseTo(962_500, 3);
    expect(d.result.income.nominal.taxes[0]).toBeCloseTo(7_500, 3);
    expect(d.result.income.nominal.portfolioWithdrawals[0]).toBeCloseTo(37_500, 3);
  });

  it('Roth: untaxed', () => {
    const d = retired([{ id: 'roth', t: 'roth', bal: 1_000_000 }], 30_000);
    expect(d.balances['roth'][0]).toBeCloseTo(970_000, 3);
    expect(d.result.income.nominal.taxes[0]).toBeCloseTo(0, 6);
  });

  it('taxable: gross = net / (1 − gainFraction × ltcg) = 30,000 / 0.925', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 55 });
    s.assumptions.spendingGoalMonthlyToday = 2_500;
    s.assumptions.taxes.ltcgPct = 15;
    s.assumptions.taxes.taxableGainFraction = 0.5;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 1_000_000 })];
    const d = runDeterministicDetailed(input(s));
    expect(1_000_000 - d.balances['tx'][0]).toBeCloseTo(30_000 / 0.925, 2);
  });

  it('order taxable → pre-tax → Roth (0 tax)', () => {
    const d = retired([{ id: 'tx', t: 'taxable', bal: 50_000 }, { id: 'ira', t: 'pretax', bal: 60_000 }, { id: 'roth', t: 'roth', bal: 500_000 }], 30_000, { fed: 0, state: 0 }, 1965);
    const b = d.balances;
    expect(b['tx'][0]).toBeCloseTo(20_000, 4);
    expect(b['ira'][0]).toBeCloseTo(60_000, 4);
    expect(b['tx'][1]).toBeCloseTo(0, 4);
    expect(b['ira'][1]).toBeCloseTo(50_000, 4);
    expect(b['roth'][2]).toBeCloseTo(500_000, 4);
    expect(b['ira'][2]).toBeCloseTo(20_000, 4);
    expect(b['roth'][3]).toBeCloseTo(490_000, 4);
  });

  it('RMD is forced even when taxable has funds (born 1951, age 75 → ÷24.6)', () => {
    const d = retired([{ id: 'tx', t: 'taxable', bal: 1_000_000 }, { id: 'ira', t: 'pretax', bal: 246_000 }], 30_000, { fed: 0, state: 0 }, 1951);
    expect(d.balances['ira'][0]).toBeCloseTo(236_000, 4);
    expect(d.balances['tx'][0]).toBeCloseTo(1_000_000 - 20_000, 4);
  });

  it('10% early-withdrawal penalty when < 59½ and enabled: gross = 30,000/(1−0.30)', () => {
    const s = neutralStore({ ret: 0, born: 1976, retire: 45 });
    s.assumptions.spendingGoalMonthlyToday = 2_500;
    s.assumptions.taxes.federalEffectivePct = 15;
    s.assumptions.taxes.stateEffectivePct = 5;
    s.assumptions.taxes.earlyWithdrawalPenalty = true;
    s.accounts = [account({ id: 'ira', type: 'trad_ira', taxTreatment: 'pretax', balance: 1_000_000 })];
    const d = runDeterministicDetailed(input(s));
    expect(1_000_000 - d.balances['ira'][0]).toBeCloseTo(30_000 / 0.7, 2);
    expect(d.result.warnings.join(' ')).toMatch(/59/);
  });

  it('SS taxed at ssTaxablePct × t_ord reduces net income', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 55 });
    s.assumptions.taxes.federalEffectivePct = 15;
    s.assumptions.taxes.stateEffectivePct = 5;
    s.assumptions.taxes.ssTaxablePct = 85;
    s.assumptions.spendingGoalMonthlyToday = 2_000; // 24,000/yr == gross SS
    s.incomeStreams = [ss('me', 2_000, 62)];
    s.accounts = [account({ id: 'roth', type: 'roth_ira', taxTreatment: 'roth', balance: 100_000 })];
    const d = runDeterministicDetailed(input(s));
    // SS claimed at 62 in 2022 → 1,400 × 12 = 16,800 gross; tax 0.85 × 0.20 × 16,800 = 2,856; need = 24,000 − 13,944
    const net = 16_800 * (1 - 0.85 * 0.2);
    expect(100_000 - d.balances['roth'][0]).toBeCloseTo(24_000 - net, 2);
  });
});

describe('healthcare', () => {
  it('retire at 60 before Medicare: pre-65 cost per person until 65, then Medicare; HC inflation 5% independent of CPI', () => {
    const s = neutralStore({ ret: 0, born: 1966, retire: 60 });
    s.household.people.wife.retirementAge = 65;
    s.assumptions.inflationPct = 2;
    s.healthcare.pre65 = { monthlyPremiumToday: 1_000, annualOopToday: 3_000 };
    s.healthcare.post65.partBMonthlyToday = 202.9;
    s.healthcare.healthcareInflationPct = 5;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 5_000_000 })];
    const r = runDeterministic(input(s));
    const ys = Array.from(r.calendarYears);
    const hc = (y: number) => r.income.nominal.healthcare[ys.indexOf(y)];
    for (let y = 2026; y <= 2030; y++) expect(hc(y)).toBeCloseTo(15_000 * 1.05 ** (y - 2026), 2); // me only (wife working)
    expect(hc(2031)).toBeCloseTo(2 * 202.9 * 12 * 1.05 ** 5, 2);                                   // both on Medicare
  });

  it('Part B seed = $202.90 (2026)', async () => {
    const { defaultHealthcare } = await import('../../src/model/defaults');
    expect(defaultHealthcare().post65.partBMonthlyToday).toBe(202.9);
  });
});

describe('success and depletion (deterministic)', () => {
  it('huge balance ⇒ 100% success, no depletion', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
    s.assumptions.spendingGoalMonthlyToday = 5_000;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000_000 })];
    const r = runDeterministic(input(s));
    expect(r.successPct).toBe(100);
    expect(r.depletionAgeMe.p10).toBeNull();
  });

  it('zero balance, spending, no income ⇒ 0% and depletion at the first retired step', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
    s.assumptions.spendingGoalMonthlyToday = 5_000;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 0 })];
    const r = runDeterministic(input(s));
    expect(r.successPct).toBe(0);
    expect(r.depletionAgeMe.p10).toBeCloseTo(67, 6); // age at end of 2026
    expect(r.income.nominal.shortfall[0]).toBeCloseTo(60_000, 4);
  });

  it('§5.12 #15: $100k, 0% return, $25k/yr → depleted after the 4th withdrawal, shortfall from year 5', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
    s.assumptions.spendingGoalMonthlyToday = 25_000 / 12;
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000 })];
    const r = runDeterministic(input(s));
    expect(r.fan.nominal.p50[3]).toBeCloseTo(0, 4);
    expect(r.income.nominal.shortfall[3]).toBeCloseTo(0, 4);
    expect(r.income.nominal.shortfall[4]).toBeCloseTo(25_000, 4);
    expect(r.successPct).toBe(0);
    expect(r.depletionAgeMe.p10).toBeCloseTo(70, 6);
  });

  it('pension-only household (no accounts): income covers spending ⇒ 100%', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
    s.assumptions.spendingGoalMonthlyToday = 3_000;
    s.incomeStreams = [{ kind: 'pension', id: 'p', owner: 'me', name: 'P', startAge: 60, method: { kind: 'estimate', monthlyAtStart: 5_000 }, colaPct: 0, survivorOptionReductionPct: 0, taxablePct: 100 }];
    const r = runDeterministic(input(s));
    expect(r.successPct).toBe(100);
    expect(r.income.nominal.pensions[0]).toBeCloseTo(60_000, 4);
    expect(r.income.nominal.shortfall.every((x) => x === 0)).toBe(true);
  });

  it('pension-only household: income short of spending ⇒ 0%, shortfall = gap', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
    s.assumptions.spendingGoalMonthlyToday = 6_000;
    s.incomeStreams = [{ kind: 'pension', id: 'p', owner: 'me', name: 'P', startAge: 60, method: { kind: 'estimate', monthlyAtStart: 5_000 }, colaPct: 0, survivorOptionReductionPct: 0, taxablePct: 100 }];
    const r = runDeterministic(input(s));
    expect(r.successPct).toBe(0);
    expect(r.income.nominal.shortfall[0]).toBeCloseTo(12_000, 4);
  });
});

describe('glide path / target-date', () => {
  function tdReturn(targetYear: number) {
    const s = neutralStore({ ret: 0 });
    Object.assign(s.assumptions.presets.custom, { usLarge: 10, usSmall: 10, intlDev: 10, em: 10, usBonds: 2, tips: 2, cash: 2 });
    s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: 100_000, holdings: [holding('targetDate', 100, 0, targetYear)] })];
    return p50(s)[0] / 100_000 - 1;
  }
  it('target year in the past (2000) → 30% equity flat → 0.3×10% + 0.7×2% = 4.4%', () => {
    expect(tdReturn(2000)).toBeCloseTo(0.044, 6);
  });
  it('target 2060 (≥25 yrs) → 90% equity → 9.2%', () => {
    expect(tdReturn(2060)).toBeCloseTo(0.092, 6);
  });
  it('target = 2026 → 50% equity → 6% (within ±0.1pt for mid-year convention)', () => {
    expect(Math.abs(tdReturn(2026) - 0.06)).toBeLessThan(0.001 + 1e-9);
  });
});

describe('withdrawal strategy: % of portfolio', () => {
  it('spending = 4% of the portfolio at the start of each year (0% return)', () => {
    const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
    s.assumptions.spendingGoalMonthlyToday = 1_000;
    s.assumptions.withdrawal.strategy = 'pctPortfolio';
    s.accounts = [account({ id: 'ira', type: 'trad_ira', taxTreatment: 'pretax', balance: 1_000_000 })];
    const r = runDeterministic(input(s));
    let b = 1_000_000;
    for (let t = 0; t < 5; t++) {
      expect(r.income.nominal.spending[t]).toBeCloseTo(b * 0.04, 4);
      b *= 0.96;
      expect(r.fan.nominal.p50[t]).toBeCloseTo(b, 3);
    }
    expect(r.successPct).toBe(100);
  });
});
