import { afterEach, describe, expect, it, vi } from 'vitest';
import { EngineClient, EngineRunError, debounce, isSuperseded, type WorkerLike } from '../../src/worker/client';
import type { FromWorker, RunRequest, ToWorker } from '../../src/worker/protocol';
import type { RunResult } from '../../src/engine/types';

class FakeWorker implements WorkerLike {
  onmessage: ((ev: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  sent: ToWorker[] = [];
  terminated = false;
  postMessage(m: ToWorker) { this.sent.push(m); }
  terminate() { this.terminated = true; }
  emit(m: FromWorker) { this.onmessage?.({ data: m } as MessageEvent<FromWorker>); }
  get lastRunId() { return this.sent.at(-1)!.runId; }
}

function setup() {
  const workers: FakeWorker[] = [];
  const client = new EngineClient(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  return { client, workers };
}

const req = (sustainable = false): RunRequest => ({
  input: {} as RunRequest['input'], method: 'monteCarlo', sims: 500, seed: 42,
  want: { sustainable, historicalDetail: false },
});
const result = (successPct: number) => ({ successPct } as unknown as RunResult);

describe('EngineClient', () => {
  it('resolves a run with its result and reports progress', async () => {
    const { client, workers } = setup();
    const progress = vi.fn();
    const p = client.run(req(), progress);
    const w = workers[0];
    expect(w.sent[0]).toMatchObject({ type: 'run', runId: 1, method: 'monteCarlo', sims: 500 });
    w.emit({ type: 'progress', runId: 1, done: 250, total: 500 });
    w.emit({ type: 'result', runId: 1, result: result(91) });
    await expect(p).resolves.toMatchObject({ successPct: 91 });
    expect(progress).toHaveBeenCalledWith({ done: 250, total: 500, partial: undefined });
    expect(client.busy).toBe(false);
  });

  it('reuses an idle worker for sequential runs', async () => {
    const { client, workers } = setup();
    const p1 = client.run(req());
    workers[0].emit({ type: 'result', runId: 1, result: result(1) });
    await p1;
    const p2 = client.run(req());
    workers[0].emit({ type: 'result', runId: 2, result: result(2) });
    await expect(p2).resolves.toMatchObject({ successPct: 2 });
    expect(workers.length).toBe(1);
    expect(workers[0].terminated).toBe(false);
  });

  it('a new run while one is in flight terminates the worker, respawns, and rejects the old run as superseded', async () => {
    const { client, workers } = setup();
    const p1 = client.run(req());
    const p2 = client.run(req());
    await expect(p1).rejects.toMatchObject({ name: 'EngineRunError', reason: 'superseded' });
    expect(workers.length).toBe(2);
    expect(workers[0].terminated).toBe(true);
    expect(workers[1].lastRunId).toBe(2);
    // A late message from the dead worker (or with the old runId) is ignored.
    workers[0].emit({ type: 'result', runId: 1, result: result(1) });
    workers[1].emit({ type: 'result', runId: 1, result: result(1) });
    workers[1].emit({ type: 'progress', runId: 1, done: 1, total: 2 });
    workers[1].emit({ type: 'result', runId: 2, result: result(2) });
    await expect(p2).resolves.toMatchObject({ successPct: 2 });
    expect(client.spawnCount).toBe(2);
  });

  it('rapid successive runs: only the last resolves', async () => {
    const { client, workers } = setup();
    const ps = [1, 2, 3, 4].map(() => client.run(req()));
    const settled = Promise.allSettled(ps);
    workers.at(-1)!.emit({ type: 'result', runId: 4, result: result(4) });
    const r = await settled;
    expect(r.slice(0, 3).every((x) => x.status === 'rejected' && isSuperseded(x.reason))).toBe(true);
    expect(r[3]).toMatchObject({ status: 'fulfilled', value: { successPct: 4 } });
    expect(workers.length).toBe(4);
  });

  it('delivers sustainable income after the result; a new run during that phase terminates without rejecting the resolved run', async () => {
    const { client, workers } = setup();
    const onSust = vi.fn();
    const p1 = client.run(req(true), undefined, onSust);
    workers[0].emit({ type: 'result', runId: 1, result: result(90) });
    await expect(p1).resolves.toMatchObject({ successPct: 90 });
    expect(client.busy).toBe(true); // still computing sustainable income
    workers[0].emit({ type: 'sustainable', runId: 1, monthlyToday: 7000 });
    expect(onSust).toHaveBeenCalledWith(7000);
    expect(client.busy).toBe(false);

    const onSust2 = vi.fn();
    const p2 = client.run(req(true), undefined, onSust2);
    workers[0].emit({ type: 'result', runId: 2, result: result(80) });
    await p2;
    const p3 = client.run(req());               // supersedes run 2's sustainable search
    expect(workers[0].terminated).toBe(true);
    workers[0].emit({ type: 'sustainable', runId: 2, monthlyToday: 1 });
    expect(onSust2).not.toHaveBeenCalled();
    workers[1].emit({ type: 'result', runId: 3, result: result(3) });
    await expect(p3).resolves.toBeTruthy();
  });

  it('engine errors reject with reason failed', async () => {
    const { client, workers } = setup();
    const p = client.run(req());
    workers[0].emit({ type: 'error', runId: 1, message: 'boom' });
    await expect(p).rejects.toMatchObject({ reason: 'failed', message: 'boom' });
    expect(isSuperseded(await p.catch((e) => e))).toBe(false);
  });

  it('a worker crash rejects the run and the next run gets a fresh worker', async () => {
    const { client, workers } = setup();
    const p = client.run(req());
    workers[0].onerror!({ message: 'crash', preventDefault() {} } as ErrorEvent);
    await expect(p).rejects.toMatchObject({ reason: 'failed' });
    const p2 = client.run(req());
    expect(workers.length).toBe(2);
    workers[1].emit({ type: 'result', runId: 2, result: result(2) });
    await expect(p2).resolves.toBeTruthy();
  });

  it('cancel() and dispose()', async () => {
    const { client, workers } = setup();
    const p = client.run(req());
    client.cancel();
    await expect(p).rejects.toMatchObject({ reason: 'cancelled' });
    expect(workers[0].terminated).toBe(true);
    client.cancel(); // idle: no-op
    const p2 = client.run(req());
    client.dispose();
    await expect(p2).rejects.toMatchObject({ reason: 'disposed' });
    await expect(client.run(req())).rejects.toBeInstanceOf(EngineRunError);
  });
});

describe('debounce', () => {
  afterEach(() => vi.useRealTimers());
  it('calls once with the last args after the quiet period; cancel and flush', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const d = debounce(fn, 120);
    d(1); d(2); d(3);
    vi.advanceTimersByTime(119);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenLastCalledWith(3);
    d(4); d.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
    d(5); d.flush();
    expect(fn).toHaveBeenLastCalledWith(5);
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
