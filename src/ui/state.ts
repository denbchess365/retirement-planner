// App state: one StoreSnapshot signal, write-through actions over storage/repo, derived PlanInput.
import { computed, signal } from '@preact/signals';
import type {
  Account, Assumptions, HealthcareSettings, Household, IncomeStream, Scenario, StoreSnapshot,
} from '../model/schema';
import { buildPlanInput } from '../model/buildPlanInput';
import { demoStore, emptyStore } from '../model/defaults';
import * as repo from '../storage/repo';
import { exportBackup, importBackup, shareOrDownload, snoozeReminder, type ShareOutcome } from '../storage/backup';
import type { ExportFile } from '../model/schema';
import { clearPasscode, setPasscode } from '../storage/lock';

export const store = signal<StoreSnapshot | null>(null);
export const loadError = signal<string | null>(null);
export const locked = signal(false);

export interface Toast { id: number; message: string; actionLabel?: string; onAction?: () => void; sticky?: boolean }
export const toasts = signal<Toast[]>([]);
let toastId = 0;
export function showToast(message: string, opts: Omit<Toast, 'id' | 'message'> = {}): number {
  const t: Toast = { id: ++toastId, message, ...opts };
  toasts.value = [...toasts.value.filter((x) => x.message !== message), t];
  if (!t.sticky) setTimeout(() => dismissToast(t.id), 3500);
  return t.id;
}
export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((t) => t.id !== id);
}

/** Local date 'YYYY-MM-DD'. A signal so screens re-render after midnight on resume. */
export const today = signal(repo.isoDate());

export const planInput = computed(() => (store.value ? buildPlanInput(store.value, undefined, today.value) : null));
export const household = computed(() => store.value?.household ?? null);
export const assumptions = computed(() => store.value?.assumptions ?? null);
export const displayMode = computed<'real' | 'nominal'>(() => store.value?.assumptions.displayMode ?? 'real');

function must(): StoreSnapshot {
  const s = store.value;
  if (!s) throw new Error('Store not loaded');
  return s;
}

async function guarded<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    showToast(`Could not ${what}: ${(e as Error).message ?? e}`);
    return undefined;
  }
}

// ------------------------------------------------------------------ load

export async function loadAll(): Promise<void> {
  await repo.initializeIfEmpty(() => emptyStore(repo.isoDate()));
  store.value = await repo.loadStoreSnapshot();
}

export async function reloadAll(): Promise<void> {
  store.value = await repo.loadStoreSnapshot();
}

// ------------------------------------------------------------------ singletons

export async function saveHousehold(h: Household): Promise<void> {
  await guarded('save household', async () => {
    await repo.putHousehold(h);
    store.value = { ...must(), household: h };
  });
}

export async function saveAssumptions(a: Assumptions): Promise<void> {
  await guarded('save assumptions', async () => {
    await repo.putAssumptions(a);
    store.value = { ...must(), assumptions: a };
  });
}

export function patchAssumptions(fn: (a: Assumptions) => Assumptions): Promise<void> {
  return saveAssumptions(fn(structuredClone(must().assumptions)));
}

export async function saveHealthcare(h: HealthcareSettings): Promise<void> {
  await guarded('save healthcare', async () => {
    await repo.putHealthcare(h);
    store.value = { ...must(), healthcare: h };
  });
}

// ------------------------------------------------------------------ accounts

export async function saveAccount(a: Account): Promise<void> {
  await guarded('save account', async () => {
    const next = { ...a, updatedAt: repo.isoDate() };
    await repo.putAccount(next);
    const s = must();
    const exists = s.accounts.some((x) => x.id === a.id);
    store.value = { ...s, accounts: exists ? s.accounts.map((x) => (x.id === a.id ? next : x)) : [...s.accounts, next] };
  });
}

export async function setArchived(id: string, archived: boolean): Promise<void> {
  await guarded('archive account', async () => {
    const a = archived ? await repo.archiveAccount(id) : await repo.unarchiveAccount(id);
    if (!a) return;
    const s = must();
    store.value = { ...s, accounts: s.accounts.map((x) => (x.id === id ? a : x)) };
  });
}

export async function removeAccount(id: string): Promise<void> {
  await guarded('delete account', async () => {
    await repo.deleteAccount(id);
    const s = must();
    store.value = {
      ...s,
      accounts: s.accounts.filter((x) => x.id !== id),
      snapshots: s.snapshots.filter((x) => x.accountId !== id),
    };
  });
}

// ------------------------------------------------------------------ income

export async function saveIncomeStream(x: IncomeStream): Promise<void> {
  await guarded('save income', async () => {
    await repo.putIncomeStream(x);
    const s = must();
    const exists = s.incomeStreams.some((i) => i.id === x.id);
    store.value = { ...s, incomeStreams: exists ? s.incomeStreams.map((i) => (i.id === x.id ? x : i)) : [...s.incomeStreams, x] };
  });
}

export async function removeIncomeStream(id: string): Promise<void> {
  await guarded('delete income', async () => {
    await repo.deleteIncomeStream(id);
    const s = must();
    store.value = { ...s, incomeStreams: s.incomeStreams.filter((i) => i.id !== id) };
  });
}

// ------------------------------------------------------------------ scenarios

export async function saveScenario(sc: Scenario): Promise<void> {
  await guarded('save scenario', async () => {
    await repo.putScenario(sc);
    const s = must();
    const list = s.scenarios.some((x) => x.id === sc.id) ? s.scenarios.map((x) => (x.id === sc.id ? sc : x)) : [...s.scenarios, sc];
    store.value = { ...s, scenarios: list.sort((a, b) => a.name.localeCompare(b.name)) };
  });
}

export async function removeScenario(id: string): Promise<void> {
  await guarded('delete scenario', async () => {
    await repo.deleteScenario(id);
    const s = must();
    store.value = { ...s, scenarios: s.scenarios.filter((x) => x.id !== id) };
  });
}

// ------------------------------------------------------------------ snapshots

export async function recordMonth(
  yyyyMm: string,
  entries: { accountId: string; balance: number }[],
  alsoUpdateAccounts: boolean,
): Promise<void> {
  await guarded('save balances', async () => {
    const t = today.value;
    const date = t.startsWith(yyyyMm) ? t : undefined;
    for (const e of entries) await repo.upsertMonthlySnapshot(e.accountId, yyyyMm, e.balance, date ? { date } : {});
    let accounts = must().accounts;
    if (alsoUpdateAccounts) {
      const asOf = date ?? lastDayOfMonth(yyyyMm);
      const updated: Account[] = [];
      for (const a of accounts) {
        const e = entries.find((x) => x.accountId === a.id);
        if (e && (a.balance !== e.balance || a.balanceAsOf < asOf) && asOf >= a.balanceAsOf) {
          const n: Account = { ...a, balance: e.balance, balanceAsOf: asOf, updatedAt: t };
          if (e.balance > 0) delete n.isTemplate;
          await repo.putAccount(n);
          updated.push(n);
        } else updated.push(a);
      }
      accounts = updated;
    }
    store.value = { ...must(), accounts, snapshots: await repo.listSnapshots() };
  });
}

function lastDayOfMonth(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${yyyyMm}-${String(d).padStart(2, '0')}`;
}

export async function removeSnapshot(id: string): Promise<void> {
  await guarded('delete snapshot', async () => {
    await repo.deleteSnapshot(id);
    const s = must();
    store.value = { ...s, snapshots: s.snapshots.filter((x) => x.id !== id) };
  });
}

// ------------------------------------------------------------------ onboarding / demo / reset

export async function completeOnboarding(h: Household): Promise<void> {
  await guarded('finish setup', async () => {
    await repo.putHousehold(h);
    const meta = await repo.updateMeta((m) => ({ ...m, onboardingDone: true }));
    store.value = { ...must(), household: h, meta };
  });
}

export async function loadDemo(): Promise<void> {
  await guarded('load demo', async () => {
    const passcode = store.value?.meta.passcode;
    const d = demoStore(repo.isoDate());
    if (passcode) d.meta.passcode = passcode;
    await repo.replaceAll(d);
    await reloadAll();
  });
}

/** Replace everything with a fresh empty store (keeps the passcode); onboarding shows again. */
export async function clearDemo(): Promise<void> {
  await guarded('clear demo', async () => {
    const passcode = store.value?.meta.passcode;
    const e = emptyStore(repo.isoDate());
    if (passcode) e.meta.passcode = passcode;
    await repo.replaceAll(e);
    await reloadAll();
  });
}

export async function resetEverything(): Promise<void> {
  await guarded('erase data', async () => {
    await repo.resetAll();
    await repo.initializeIfEmpty(() => emptyStore(repo.isoDate()));
    locked.value = false;
    await reloadAll();
  });
}

// ------------------------------------------------------------------ backup & passcode

export async function exportNow(): Promise<ShareOutcome | undefined> {
  return guarded('export', async () => {
    const file = await exportBackup();
    const out = await shareOrDownload(file);
    const meta = await repo.getMeta();
    if (meta) store.value = { ...must(), meta };
    if (out !== 'cancelled') showToast(out === 'shared' ? 'Backup shared' : 'Backup downloaded');
    return out;
  });
}

export async function snoozeBackup(): Promise<void> {
  await guarded('snooze', async () => {
    await snoozeReminder();
    const meta = await repo.getMeta();
    if (meta) store.value = { ...must(), meta };
  });
}

export async function doImport(file: ExportFile): Promise<boolean> {
  const r = await guarded('import', async () => {
    await importBackup(file);
    // A restored backup is a set-up household (also on a fresh device, from the Welcome step).
    await repo.updateMeta((m) => (m.onboardingDone ? m : { ...m, onboardingDone: true }));
    await reloadAll();
    return true;
  });
  return !!r;
}

export async function changePasscode(code: string | null): Promise<void> {
  await guarded('update passcode', async () => {
    if (code) await setPasscode(code);
    else await clearPasscode();
    const meta = await repo.getMeta();
    if (meta) store.value = { ...must(), meta };
  });
}
