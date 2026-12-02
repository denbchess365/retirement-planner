// Actual (snapshots) vs projected (deterministic) balances for the History screen. Runs the cheap
// single-path deterministic engine on the main thread (a few ms).
import type { StoreSnapshot } from '../model/schema';
import { buildPlanInput } from '../model/buildPlanInput';
import { runDeterministicDetailed } from '../engine/run';
import { decimalYear, month } from './format';

export interface HistorySeries {
  actual: { x: number; y: number; label: string }[];
  projected: { x: number; y: number }[];
  basis: 'snapshots' | 'current';
  basisText: string;
}

const monthX = (yyyyMm: string) => decimalYear(`${yyyyMm}-01`);

/** `target` = 'total' or an account id. Projected values are nominal. */
export function historySeries(s: StoreSnapshot, target: string, today: string): HistorySeries {
  const snaps = s.snapshots.filter((x) => target === 'total' || x.accountId === target);
  const byMonth = new Map<string, Map<string, number>>();
  for (const sn of snaps) {
    const m = sn.date.slice(0, 7);
    if (!byMonth.has(m)) byMonth.set(m, new Map());
    byMonth.get(m)!.set(sn.accountId, sn.balance);
  }
  const months = [...byMonth.keys()].sort();
  const actual = months.map((m) => {
    let y = 0;
    for (const v of byMonth.get(m)!.values()) y += v;
    return { x: monthX(m), y, label: month(m) };
  });

  let work: StoreSnapshot;
  let basis: HistorySeries['basis'];
  let basisText: string;
  const allMonths = [...new Set(s.snapshots.map((x) => x.date.slice(0, 7)))].sort();
  if (allMonths.length >= 2) {
    const start = allMonths[0];
    const startSnaps = new Map(s.snapshots.filter((x) => x.date.startsWith(start)).map((x) => [x.accountId, x.balance]));
    work = {
      ...s,
      accounts: s.accounts.map((a) => ({ ...a, balance: startSnaps.get(a.id) ?? 0, balanceAsOf: `${start}-01` })),
    };
    basis = 'snapshots';
    basisText = `Projection starts from your earliest snapshot month (${month(start)}) with those balances, your current contribution settings and the "${s.assumptions.preset}" fixed-return preset (nominal $).`;
  } else {
    work = s;
    basis = 'current';
    basisText = `Projection starts from your current balances (fixed returns, "${s.assumptions.preset}" preset, nominal $). Record snapshots in at least two different months to compare against where you started.`;
  }
  const input = buildPlanInput(work, undefined, today);
  const det = runDeterministicDetailed(input);
  const { result, balances, compiled } = det;
  const x0 = decimalYear(input.startDate.slice(0, 7) + '-01');
  const startY = target === 'total'
    ? input.accounts.reduce((t, a) => t + a.balance, 0)
    : input.accounts.find((a) => a.id === target)?.balance ?? 0;
  const projected = [{ x: x0, y: startY }];
  const lastActual = actual.length ? actual[actual.length - 1].x : x0;
  const xMax = Math.max(lastActual, decimalYear(today)) + (basis === 'current' ? 10 : 2);
  const parentIdx = compiled.parents.findIndex((p) => p.id === target);
  for (let t = 0; t < result.calendarYears.length; t++) {
    const x = result.calendarYears[t] + 1;
    if (x > xMax) break;
    let y = 0;
    if (target === 'total') y = result.fan.nominal.p50[t];
    else compiled.accounts.forEach((a, i) => { if (a.parent === parentIdx) y += balances[compiled.accounts[i].id][t]; });
    projected.push({ x, y });
  }
  return { actual, projected, basis, basisText };
}
