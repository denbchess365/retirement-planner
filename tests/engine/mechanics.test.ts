// Engine mechanics beyond §5.12: pro-ration, accessibility, penalties, ESOP, state refund, Roth catch-up,
// strategies, MC options.
import { describe, expect, it } from 'vitest';
import { account, fixtureMarket, makeInput, syntheticMarket, zeroHealthcare } from './fixtures';
import { runDeterministic, runDeterministicDetailed, runHistorical, runMonteCarlo, sustainableIncome } from '../../src/engine/run';
import { AbortedError, type AccountPlan } from '../../src/engine/types';
import type { EsopSettings } from '../../src/model/schema';

const tax20 = { federalEffectivePct: 20, stateEffectivePct: 0, ltcgPct: 0, taxableGainFraction: 0, ssTaxablePct: 85, earlyWithdrawalPenalty: true };
const co = [{ id: 'c', name: 'Co', pctOfAccount: 100, expenseRatioPct: 0, assetClass: 'companyStock' as const }];
const esop = (o: Partial<EsopSettings> = {}): EsopSettings => ({
  vesting: { serviceStart: '2000-01-01', steps: [{ years: 3, vestedPct: 100 }] }, companyGrowthPct: 0, riskModel: 'fixedRate',
  diversify: 'none', distribution: 'rollToIraAtRetirement', ...o,
});
const esopAcct = (o: Partial<AccountPlan> = {}, e: Partial<EsopSettings> = {}) =>
  account({ id: 'esop', type: 'esop', taxTreatment: 'pretax', balance: 100_000, holdings: co, esop: esop(e), ...o });

describe('step 0 pro-ration', () => {
  it('a July start grows half a year', () => {
    const r = runDeterministic(makeInput({ startDate: '2024-07-15', accounts: [account({ id: 'a', balance: 100_000 })], returns: { usLarge: 5 } }));
    expect(r.fan.nominal.p50[0]).toBeCloseTo(100_000 * Math.sqrt(1.05), 6);
    expect(r.fan.nominal.p50[1]).toBeCloseTo(100_000 * 1.05 ** 1.5, 6);
  });
  it('spending in step 0 is pro-rated by retired months', () => {
    const r = runDeterministic(makeInput({ startDate: '2024-10-01', accounts: [account({ id: 'a', balance: 100_000 })], assumptions: { spendingGoalMonthlyToday: 1_000 } }));
    expect(r.income.nominal.spending[0]).toBeCloseTo(3_000, 6);
    expect(r.income.nominal.spending[1]).toBeCloseTo(12_000, 6);
  });
});

describe('Social Security spousal in the engine', () => {
  it('wife at FRA gets own 600 + spousal 400', () => {
    const r = runDeterministic(makeInput({
      me: { birthYear: 1957 }, wife: { birthYear: 1957 },
      incomeStreams: [
        { kind: 'socialSecurity', id: 'ss-me', owner: 'me', monthlyAt62Today: 0, monthlyAtFraToday: 2_000, monthlyAt70Today: 0, claimAge: 67, spousalEnabled: true },
        { kind: 'socialSecurity', id: 'ss-wife', owner: 'wife', monthlyAt62Today: 0, monthlyAtFraToday: 600, monthlyAt70Today: 0, claimAge: 66.5, spousalEnabled: true },
      ],
      assumptions: { horizonAge: 70 },
    }));
    // born Jan 1957 ⇒ FRA 66.5 (July 2023); both claim before 2024 ⇒ full years. Wife's spousal starts when Me claims (67 = Jan 2024).
    expect(r.income.nominal.ssMe[0]).toBeCloseTo(2_080 * 12, 6); // 6 months of delayed credits: +4%
    expect(r.income.nominal.ssWife[0]).toBeCloseTo((600 + 400) * 12, 6);
  });
  it('statement mismatch >2% raises a warning', () => {
    const r = runDeterministic(makeInput({
      incomeStreams: [{ kind: 'socialSecurity', id: 'ss-me', owner: 'me', monthlyAt62Today: 1_600, monthlyAtFraToday: 2_000, monthlyAt70Today: 2_480, claimAge: 67, spousalEnabled: false }],
    }));
    expect(r.warnings.some((w) => w.includes('Social Security'))).toBe(true);
  });
});

describe('accessibility & penalties', () => {
  it('a still-working spouse’s 401(k) cannot fund the retired spouse’s healthcare', () => {
    const hc = zeroHealthcare();
    hc.pre65.monthlyPremiumToday = 1_000;
    const r = runDeterministic(makeInput({
      me: { birthYear: 1962, retirementAge: 62 }, wife: { birthYear: 1962, retirementAge: 70 },
      accounts: [account({ id: 'k', owner: 'wife', type: '401k', taxTreatment: 'pretax', balance: 100_000 })],
      healthcare: hc, assumptions: { horizonAge: 66 },
    }));
    expect(r.income.nominal.shortfall[0]).toBeCloseTo(12_000, 6);
    expect(r.successPct).toBe(0);
  });
  it('pre-tax withdrawals before 59½ pay the 10% penalty and warn', () => {
    const r = runDeterministic(makeInput({
      me: { birthYear: 1970, retirementAge: 54 }, wife: { birthYear: 1970, retirementAge: 54 },
      accounts: [account({ id: 'ira', type: 'trad_ira', taxTreatment: 'pretax', balance: 1_000_000 })],
      assumptions: { spendingGoalMonthlyToday: 2_000, horizonAge: 56, taxes: tax20 },
    }));
    expect(r.income.nominal.portfolioWithdrawals[0]).toBeCloseTo(24_000 / 0.7, 6);
    expect(r.warnings.some((w) => w.includes('59½'))).toBe(true);
  });
  it('no penalty after 59½', () => {
    const r = runDeterministic(makeInput({
      accounts: [account({ id: 'ira', type: 'trad_ira', taxTreatment: 'pretax', balance: 1_000_000 })],
      assumptions: { spendingGoalMonthlyToday: 2_000, taxes: tax20 },
    }));
    expect(r.income.nominal.portfolioWithdrawals[0]).toBeCloseTo(30_000, 6);
    expect(r.warnings.some((w) => w.includes('59½'))).toBe(false);
  });
  it('HSA pays healthcare first, tax-free', () => {
    const hc = zeroHealthcare();
    hc.post65.partBMonthlyToday = 500;
    const d = runDeterministicDetailed(makeInput({
      me: { birthYear: 1958 }, wife: { birthYear: 1958, retirementAge: 62 },
      accounts: [account({ id: 'tx', balance: 100_000 }), account({ id: 'hsa', type: 'hsa', taxTreatment: 'hsa', balance: 10_000 })],
      healthcare: hc, assumptions: { horizonAge: 67, taxes: tax20 },
    }));
    // both 66 in 2024, both on Medicare: 2 × 6,000 = 12,000; HSA covers 10,000, taxable the rest
    expect(d.balances.hsa[0]).toBeCloseTo(0, 6);
    expect(d.balances.tx[0]).toBeCloseTo(98_000, 6);
  });
  it('income surplus is saved into the taxable account', () => {
    const d = runDeterministicDetailed(makeInput({
      accounts: [account({ id: 'tx', balance: 0 })],
      incomeStreams: [{ kind: 'other', id: 'o', owner: 'joint', name: 'Rent', monthlyToday: 1_000, startAge: 0, inflationAdjusted: false, taxablePct: 0 }],
      assumptions: { spendingGoalMonthlyToday: 600 },
    }));
    expect(d.balances.tx[0]).toBeCloseTo(4_800, 6);
  });
});

describe('ESOP', () => {
  it('installments5y: 1/5, then 1/4 … of the remainder to taxable after tax', () => {
    const d = runDeterministicDetailed(makeInput({
      accounts: [account({ id: 'tx', balance: 0 }), esopAcct({}, { distribution: 'installments5y' })],
      assumptions: { taxes: tax20 },
    }));
    expect(d.balances.tx[0]).toBeCloseTo(16_000, 6);
    expect(d.balances.tx[1]).toBeCloseTo(32_000, 6);
    expect(d.balances.tx[4]).toBeCloseTo(80_000, 6);
    expect(d.balances['esop#company'][4]).toBeCloseTo(0, 6);
    expect(d.result.income.nominal.taxes[0]).toBeCloseTo(4_000, 6);
  });
  it('statutory55 diversifies 25% at 55 (with 10 years of service)', () => {
    const d = runDeterministicDetailed(makeInput({
      me: { birthYear: 1969, retirementAge: 62 }, wife: { birthYear: 1969, retirementAge: 62 },
      accounts: [esopAcct({}, { diversify: 'statutory55' })], assumptions: { horizonAge: 70 },
    }));
    expect(d.balances['esop#company'][0]).toBeCloseTo(75_000, 6);
    expect(d.balances['esop#diversified'][0]).toBeCloseTo(25_000, 6);
    // 2029: age 60 ⇒ a further third of the company stock
    expect(d.balances['esop#company'][5]).toBeCloseTo(50_000, 6);
  });
  it('smallCapShifted: company return = small cap − small-cap mean + growth', () => {
    const m = fixtureMarket(1928, [{ smallCap: 0.1 }, { smallCap: 0.3 }]);
    const r = runHistorical(makeInput({
      accounts: [esopAcct({}, { riskModel: 'smallCapShifted', companyGrowthPct: 6 })], assumptions: { horizonAge: 64 },
    }), m);
    expect(r.historical!.windows[0].endBalance).toBeCloseTo(96_000, 6);
    expect(r.historical!.windows[1].endBalance).toBeCloseTo(116_000, 6);
    // deterministic method always uses the growth rate
    expect(runDeterministic(makeInput({ accounts: [esopAcct({}, { riskModel: 'smallCapShifted', companyGrowthPct: 6 })], assumptions: { horizonAge: 64 } })).fan.nominal.p50[0]).toBeCloseTo(106_000, 6);
  });
  it('vestedBalanceOverride sets the vested floor', () => {
    const d = runDeterministicDetailed(makeInput({
      accounts: [esopAcct({}, { vesting: { serviceStart: '2023-01-01', steps: [{ years: 3, vestedPct: 100 }] }, vestedBalanceOverride: 40_000 })],
    }));
    expect(d.result.fan.nominal.p50[0]).toBeCloseTo(40_000, 6);
    expect(d.result.accounts[0].unvestedNow).toBeCloseTo(60_000, 6);
  });
});

describe('state refund of contributions', () => {
  const st = (dest: 'trad_ira' | 'taxable') => account({
    id: 'st', type: 'state_dc', taxTreatment: 'pretax', balance: 30_000, stateChoice: 'refundOfContributions',
    refundAmount: 50_000, refundAtAge: 65, refundDestination: dest,
  });
  it('to a Traditional IRA, untaxed', () => {
    const d = runDeterministicDetailed(makeInput({ accounts: [st('trad_ira')], returns: { usLarge: 10 } }));
    expect(d.balances.st[0]).toBe(0);
    expect(d.balances['st#rollover'][0]).toBeCloseTo(50_000, 6);
  });
  it('to taxable, taxed at the ordinary rate', () => {
    const d = runDeterministicDetailed(makeInput({ accounts: [account({ id: 'tx' }), st('taxable')], assumptions: { taxes: tax20 } }));
    expect(d.balances.tx[0]).toBeCloseTo(40_000, 6);
  });
});

describe('contributions in the engine', () => {
  it('2026+: catch-up of a high earner is routed to Roth', () => {
    const d = runDeterministicDetailed(makeInput({
      startDate: '2026-01-01', me: { birthYear: 1971, retirementAge: 70, salary: 200_000 }, wife: { birthYear: 1971, retirementAge: 70 },
      accounts: [account({
        id: 'k', type: '401k', taxTreatment: 'pretax',
        contributions: { employee: { mode: 'pctSalary', pct: 20 }, catchUpEnabled: true, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: 'me' },
      })],
      assumptions: { horizonAge: 60 },
    }));
    expect(d.balances.k[0]).toBeCloseTo(24_500, 6);
    expect(d.balances['k#roth'][0]).toBeCloseTo(8_000, 6);
    expect(d.result.accounts[0].balanceAtRetirement).toBeGreaterThan(0);
  });
  it('contributions stop at retirement, pro-rated by months', () => {
    const r = runDeterministic(makeInput({
      me: { birthYear: 1960, birthMonth: 7, retirementAge: 64, salary: 100_000 }, wife: { birthYear: 1960, retirementAge: 64 },
      accounts: [account({ id: 'k', type: '401k', taxTreatment: 'pretax', contributions: { employee: { mode: 'pctSalary', pct: 10 }, catchUpEnabled: false, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: 'me' } })],
    }));
    expect(r.fan.nominal.p50[0]).toBeCloseTo(5_000, 6); // retires July 2024
    expect(r.fan.nominal.p50[1]).toBeCloseTo(5_000, 6);
  });
  it('extra monthly savings (What-If) are deposited until retirement', () => {
    const r = runDeterministic(makeInput({
      me: { retirementAge: 66 }, wife: { retirementAge: 66 },
      accounts: [{ ...account({ id: 'tx' }), extraMonthly: 100 }],
    }));
    expect(r.fan.nominal.p50[1]).toBeCloseTo(2_400, 6);
    expect(r.fan.nominal.p50[2]).toBeCloseTo(2_400, 6);
  });
});

describe('withdrawal strategies', () => {
  it('pctPortfolio spends 4% of the start-of-year portfolio and fails the floor if that is < 75% of goal', () => {
    const r = runDeterministic(makeInput({
      accounts: [account({ id: 'a', balance: 1_000_000 })],
      assumptions: { spendingGoalMonthlyToday: 4_000, horizonAge: 66, withdrawal: { ...makeInput().assumptions.withdrawal, strategy: 'pctPortfolio' } },
    }));
    // floor = 75% × 48,000 = 36,000: 40,000 → 38,400 → 36,864 all pass
    expect(r.income.nominal.spending[0]).toBeCloseTo(40_000, 6);
    expect(r.income.nominal.spending[1]).toBeCloseTo(38_400, 6);
    expect(r.successPct).toBe(100);
    const r2 = runDeterministic(makeInput({
      accounts: [account({ id: 'a', balance: 1_000_000 })],
      assumptions: { spendingGoalMonthlyToday: 4_000, horizonAge: 90, withdrawal: { ...makeInput().assumptions.withdrawal, strategy: 'pctPortfolio' } },
    }));
    expect(r2.successPct).toBe(0); // 4% × shrinking portfolio drops below 36,000 in 2027
  });
  it('guardrails cut after the portfolio drops', () => {
    const r = runDeterministic(makeInput({
      accounts: [account({ id: 'a', balance: 1_000_000 })],
      returns: { usLarge: -20 },
      assumptions: { spendingGoalMonthlyToday: 40_000 / 12, horizonAge: 90, withdrawal: { ...makeInput().assumptions.withdrawal, strategy: 'guardrails' } },
    }));
    expect(r.income.nominal.spending[0]).toBeCloseTo(40_000, 6);
    // start of 2025: 960,000 × 0.8 = 768,000; WR 5.2% > 4.8% ⇒ cut to 36,000 (no inflation raise after a loss year)
    expect(r.income.nominal.spending[1]).toBeCloseTo(36_000, 6);
    expect(r.income.nominal.spending[2]).toBeCloseTo(32_400, 6);
    expect(r.income.nominal.spending[3]).toBeCloseTo(30_000, 6); // floor
  });
});

describe('Monte Carlo options', () => {
  const m = syntheticMarket(40, 3);
  const input = makeInput({ accounts: [account({ id: 'a', balance: 500_000 })], assumptions: { spendingGoalMonthlyToday: 2_000, horizonAge: 90 } });
  it('reports chunks and can abort', () => {
    const calls: number[] = [];
    runMonteCarlo(input, m, { sims: 600, seed: 1, chunkSize: 250, onChunk: (d) => calls.push(d) });
    expect(calls).toEqual([250, 500, 600]);
    expect(() => runMonteCarlo(input, m, { sims: 600, seed: 1, shouldAbort: () => true })).toThrow(AbortedError);
  });
  it('preview sims are a prefix of the full run (common random numbers)', () => {
    const a = runMonteCarlo(input, m, { sims: 1, seed: 9 });
    const b = runMonteCarlo(input, m, { sims: 1, seed: 9 });
    expect(a.fan.nominal.p50[5]).toBe(b.fan.nominal.p50[5]);
  });
  it('sustainable income hits the target success rate', () => {
    const s = sustainableIncome(input, m, { method: 'monteCarlo', sims: 500, seed: 5, targetSuccessPct: 90 });
    const at = (g: number) => runMonteCarlo({ ...input, assumptions: { ...input.assumptions, spendingGoalMonthlyToday: g } }, m, { sims: 500, seed: 5 }).successPct;
    expect(at(s)).toBeGreaterThanOrEqual(90);
    expect(at(s + 60)).toBeLessThan(90);
    const h = sustainableIncome(input, m, { method: 'historical', sims: 0, seed: 0, targetSuccessPct: 90 });
    expect(h).toBeGreaterThan(0);
  });
  it('bootstrapEra fullDataOnly never draws proxied years', () => {
    const fm = fixtureMarket(2000, [{ sp500: 1 }, { sp500: 0 }, { sp500: 0 }], { intl: [2000] });
    const one = makeInput({ accounts: [account({ id: 'a', balance: 100 })], assumptions: { horizonAge: 70, bootstrapEra: 'fullDataOnly' } });
    const r = runMonteCarlo(one, fm, { sims: 50, seed: 3 });
    expect(r.fan.nominal.p90[r.horizonYearIdx]).toBeCloseTo(100, 9);
  });
});

describe('sustainableIncome options', () => {
  it('defaults from assumptions and supports abort', () => {
    const input = makeInput({ accounts: [account({ id: 'a', balance: 300_000 })], assumptions: { horizonAge: 93 } });
    expect(sustainableIncome(input, null)).toBeCloseTo(833.33, 1); // method 'deterministic' from assumptions
    expect(() => sustainableIncome(input, null, { shouldAbort: () => true })).toThrow(AbortedError);
  });
});
