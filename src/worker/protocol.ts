// FROZEN CONTRACT — main thread <-> engine worker messages (PLAN.md §6).

import type { ReturnMethod } from '../model/schema';
import type { PlanInput, RunResult, RunResultLite } from '../engine/types';

export interface RunRequest {
  input: PlanInput;
  method: ReturnMethod;
  sims: number;          // ignored for deterministic/historical
  seed: number;
  want: { sustainable: boolean; historicalDetail: boolean };
}

export type ToWorker =
  | ({ type: 'run'; runId: number } & RunRequest)
  | { type: 'cancel'; runId: number };

export type FromWorker =
  | { type: 'progress'; runId: number; done: number; total: number; partial?: RunResultLite }
  | { type: 'result'; runId: number; result: RunResult }   // typed arrays are transferred
  | { type: 'sustainable'; runId: number; monthlyToday: number }
  | { type: 'error'; runId: number; message: string };
