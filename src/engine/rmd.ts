// Required minimum distributions (PLAN §5.7).
import type { Assumptions } from '../model/schema';

type RmdTable = Assumptions['rmd'];

export function rmdStartAge(t: RmdTable, birthYear: number): number {
  for (const r of t.startAgeByBirthYear) if (birthYear >= r.from && birthYear <= r.to) return r.age;
  return 75;
}

/** Uniform Lifetime divisor for an age-in-year; ages above the table use the last entry. */
export function rmdDivisor(t: RmdTable, age: number): number {
  const a = Math.floor(age);
  const d = t.uniformTable[a];
  if (d !== undefined && d > 0) return d;
  const keys = Object.keys(t.uniformTable).map(Number).sort((x, y) => x - y);
  if (keys.length === 0) return 1;
  if (a > keys[keys.length - 1]) return t.uniformTable[keys[keys.length - 1]];
  return t.uniformTable[keys[0]];
}

export function rmdAmount(prevYearEndBalance: number, age: number, t: RmdTable): number {
  return prevYearEndBalance > 0 ? prevYearEndBalance / rmdDivisor(t, age) : 0;
}
