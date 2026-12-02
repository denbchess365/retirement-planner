// Performance budget (PLAN §5.11): 5,000 MC sims on a realistic household, synthetic 98-year market.
import { describe, expect, it } from 'vitest';
import { syntheticMarket } from './fixtures';
import { runMonteCarlo } from '../../src/engine/run';
import { buildPlanInput } from '../../src/model/buildPlanInput';
import { demoStore } from '../../src/model/defaults';

describe('performance', () => {
  it('5,000 Monte Carlo sims in < 3 s', () => {
    const store = demoStore('2026-01-01');
    store.household.people.me.birthYear = 1985;   // ~60-year horizon
    store.household.people.wife.birthYear = 1987;
    const input = buildPlanInput(store);
    const market = syntheticMarket(98, 1);
    runMonteCarlo(input, market, { sims: 200, seed: 1 }); // warm-up (JIT)
    const t0 = performance.now();
    const r = runMonteCarlo(input, market, { sims: 5000, seed: 42 });
    const ms = performance.now() - t0;
    console.log(`perf: 5000 sims × ${r.horizonYearIdx + 1} years × ${input.accounts.length} accounts: ${ms.toFixed(0)} ms`);
    expect(r.sims).toBe(5000);
    expect(ms).toBeLessThan(3000);
  });
});
