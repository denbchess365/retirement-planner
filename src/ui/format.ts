// Number / date formatting helpers (pure; Intl only).

const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Full dollars: $1,234,567 (cents when |n| < 1000 and n has cents and `cents` is set). */
export function money(n: number | null | undefined, cents = false): string {
  if (n == null || !Number.isFinite(n)) return '—';
  if (cents && Math.abs(n) < 1000 && Math.round(n * 100) % 100 !== 0) return usd2.format(n);
  const r = Math.round(n);
  return usd0.format(r === 0 ? 0 : r); // avoid "-$0"
}

/** Compact dollars for big numbers: $1.2M, $350K, $9,800. Below $10,000 shows full. */
export function moneyCompact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1e12) return `${sign}$${trim(a / 1e12, a >= 1e14 ? 0 : a >= 1e13 ? 1 : 2)}T`;
  if (a >= 1e9) return `${sign}$${trim(a / 1e9, a >= 1e11 ? 0 : a >= 1e10 ? 1 : 2)}B`;
  if (a >= 1e6) return `${sign}$${trim(a / 1e6, a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e4) return `${sign}$${trim(a / 1e3, 0)}K`;
  return money(n);
}

function trim(x: number, digits: number): string {
  return x.toFixed(digits).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

/** Axis ticks: 0, 500K, 1M, 1.5M. */
export function moneyAxis(n: number): string {
  if (n === 0) return '$0';
  return moneyCompact(n);
}

export function pct(n: number | null | undefined, digits = 0): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${n.toFixed(digits)}%`;
}

/** Signed delta, e.g. "+3.2 pts", "−$12K". */
export function signed(n: number, fmt: (x: number) => string): string {
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) < 1e-9) return `±${fmt(0)}`;
  return `${n > 0 ? '+' : '−'}${fmt(Math.abs(n))}`;
}

export const deltaPts = (n: number, digits = 1) => signed(n, (x) => `${x.toFixed(digits)} pts`);
export const deltaMoney = (n: number) => signed(n, (x) => moneyCompact(x));

export function integer(n: number): string {
  return num0.format(Math.round(n));
}

/** Age with months: 67 → "67", 67.5 → "67 y 6 m". */
export function age(a: number | null | undefined): string {
  if (a == null || !Number.isFinite(a)) return '—';
  const m = Math.round(a * 12);
  const y = Math.floor(m / 12);
  const mo = m - y * 12;
  return mo ? `${y} y ${mo} m` : `${y}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthShort = (m: number) => MONTHS[(m - 1 + 12) % 12];

/** 'YYYY-MM-DD' → 'Mar 5, 2026'. */
export function date(iso: string | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '—';
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10));
  return `${monthShort(m)} ${d}, ${y}`;
}

/** 'YYYY-MM' or 'YYYY-MM-DD' → 'Mar 2026'. */
export function month(iso: string): string {
  if (!/^\d{4}-\d{2}/.test(iso)) return '—';
  return `${monthShort(Number(iso.slice(5, 7)))} ${iso.slice(0, 4)}`;
}

const DAY = 86_400_000;
/** Whole days from ISO date a to ISO date b. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / DAY);
}

/** 'YYYY-MM-DD' → decimal year (for chart x axes). */
export function decimalYear(iso: string): number {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)) || 1, d = Number(iso.slice(8, 10)) || 1;
  return y + (m - 1) / 12 + (d - 1) / 365;
}

/** Parse a user-typed number ("1,234.5", "$2k" not supported) — returns NaN when empty/invalid. */
export function parseNum(s: string): number {
  const t = s.replace(/[$,\s%]/g, '');
  if (t === '' || t === '-' || t === '.') return NaN;
  return Number(t);
}
