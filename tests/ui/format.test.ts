import { describe, expect, it } from 'vitest';
import { age, date, daysBetween, deltaMoney, deltaPts, money, moneyCompact, month, parseNum, pct } from '../../src/ui/format';

describe('format', () => {
  it('money', () => {
    expect(money(1234567.4)).toBe('$1,234,567');
    expect(money(-0.2)).toBe('$0');
    expect(money(202.9, true)).toBe('$202.90');
    expect(money(null)).toBe('—');
  });
  it('compact money', () => {
    expect(moneyCompact(9_800)).toBe('$9,800');
    expect(moneyCompact(350_000)).toBe('$350K');
    expect(moneyCompact(1_234_567)).toBe('$1.23M');
    expect(moneyCompact(12_500_000)).toBe('$12.5M');
    expect(moneyCompact(2_000_000)).toBe('$2M');
    expect(moneyCompact(-45_000)).toBe('-$45K');
  });
  it('pct, deltas', () => {
    expect(pct(87.44)).toBe('87%');
    expect(pct(87.44, 1)).toBe('87.4%');
    expect(deltaPts(3.25)).toBe('+3.3 pts'); // toFixed rounding
    expect(deltaPts(-2)).toBe('−2.0 pts');
    expect(deltaMoney(120_000)).toBe('+$120K');
    expect(deltaMoney(0)).toBe('±$0');
  });
  it('ages with months', () => {
    expect(age(67)).toBe('67');
    expect(age(67.5)).toBe('67 y 6 m');
    expect(age(62 + 1 / 12)).toBe('62 y 1 m');
  });
  it('dates', () => {
    expect(date('2026-03-05')).toBe('Mar 5, 2026');
    expect(month('2026-12')).toBe('Dec 2026');
    expect(daysBetween('2026-01-01', '2026-04-01')).toBe(90);
  });
  it('parseNum', () => {
    expect(parseNum('$1,234.5')).toBe(1234.5);
    expect(parseNum('12%')).toBe(12);
    expect(Number.isNaN(parseNum(''))).toBe(true);
    expect(Number.isNaN(parseNum('abc'))).toBe(true);
  });
});
