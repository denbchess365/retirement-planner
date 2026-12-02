// App shell: header (title + settings gear), screen by route, bottom tab bar, global sheets & toasts.
import { useEffect } from 'preact/hooks';
import { ConfirmHost, Icon } from './components/ui';
import { route, type Tab } from './router';
import { dismissToast, loadError, locked, store, toasts } from './state';
import { Dashboard } from './screens/Dashboard';
import { Accounts } from './screens/Accounts';
import { Income } from './screens/Income';
import { WhatIf } from './screens/WhatIf';
import { History } from './screens/History';
import { Settings } from './screens/Settings';
import { Onboarding } from './screens/Onboarding';
import { LockScreen } from './screens/Lock';

const TAB_BAR: { tab: Tab; label: string; icon: string }[] = [
  { tab: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { tab: 'accounts', label: 'Accounts', icon: 'accounts' },
  { tab: 'income', label: 'Income', icon: 'income' },
  { tab: 'whatif', label: 'What-If', icon: 'whatif' },
  { tab: 'history', label: 'History', icon: 'history' },
];
const TITLES: Record<Tab, string> = {
  dashboard: 'Dashboard', accounts: 'Accounts', income: 'Income', whatif: 'What-If', history: 'History', settings: 'Settings',
};

function Toasts() {
  const list = toasts.value;
  return (
    <div class="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div class="toast" key={t.id}>
          <span class="t-msg">{t.message}</span>
          {t.actionLabel && <button class="t-action" onClick={() => { dismissToast(t.id); t.onAction?.(); }}>{t.actionLabel}</button>}
          <button onClick={() => dismissToast(t.id)} aria-label="Dismiss">✕</button>
        </div>
      ))}
    </div>
  );
}

export function App() {
  const s = store.value;
  const r = route.value;
  useEffect(() => { window.scrollTo(0, 0); }, [r.tab]);
  useEffect(() => { document.title = `${TITLES[r.tab]} · Retirement Planner`; }, [r.tab]);
  if (loadError.value) {
    return <div class="lock-screen"><h1>Could not open your data</h1><p class="muted">{loadError.value}</p><button class="btn" onClick={() => location.reload()}>Try again</button></div>;
  }
  if (!s) return <div class="lock-screen" aria-busy="true"><p class="muted">Loading…</p></div>;
  if (locked.value) return <><LockScreen /><ConfirmHost /></>;

  let screen;
  switch (r.tab) {
    case 'accounts': screen = <Accounts editId={r.parts[0] === 'edit' ? r.parts[1] : r.parts[0] === 'new' ? 'new' : undefined} />; break;
    case 'income': screen = <Income />; break;
    case 'whatif': screen = <WhatIf />; break;
    case 'history': screen = <History />; break;
    case 'settings': screen = <Settings section={r.parts[0]} />; break;
    default: screen = <Dashboard />;
  }
  return (
    <>
      <a href="#main" class="sr-only">Skip to content</a>
      <header class="app-header">
        <div class="bar">
          {r.tab === 'settings' && (
            <a class="icon-btn" href="#/dashboard" aria-label="Back to dashboard"><Icon name="back" /></a>
          )}
          <h1>{TITLES[r.tab]}</h1>
          {s.household.demo && <span class="badge demo" aria-label="Demo data">DEMO</span>}
          {r.tab !== 'settings' && (
            <a class="icon-btn" href="#/settings" aria-label="Settings"><Icon name="gear" /></a>
          )}
        </div>
      </header>
      <main class="content" id="main"><div role="tabpanel" aria-label={TITLES[r.tab]}>{screen}</div></main>
      <nav class="tabbar" aria-label="Main">
        <div role="tablist" aria-label="Screens" style="display:flex; flex:1">
          {TAB_BAR.map((t) => (
            <a key={t.tab} href={`#/${t.tab}`} role="tab" aria-selected={r.tab === t.tab ? 'true' : 'false'} aria-current={r.tab === t.tab ? 'page' : undefined}>
              <Icon name={t.icon} />
              <span>{t.label}</span>
            </a>
          ))}
        </div>
      </nav>
      {!s.meta.onboardingDone && <Onboarding />}
      <ConfirmHost />
      <Toasts />
    </>
  );
}
