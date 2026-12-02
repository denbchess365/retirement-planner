// Appearance: 'system' (follows prefers-color-scheme), 'light' or 'dark'. Stored per device in
// localStorage (not personal data). Applied as <html data-theme>.
import { signal } from '@preact/signals';

export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 'rp-theme';

function read(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export const themePref = signal<ThemePref>(read());
/** The theme actually shown (resolves 'system'). Charts re-render when it changes. */
export const effectiveTheme = signal<'light' | 'dark'>('dark');

const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;

function apply(): void {
  const p = themePref.value;
  const eff = p === 'system' ? (mq?.matches ? 'light' : 'dark') : p;
  effectiveTheme.value = eff;
  const root = document.documentElement;
  if (p === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', p);
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', eff === 'light' ? '#f4f5f7' : '#0f1115');
  document.body.style.background = '';
}

export function initTheme(): void {
  apply();
  mq?.addEventListener('change', apply);
}

export function setThemePref(p: ThemePref): void {
  themePref.value = p;
  try {
    if (p === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, p);
  } catch { /* private mode: keep for this session */ }
  apply();
}

/** Read a CSS custom property from :root (for canvas charts). */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
