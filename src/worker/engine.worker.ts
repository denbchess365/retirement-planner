// Engine worker entry (PLAN.md §6). Runs the pure engine off the main thread.
//
// Cancellation model: the engine runs synchronously, so this worker cannot receive messages while a
// run is in progress (and SharedArrayBuffer is unavailable on GitHub Pages: no COOP/COEP headers).
// The primary mechanism is therefore in client.ts: a stale run is stopped by terminating this worker
// and spawning a fresh one. Here we additionally yield to the event loop between the main result and
// the (expensive) sustainable-income search, so a 'cancel' or newer 'run' queued meanwhile is honoured.

import { runDeterministic, runHistorical, runMonteCarlo, sustainableIncome } from '../engine/run';
import { getMarket } from '../engine/marketData';
import type { RunResult } from '../engine/types';
import { AbortedError } from '../engine/types';
import type { FromWorker, RunRequest, ToWorker } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let currentRunId = 0;
const cancelled = new Set<number>();
const isStale = (runId: number) => runId !== currentRunId || cancelled.has(runId);

function post(msg: FromWorker, transfer: Transferable[] = []): void {
  ctx.postMessage(msg, transfer);
}

/** Collect the ArrayBuffers behind every typed array in the result so they are moved, not copied. */
export function collectTransferables(value: unknown, out = new Set<ArrayBuffer>()): ArrayBuffer[] {
  if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer) out.add(value.buffer);
  } else if (Array.isArray(value)) {
    for (const v of value) collectTransferables(v, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectTransferables(v, out);
  }
  return [...out];
}

/** Yield one macrotask so queued messages are delivered (MessageChannel is faster than setTimeout). */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(null);
  });
}

async function handleRun(runId: number, req: RunRequest): Promise<void> {
  const market = getMarket();
  let result: RunResult;
  switch (req.method) {
    case 'deterministic':
      result = runDeterministic(req.input);
      break;
    case 'historical':
      result = runHistorical(req.input, market);
      if (!req.want.historicalDetail && result.historical) result.historical = { ...result.historical, windows: [] };
      break;
    case 'monteCarlo':
      result = runMonteCarlo(req.input, market, {
        sims: req.sims,
        seed: req.seed,
        chunkSize: 250,
        onChunk: (done, total) => post({ type: 'progress', runId, done, total }),
        shouldAbort: () => isStale(runId),
      });
      break;
    default:
      throw new Error(`Unknown method: ${String((req as { method: unknown }).method)}`);
  }
  if (isStale(runId)) return;
  post({ type: 'result', runId, result }, collectTransferables(result));

  if (!req.want.sustainable) return;
  await yieldToEventLoop();
  if (isStale(runId)) return;
  const monthlyToday = sustainableIncome(req.input, market, { seed: req.seed, shouldAbort: () => isStale(runId) });
  if (isStale(runId)) return;
  post({ type: 'sustainable', runId, monthlyToday });
}

ctx.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  if (msg.type === 'cancel') {
    cancelled.add(msg.runId);
    return;
  }
  if (msg.type !== 'run') return;
  const { runId, type: _t, ...req } = msg;
  void _t;
  currentRunId = runId;
  cancelled.clear();
  handleRun(runId, req).catch((e: unknown) => {
    if (e instanceof AbortedError || isStale(runId)) return;
    post({ type: 'error', runId, message: e instanceof Error ? e.message : String(e) });
  });
};
