// Simple vs compound COLA, COLA delay, and state plans linked to a defined-benefit pension
// (pension option vs refund of contributions — no double counting).
import { describe, expect, it } from 'vitest';
import { account, makeInput } from './fixtures';
import { runDeterministic, runDeterministicDetailed } from '../../src/engine/run';
import { colaIncreases, pensionAnnualInYear } from '../../src/engine/pension';
import type { AccountPlan } from '../../src/engine/types';
import type { PensionStream } from '../../src/model/schema';

const pen = (o: Partial<PensionStream> = {}): PensionStream => ({
  kind: 'pension', id: 'pen', owner: 'me', name: 'DB pension', startAge: 64,
  method: { kind: 'estimate', monthlyAtStart: 1_000 }, colaPct: 3, survivorOptionReductionPct: 0, taxablePct: 100, ...o,
});

describe('COLA type and delay', () => {
  it('compound vs simple after N years', () => {
    // $12,000/yr, 3%: after 10 increases compound = 12,000 × 1.03^10 = 16,127.00; simple = 12,000 × 1.30 = 15,600
    expect(pensionAnnualInYear(pen(), 10)).toBeCloseTo(12_000 * 1.03 ** 10, 6);
    expect(pensionAnnualInYear(pen(), 10)).toBeCloseTo(16_127.0, 1);
    expect(pensionAnnualInYear(pen({ colaType: 'simple' }), 10)).toBeCloseTo(15_600, 9);
    expect(pensionAnnualInYear(pen({ colaType: 'simple' }), 1)).toBeCloseTo(12_360, 9);
    expect(pensionAnnualInYear(pen({ colaType: 'compound' }), 2)).toBeCloseTo(12_730.8, 9);
    expect(pensionAnnualInYear(pen({ colaType: 'simple' }), 2)).toBeCloseTo(12_720, 9);
  });
  it('delay: colaStartsAfterYears = 1 ⇒ first raise in the 3rd payment year', () => {
    const p = pen({ colaType: 'simple', colaStartsAfterYears: 1 });
    expect([0, 1, 2, 3].map((k) => colaIncreases(p, k))).toEqual([0, 0, 1, 2]);
    expect(pensionAnnualInYear(p, 1)).toBeCloseTo(12_000, 9);
    expect(pensionAnnualInYear(p, 2)).toBeCloseTo(12_360, 9);
    expect(pensionAnnualInYear(p, 11)).toBeCloseTo(15_600, 9);
  });
  it('in the engine: simple 3% with a one-year delay, nominal', () => {
    const r = runDeterministic(makeInput({ incomeStreams: [pen({ colaType: 'simple', colaStartsAfterYears: 1 })], assumptions: { inflationPct: 2 } }));
    expect(Array.from(r.income.nominal.pensions.slice(0, 4))).toEqual([12_000, 12_000, 12_360, 12_720].map((x) => expect.closeTo(x, 6)));
  });
});

const state = (choice: AccountPlan['stateChoice'], o: Partial<AccountPlan> = {}) => account({
  id: 'st', name: 'State plan', type: 'state_dc', taxTreatment: 'pretax', balance: 17_000, stateChoice: choice, linkedPensionId: 'pen', ...o,
});
const run = (choice: AccountPlan['stateChoice'], o: Partial<AccountPlan> = {}) => runDeterministicDetailed(makeInput({
  accounts: [account({ id: 'tx', balance: 100_000 }), state(choice, o)],
  incomeStreams: [pen({ colaPct: 0 })],
  returns: { usLarge: 5 },
  assumptions: { horizonAge: 66 },
}));

describe('state plan linked to a pension', () => {
  it('pension option: balance excluded from projections, pension paid — no double count', () => {
    const d = run('pension');
    // total = only the taxable account (100k × 1.05) + the pension income saved as surplus (12,000 × 1.05)
    expect(d.result.fan.nominal.p50[0]).toBeCloseTo(100_000 * 1.05 + 12_000 * 1.05, 6);
    expect(d.balances.st).toBeUndefined();
    expect(d.result.income.nominal.pensions[0]).toBeCloseTo(12_000, 6);
    const s = d.result.accounts.find((a) => a.accountId === 'st')!;
    expect(s.balanceAtRetirement).toBe(0);
    expect(s.pensionContributions).toBe(17_000);
    expect(d.result.balanceAtRetirement.nominal.p50).toBe(100_000);
    expect(d.result.warnings.some((w) => w.includes('$17,000') && w.includes('DB pension'))).toBe(true);
  });
  it('refund option: the linked pension is never paid; the refund happens', () => {
    const d = run('refundOfContributions', { refundAmount: 17_000, refundAtAge: 65, refundDestination: 'taxable' });
    expect(Array.from(d.result.income.nominal.pensions).every((x) => x === 0)).toBe(true);
    // 2024: age 65 at year end ⇒ refund of 17,000 to taxable (0% tax in fixtures)
    expect(d.balances.tx[0]).toBeCloseTo(100_000 * 1.05 + 17_000, 6);
    expect(d.result.balanceAtRetirement.nominal.p50).toBe(117_000); // plan-start balances incl. the contributions
  });
  it('dc option: linked pension still paid and balance projected', () => {
    const d = run('dc');
    expect(d.result.income.nominal.pensions[0]).toBeCloseTo(12_000, 6);
    expect(d.balances.st[0]).toBeCloseTo(17_000 * 1.05, 6);
  });
  it('pension option without a linked pension: not counted, warning raised', () => {
    const d = run('pension', { linkedPensionId: undefined });
    expect(d.result.warnings.some((w) => w.includes('no pension stream is linked'))).toBe(true);
    expect(d.result.income.nominal.pensions[0]).toBeCloseTo(12_000, 6); // unlinked streams are unaffected
  });
  it('unlinked pensions are unaffected by a refund elsewhere', () => {
    const r = runDeterministic(makeInput({
      accounts: [state('refundOfContributions', { linkedPensionId: 'other' })],
      incomeStreams: [pen({ colaPct: 0 })],
      assumptions: { horizonAge: 66 },
    }));
    expect(r.income.nominal.pensions[0]).toBeCloseTo(12_000, 6);
  });
});
