// Service worker registration (PLAN.md §7).
// registerType 'prompt': a new version waits until the user taps "Reload" — never auto-reload mid-edit.
//
// UI usage (main.tsx):
//   registerServiceWorker();
//   onUpdateAvailable(() => showToast('New version available', { action: 'Reload', onAction: applyUpdate }));
//   onOfflineReady(() => showToast('Ready to work offline'));

import { registerSW } from 'virtual:pwa-register';

type Listener = () => void;
const updateListeners = new Set<Listener>();
const offlineListeners = new Set<Listener>();
let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
let updatePending = false;
let offlineReady = false;

/** Register the service worker once. Safe to call more than once. */
export function registerServiceWorker(): void {
  if (updateSW) return;
  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      updatePending = true;
      updateListeners.forEach((cb) => cb());
    },
    onOfflineReady() {
      offlineReady = true;
      offlineListeners.forEach((cb) => cb());
    },
  });
}

/** Called when a new version has been downloaded and is waiting. Fires immediately if already pending. Returns an unsubscribe. */
export function onUpdateAvailable(cb: Listener): () => void {
  updateListeners.add(cb);
  if (updatePending) cb();
  return () => updateListeners.delete(cb);
}

/** Called once the app is fully cached for offline use. Fires immediately if already ready. */
export function onOfflineReady(cb: Listener): () => void {
  offlineListeners.add(cb);
  if (offlineReady) cb();
  return () => offlineListeners.delete(cb);
}

export const isUpdateAvailable = (): boolean => updatePending;

/** Activate the waiting service worker and reload the page (call from the "Reload" button). */
export async function applyUpdate(): Promise<void> {
  if (updateSW) await updateSW(true);
  else location.reload();
}
