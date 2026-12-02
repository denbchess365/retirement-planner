import { render } from 'preact';
import './ui/theme.css';
import { App } from './ui/app';
import { initTheme } from './ui/theme';
import { startRouter } from './ui/router';
import { loadAll, loadError, locked, showToast, store, today } from './ui/state';
import { startMainRunController } from './ui/runs';
import { applyUpdate, onUpdateAvailable, registerServiceWorker } from './sw-register';
import { shouldLockOnResume } from './storage/lock';
import { isoDate, updateMeta } from './storage/repo';
import { MARKET_DATA_VERSION } from './engine/marketData';

initTheme();
startRouter();
render(<App />, document.getElementById('app')!);

registerServiceWorker();
onUpdateAvailable(() => showToast('Update available', { actionLabel: 'Reload', onAction: () => { void applyUpdate(); }, sticky: true }));

loadAll()
  .then(async () => {
    if (store.value?.meta.passcode) locked.value = true;
    if (store.value && store.value.meta.marketDataVersion !== MARKET_DATA_VERSION) {
      const meta = await updateMeta((m) => ({ ...m, marketDataVersion: MARKET_DATA_VERSION }));
      store.value = { ...store.value, meta };
    }
    startMainRunController();
    void navigator.storage?.persist?.().catch(() => undefined);
  })
  .catch((e: unknown) => {
    console.error(e);
    loadError.value = (e as Error)?.message ?? String(e);
  });

// Lock again after 5 minutes in the background (privacy screen).
let hiddenAt: number | null = null;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
    return;
  }
  if (store.value?.meta.passcode && shouldLockOnResume(hiddenAt, Date.now())) locked.value = true;
  hiddenAt = null;
  today.value = isoDate();
});
