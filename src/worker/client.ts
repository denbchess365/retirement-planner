// Main-thread wrapper around the engine worker (PLAN.md §6).
//
// - Every run gets an increasing runId; messages carrying any other runId are ignored.
// - Only one run is in flight. Starting a new run while one is still busy (computing its result or its
//   sustainable-income follow-up) TERMINATES the worker and spawns a fresh one: the engine loop is
//   synchronous, so this is the only reliable way to stop it (no SharedArrayBuffer on GitHub Pages).
//   The replaced run's promise rejects with EngineRunError reason 'superseded'.
// - The worker factory is injectable for tests.

import type { RunResult } from '../engine/types';
import type { FromWorker, RunRequest, ToWorker } from './protocol';

export interface WorkerLike {
  postMessage(message: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((ev: MessageEvent<FromWorker>) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
}
export type WorkerFactory = () => WorkerLike;

export interface RunProgress { done: number; total: number; partial?: Extract<FromWorker, { type: 'progress' }>['partial'] }
export type ProgressCallback = (p: RunProgress) => void;
export type SustainableCallback = (monthlyToday: number) => void;

export type EngineRunErrorReason = 'superseded' | 'cancelled' | 'disposed' | 'failed';
export class EngineRunError extends Error {
  constructor(readonly reason: EngineRunErrorReason, message: string = reason) {
    super(message);
    this.name = 'EngineRunError';
  }
}
/** True for runs that were replaced/cancelled/disposed — these are expected and should be ignored by the UI. */
export const isSuperseded = (e: unknown): boolean =>
  e instanceof EngineRunError && e.reason !== 'failed';

interface InFlight {
  runId: number;
  phase: 'result' | 'sustainable';
  resolve: (r: RunResult) => void;
  reject: (e: Error) => void;
  onProgress?: ProgressCallback;
  onSustainable?: SustainableCallback;
  wantSustainable: boolean;
}

export class EngineClient {
  private worker: WorkerLike | null = null;
  private latestRunId = 0;
  private inflight: InFlight | null = null;
  private disposed = false;
  /** Number of workers spawned (diagnostics/tests). */
  spawnCount = 0;

  constructor(private readonly factory: WorkerFactory) {}

  /** Id of the most recently started run (0 before the first run). */
  get currentRunId(): number {
    return this.latestRunId;
  }
  get busy(): boolean {
    return this.inflight !== null;
  }

  /**
   * Run the engine. Resolves with the result; rejects with EngineRunError('superseded') if another run
   * starts first, ('cancelled') on cancel(), or ('failed') on an engine error.
   * `onSustainable` fires later (after the promise resolves) when req.want.sustainable is set.
   */
  run(req: RunRequest, onProgress?: ProgressCallback, onSustainable?: SustainableCallback): Promise<RunResult> {
    if (this.disposed) return Promise.reject(new EngineRunError('disposed', 'EngineClient disposed'));
    if (this.inflight) this.stopWorker('superseded');
    const runId = ++this.latestRunId;
    const worker = this.ensureWorker();
    return new Promise<RunResult>((resolve, reject) => {
      this.inflight = {
        runId, phase: 'result', resolve, reject, onProgress, onSustainable, wantSustainable: req.want.sustainable,
      };
      try {
        worker.postMessage({ type: 'run', runId, ...req });
      } catch (e) {
        this.inflight = null;
        reject(new EngineRunError('failed', (e as Error)?.message ?? String(e)));
      }
    });
  }

  /** Stop the current run (if any). Its promise rejects with reason 'cancelled'. */
  cancel(): void {
    if (this.inflight) this.stopWorker('cancelled');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopWorker('disposed');
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const w = this.factory();
    this.spawnCount++;
    w.onmessage = (ev) => this.onMessage(w, ev.data);
    w.onerror = (ev) => {
      if (w !== this.worker) return;
      ev.preventDefault?.();
      const cur = this.inflight;
      this.inflight = null;
      this.worker = null;
      w.terminate();
      cur?.reject(new EngineRunError('failed', ev.message || 'Engine worker crashed'));
    };
    this.worker = w;
    return w;
  }

  private stopWorker(reason: EngineRunErrorReason): void {
    const cur = this.inflight;
    this.inflight = null;
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
    // A run already resolved and only waiting for its sustainable follow-up just loses that callback.
    if (cur && cur.phase === 'result') cur.reject(new EngineRunError(reason));
  }

  private onMessage(from: WorkerLike, msg: FromWorker): void {
    const cur = this.inflight;
    if (from !== this.worker || !cur || msg.runId !== cur.runId) return; // stale
    switch (msg.type) {
      case 'progress':
        if (cur.phase === 'result') cur.onProgress?.({ done: msg.done, total: msg.total, partial: msg.partial });
        break;
      case 'result':
        if (cur.phase !== 'result') return;
        if (cur.wantSustainable) cur.phase = 'sustainable';
        else this.inflight = null;
        cur.resolve(msg.result);
        break;
      case 'sustainable':
        this.inflight = null;
        cur.onSustainable?.(msg.monthlyToday);
        break;
      case 'error':
        this.inflight = null;
        if (cur.phase === 'result') cur.reject(new EngineRunError('failed', msg.message));
        break;
    }
  }
}

/** The real thing: a module worker bundled by Vite. */
export function createEngineClient(): EngineClient {
  return new EngineClient(
    () => new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
  );
}

export interface Debounced<A extends unknown[]> {
  (...args: A): void;
  cancel(): void;
  flush(): void;
}

/** Trailing-edge debounce (slider `input` events: 120 ms). */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): Debounced<A> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastArgs: A | null = null;
  const d = ((...args: A) => {
    lastArgs = args;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const a = lastArgs!;
      lastArgs = null;
      fn(...a);
    }, ms);
  }) as Debounced<A>;
  d.cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    lastArgs = null;
  };
  d.flush = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    const a = lastArgs!;
    lastArgs = null;
    fn(...a);
  };
  return d;
}
