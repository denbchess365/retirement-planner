// QA — Monte Carlo / historical: determinism, ordering, bootstrap structure, properties, real-data sanity, perf.
import { describe, expect, it } from 'vitest';
import { runDeterministic, runHistorical, runMonteCarlo, sustainableIncome } from '../../src/engine';
import { getMarket } from '../../src/engine/marketData';
import { demoStore } from '../../src/model/defaults';
import { buildPlanInput } from '../../src/model/buildPlanInput';
import type { RunResult } from '../../src/engine/types';
import type { StoreSnapshot } from '../../src/model/schema';
import { account, allFinite, fixtureMarket, holding, input, neutralStore } from './helpers';

const demoInput = (mut?: (s: StoreSnapshot) => void) => {
  const s = demoStore('2026-01-01');
  mut?.(s);
  return buildPlanInput(s, undefined, '2026-01-01');
};

const X = [0.3, -0.2, 0.1, -0.15, 0.25, 0.05, -0.3, 0.2, 0.0, 0.12];
/** 10 years; stocks = x, both bond series = −x, CPI 0 → a 50/50 stock/bond mix earns exactly 0 every year
 *  *only if* all series are drawn from the same calendar year. */
const anti = () => fixtureMarket(1928, X.map((x) => ({ sp500: x, smallCap: x, intl: x, tbond10: -x, baa: -x, tbill: 0, cpi: 0 })));

function oneAccount(holdings: ReturnType<typeof holding>[], bal = 100_000, horizonAge = 95) {
  const s = neutralStore({ ret: 0, born: 1960, retire: 60 });
  s.assumptions.horizonAge = horizonAge;
  s.accounts = [account({ id: 'tx', type: 'taxable', taxTreatment: 'taxable', balance: bal, holdings })];
  return input(s);
}

function ordered(r: RunResult) {
  for (const mode of ['nominal', 'real'] as const) {
    const f = r.fan[mode];
    for (let t = 0; t < f.p50.length; t++) {
      expect(f.p10[t]).toBeLessThanOrEqual(f.p25[t] + 1e-6);
      expect(f.p25[t]).toBeLessThanOrEqual(f.p50[t] + 1e-6);
      expect(f.p50[t]).toBeLessThanOrEqual(f.p75[t] + 1e-6);
      expect(f.p75[t]).toBeLessThanOrEqual(f.p90[t] + 1e-6);
    }
    const b = r.balanceAtRetirement[mode];
    expect(b.p10 <= b.p25 && b.p25 <= b.p50 && b.p50 <= b.p75 && b.p75 <= b.p90).toBe(true);
  }
}

describe('bootstrap structure (fixture market)', () => {
  it('a 50/50 stock/bond account with perfectly anti-correlated series stays flat in every sim ⇒ whole years are drawn together', () => {
    const r = runMonteCarlo(oneAccount([holding('usLarge', 50), holding('usBonds', 50)]), anti(), { sims: 500, seed: 7 });
    for (const k of ['p10', 'p90'] as const) for (let t = 0; t < r.fan.nominal[k].length; t++) expect(r.fan.nominal[k][t]).toBeCloseTo(100_000, 4);
  });

  it('100% stocks vs 100% bonds (same seed): stock p90 path is the bond p10 path mirrored, i.e. outcomes differ (spread > 0)', () => {
    const st = runMonteCarlo(oneAccount([holding('usLarge')]), anti(), { sims: 500, seed: 7 });
    const bd = runMonteCarlo(oneAccount([holding('usBonds')]), anti(), { sims: 500, seed: 7 });
    expect(st.fan.nominal.p90[5]).toBeGreaterThan(st.fan.nominal.p10[5]);
    expect(bd.fan.nominal.p90[5]).toBeGreaterThan(bd.fan.nominal.p10[5]);
  });

  it('each MC year value is one of the fixture years (1-year return of 100% stocks ∈ {1+x})', () => {
    const r = runMonteCarlo(oneAccount([holding('usLarge')]), anti(), { sims: 300, seed: 3 });
    const allowed = X.map((x) => 100_000 * (1 + x));
    for (const k of ['p10', 'p25', 'p50', 'p75', 'p90'] as const) {
      const v = r.fan.nominal[k][0];
      expect(allowed.some((a) => Math.abs(a - v) < 1e-6), `${k}=${v}`).toBe(true);
    }
  });

  it("bootstrapEra 'fullDataOnly' never draws proxied years", () => {
    const rows = [...Array(5).fill({ sp500: -0.5 }), ...Array(5).fill({ sp500: 0.1 })].map((r) => ({ ...r, intl: r.sp500 }));
    const m = fixtureMarket(1928, rows, { intl: [1928, 1929, 1930, 1931, 1932] });
    const inp = oneAccount([holding('usLarge')]);
    inp.assumptions.bootstrapEra = 'fullDataOnly';
    const r = runMonteCarlo(inp, m, { sims: 300, seed: 11 });
    const n = r.fan.nominal.p10.length;
    expect(r.fan.nominal.p10[n - 1]).toBeCloseTo(100_000 * 1.1 ** n, 0);
    inp.assumptions.bootstrapEra = 'all';
    const r2 = runMonteCarlo(inp, m, { sims: 300, seed: 11 });
    expect(r2.fan.nominal.p10[n - 1]).toBeLessThan(100_000 * 1.1 ** n * 0.5);
  });

  it('bootstrap block of 2 years: draws are consecutive (circular) years', () => {
    // years alternate +100% / −50%: any block of consecutive years over an even count → product 1
    const rows = Array.from({ length: 10 }, (_, i) => ({ sp500: i % 2 === 0 ? 1.0 : -0.5 }));
    const m = fixtureMarket(1928, rows);
    const inp = oneAccount([holding('usLarge')]);
    inp.assumptions.bootstrapBlockYears = 2;
    const r = runMonteCarlo(inp, m, { sims: 200, seed: 5 });
    // with 2-year consecutive blocks each block multiplies by exactly 1.0 → every even step = 100,000
    for (let t = 1; t < r.fan.nominal.p50.length; t += 2) {
      expect(r.fan.nominal.p10[t]).toBeCloseTo(100_000, 4);
      expect(r.fan.nominal.p90[t]).toBeCloseTo(100_000, 4);
    }
  });
});

describe('historical backtest (fixture market)', () => {
  it('window count = number of data years; window s uses year s first and wraps circularly', () => {
    const m = anti();
    const inp = oneAccount([holding('usLarge')], 100_000, 98); // horizon 1960+98 → 2058 → 33 steps
    const r = runHistorical(inp, m);
    const w = r.historical!.windows;
    expect(w).toHaveLength(10);
    expect(r.sims).toBe(10);
    const steps = r.calendarYears.length;
    for (const win of w) {
      let ref = 100_000;
      for (let t = 0; t < steps; t++) ref *= 1 + X[(win.startYear - 1928 + t) % 10];
      expect(win.endBalance).toBeCloseTo(ref, 3);
      expect(win.wrapped).toBe(true);
    }
    expect(r.historical!.best.endBalance).toBe(Math.max(...w.map((x) => x.endBalance)));
    expect(r.historical!.worst.endBalance).toBe(Math.min(...w.map((x) => x.endBalance)));
  });
});

describe('Monte Carlo on real bundled data (demoStore)', () => {
  const m = getMarket();

  it('real market data: 1928–2025 contiguous, spot checks (1931, 2008, 2022)', () => {
    expect(m.firstYear).toBe(1928);
    expect(m.lastYear).toBeGreaterThanOrEqual(2025);
    expect(m.years.length).toBe(m.lastYear - m.firstYear + 1);
    for (let i = 1; i < m.years.length; i++) expect(m.years[i] - m.years[i - 1]).toBe(1);
    expect(allFinite(m.matrix)).toBe(true);
    const v = (y: number, id: keyof typeof m.seriesIndex) => m.matrix[(y - m.firstYear) * 7 + m.seriesIndex[id]];
    expect(v(1931, 'sp500')).toBeCloseTo(-0.438, 2);
    expect(v(2008, 'sp500')).toBeCloseTo(-0.366, 2);
    expect(v(2008, 'tbond10')).toBeCloseTo(0.201, 2);
    expect(v(2022, 'sp500')).toBeCloseTo(-0.181, 2);
    expect(v(2022, 'tbond10')).toBeCloseTo(-0.178, 2);
    expect(v(2022, 'cpi')).toBeCloseTo(0.065, 2);
  });

  it('determinism: same seed ⇒ identical; different seed ⇒ different', () => {
    const inp = demoInput();
    const a = runMonteCarlo(inp, m, { sims: 500, seed: 42 });
    const b = runMonteCarlo(inp, m, { sims: 500, seed: 42 });
    const c = runMonteCarlo(inp, m, { sims: 500, seed: 43 });
    expect(Array.from(a.fan.nominal.p50)).toEqual(Array.from(b.fan.nominal.p50));
    expect(a.successPct).toBe(b.successPct);
    expect(Array.from(a.fan.nominal.p50)).not.toEqual(Array.from(c.fan.nominal.p50));
  });

  it('percentiles ordered every year (nominal and real); everything finite', () => {
    const r = runMonteCarlo(demoInput(), m, { sims: 1000, seed: 1 });
    ordered(r);
    expect(allFinite(r.fan.real.p50)).toBe(true);
  });

  it('more sims do not change results grossly (1,000 vs 5,000: success ±5 pts, median ±10%)', () => {
    const a = runMonteCarlo(demoInput(), m, { sims: 1000, seed: 42 });
    const b = runMonteCarlo(demoInput(), m, { sims: 5000, seed: 42 });
    expect(Math.abs(a.successPct - b.successPct)).toBeLessThanOrEqual(5);
    expect(Math.abs(a.balanceAtRetirement.real.p50 / b.balanceAtRetirement.real.p50 - 1)).toBeLessThan(0.1);
  });

  it('property: more contribution ⇒ ≥ median balance at retirement (CRN)', () => {
    const lo = runMonteCarlo(demoInput(), m, { sims: 1000, seed: 42 });
    const hi = runMonteCarlo(demoInput((s) => { (s.accounts[0].contributions!.employee as { pct: number }).pct = 12; }), m, { sims: 1000, seed: 42 });
    expect(hi.balanceAtRetirement.nominal.p50).toBeGreaterThanOrEqual(lo.balanceAtRetirement.nominal.p50);
    expect(hi.successPct).toBeGreaterThanOrEqual(lo.successPct);
  });

  it('property: higher spending ⇒ ≤ success (monotone over 5k..12k/mo)', () => {
    let prev = 101;
    for (const goal of [5_000, 7_000, 9_000, 12_000]) {
      const r = runMonteCarlo(demoInput((s) => { s.assumptions.spendingGoalMonthlyToday = goal; }), m, { sims: 1000, seed: 42 });
      expect(r.successPct).toBeLessThanOrEqual(prev);
      prev = r.successPct;
    }
  });

  it('property: real ≤ nominal when inflation > 0 (deterministic) ', () => {
    const r = runDeterministic(demoInput());
    for (let t = 0; t < r.fan.real.p50.length; t++) expect(r.fan.real.p50[t]).toBeLessThanOrEqual(r.fan.nominal.p50[t] + 1e-6);
  });

  it('property: claiming SS at 62 gives less lifetime (real) SS than 70 at a 95 horizon', () => {
    const tot = (age: number) => {
      const r = runDeterministic(demoInput((s) => { for (const x of s.incomeStreams) if (x.kind === 'socialSecurity') x.claimAge = age; }));
      return r.income.real.ssMe.reduce((a, b) => a + b, 0);
    };
    expect(tot(62)).toBeLessThan(tot(70));
  });

  it('property: sustainable income (det.) is the spending that just succeeds', () => {
    const inp = demoInput((s) => { s.assumptions.method = 'deterministic'; });
    const sus = sustainableIncome(inp, null);
    const ok = runDeterministic(demoInput((s) => { s.assumptions.spendingGoalMonthlyToday = sus - 1; }));
    const bad = runDeterministic(demoInput((s) => { s.assumptions.spendingGoalMonthlyToday = sus + 50; }));
    expect(ok.successPct).toBe(100);
    expect(bad.successPct).toBe(0);
  });

  it('sanity: demoStore headline outputs are plausible (logged for the QA report)', () => {
    const inp = demoInput();
    const det = runDeterministic(inp);
    const mc = runMonteCarlo(inp, m, { sims: 5000, seed: 42 });
    const hist = runHistorical(inp, m);
    const sus = sustainableIncome(inp, m, { sims: 1000 });
    const out = {
      det: { success: det.successPct, balAtRetReal: Math.round(det.balanceAtRetirement.real.p50), endReal: Math.round(det.fan.real.p50[det.horizonYearIdx]) },
      mc: { success: mc.successPct, balAtRetRealP10: Math.round(mc.balanceAtRetirement.real.p10), balAtRetRealP50: Math.round(mc.balanceAtRetirement.real.p50), balAtRetRealP90: Math.round(mc.balanceAtRetirement.real.p90), depletionP10: mc.depletionAgeMe.p10 },
      hist: { success: hist.successPct, windows: hist.sims, worst: hist.historical!.worst.startYear, best: hist.historical!.best.startYear },
      sustainableMonthlyToday: Math.round(sus),
      warnings: mc.warnings.length,
    };
    console.log('QA demo headline', JSON.stringify(out));
    expect(mc.successPct).toBeGreaterThan(0);
    expect(mc.successPct).toBeLessThan(100);
    expect(hist.sims).toBe(m.lastYear - m.firstYear + 1);
    // balance at retirement (real, today's $) between $1M and $5M for this household
    expect(mc.balanceAtRetirement.real.p50).toBeGreaterThan(1_000_000);
    expect(mc.balanceAtRetirement.real.p50).toBeLessThan(5_000_000);
    expect(sus).toBeGreaterThan(3_000);
    expect(sus).toBeLessThan(15_000);
  });

  it('performance: 5,000-sim MC on demoStore with real data < 3 s', () => {
    const inp = demoInput();
    runMonteCarlo(inp, m, { sims: 200, seed: 1 }); // warm-up
    const t0 = performance.now();
    runMonteCarlo(inp, m, { sims: 5000, seed: 42 });
    const ms = performance.now() - t0;
    console.log(`QA perf: 5000-sim MC = ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(3000);
  });
});
