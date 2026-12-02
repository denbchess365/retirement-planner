// Run controllers: the dashboard's main run (re-run when the plan changes) and helpers for
// What-If / compare runs. All engine work goes through the worker (createEngineClient).
import { effect, signal } from '@preact/signals';
import type { PlanInput, RunResult } from '../engine/types';
import type { ReturnMethod } from '../model/schema';
import { createEngineClient, debounce, isSuperseded, type EngineClient } from '../worker/client';
import type { RunRequest } from '../worker/protocol';
import { planInput } from './state';

export const mainResult = signal<RunResult | null>(null);
export const mainSustainable = signal<number | null>(null);
export const mainRunning = signal(false);
export const mainProgress = signal(0);
export const mainError = signal<string | null>(null);
/** Run key of the plan behind mainResult (used to reuse it as What-If baseline). */
export const mainKey = signal('');

/** Plan identity for re-run decisions: display mode does not change the run. */
export function runKey(input: PlanInput): string {
  return JSON.stringify({ ...input, assumptions: { ...input.assumptions, displayMode: undefined } });
}

export function requestFor(input: PlanInput, sims?: number, sustainable = true): RunRequest {
  const a = input.assumptions;
  return {
    input,
    method: a.method,
    sims: sims ?? a.simCount,
    seed: a.seed,
    want: { sustainable, historicalDetail: a.method === 'historical' },
  };
}

let started = false;

export function startMainRunController(): void {
  if (started) return;
  started = true;
  const client = createEngineClient();
  let pendingKey = '';
  const go = debounce((input: PlanInput, key: string) => {
    mainRunning.value = true;
    mainProgress.value = 0;
    mainError.value = null;
    mainSustainable.value = null;
    client
      .run(
        requestFor(input),
        (p) => { mainProgress.value = p.total ? p.done / p.total : 0; },
        (m) => { mainSustainable.value = m; },
      )
      .then((r) => {
        mainResult.value = r;
        mainKey.value = key;
        mainRunning.value = false;
      })
      .catch((e) => {
        if (isSuperseded(e)) return;
        mainRunning.value = false;
        mainError.value = (e as Error).message ?? String(e);
      });
  }, 250);
  effect(() => {
    const input = planInput.value;
    if (!input) return;
    const key = runKey(input);
    if (key === pendingKey) return;
    pendingKey = key;
    mainRunning.value = true;
    go(input, key);
  });
}

export interface FullRun { result: RunResult; sustainable: number | null }

/**
 * Run and (optionally) wait for the sustainable-income follow-up. Resolves null when superseded.
 * Note: a run superseded during its sustainable phase never calls back, so `gen` lets callers drop it.
 */
export function runFull(client: EngineClient, req: RunRequest): Promise<FullRun | null> {
  return new Promise((resolve, reject) => {
    let result: RunResult | null = null;
    client
      .run(req, undefined, (m) => resolve({ result: result!, sustainable: m }))
      .then((r) => {
        result = r;
        if (!req.want.sustainable) resolve({ result: r, sustainable: null });
      })
      .catch((e) => (isSuperseded(e) ? resolve(null) : reject(e)));
  });
}

export type { ReturnMethod };
