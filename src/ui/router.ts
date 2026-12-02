// Hash router (#/dashboard, #/accounts/edit/<id>, …): works in iOS standalone mode and on GitHub Pages
// without server rewrites; back/forward map to history entries.
import { signal } from '@preact/signals';

export type Tab = 'dashboard' | 'accounts' | 'income' | 'whatif' | 'history' | 'settings';
export const TABS: Tab[] = ['dashboard', 'accounts', 'income', 'whatif', 'history', 'settings'];

export interface Route { tab: Tab; parts: string[] }

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const tab = (TABS as string[]).includes(parts[0]) ? (parts[0] as Tab) : 'dashboard';
  return { tab, parts: tab === parts[0] ? parts.slice(1) : [] };
}

export const route = signal<Route>(parseHash(typeof location !== 'undefined' ? location.hash : ''));

export function startRouter(): void {
  window.addEventListener('hashchange', () => {
    route.value = parseHash(location.hash);
  });
}

let pushed = 0;

export function navigate(path: string, replace = false): void {
  const h = `#/${path.replace(/^#?\/?/, '')}`;
  if (replace) {
    history.replaceState(null, '', h);
    route.value = parseHash(h);
  } else if (location.hash !== h) {
    pushed++;
    location.hash = h;
  }
}

/** Go back if we pushed an entry in this session, else replace with `fallback`. */
export function back(fallback: string): void {
  if (pushed > 0) {
    pushed--;
    history.back();
  } else navigate(fallback, true);
}
