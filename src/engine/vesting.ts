// ESOP vesting (PLAN §5.2 step 9).

/** 'YYYY-MM-DD' → decimal year (month and day resolution). */
export function decimalDate(iso: string): number {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) || 1;
  const d = Number(iso.slice(8, 10)) || 1;
  return y + (m - 1) / 12 + (d - 1) / 365;
}

export function serviceYearsAt(serviceStart: string, atDecimalYear: number): number {
  return Math.max(0, atDecimalYear - decimalDate(serviceStart));
}

/** Vested % for `serviceYears` of service: the highest step whose `years` has been reached (0 before the first). */
export function vestedPct(steps: { years: number; vestedPct: number }[], serviceYears: number): number {
  let v = 0;
  for (const s of steps) if (serviceYears + 1e-9 >= s.years && s.vestedPct > v) v = s.vestedPct;
  if (steps.length === 0) return 100;
  return Math.min(100, v);
}
