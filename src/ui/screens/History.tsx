import { useMemo, useState } from 'preact/hooks';
import { AssumptionChip, Icon, NumField, SelectField, Sheet, Toggle, confirmDialog } from '../components/ui';
import { HistoryChart } from '../components/charts';
import { date, money, moneyCompact, month } from '../format';
import { activeAccounts } from '../logic';
import { historySeries } from '../history';
import { recordMonth, removeSnapshot, store, today } from '../state';
import { DemoBanner } from './Dashboard';

export function History() {
  const s = store.value!;
  const t = today.value;
  const [target, setTarget] = useState('total');
  const [formOpen, setFormOpen] = useState(false);
  const series = useMemo(() => historySeries(s, target, t), [s, target, t]);
  const months = [...new Set(s.snapshots.map((x) => x.date.slice(0, 7)))].sort().reverse();
  const accName = (id: string) => s.accounts.find((a) => a.id === id)?.name ?? '(deleted)';
  const last = series.actual[series.actual.length - 1];
  const projAtLast = last ? interp(series.projected, last.x) : null;
  const summary = last && projAtLast != null
    ? `Latest actual ${moneyCompact(last.y)} in ${last.label} versus ${moneyCompact(projAtLast)} projected (${last.y >= projAtLast ? 'ahead' : 'behind'} by ${moneyCompact(Math.abs(last.y - projAtLast))}).`
    : 'No snapshots yet.';
  return (
    <div>
      <DemoBanner />
      <div class="card">
        <div class="row">
          <div class="spacer">
            <h2>Monthly balances</h2>
            <p class="small muted">Record every account's balance once a month to track progress.</p>
          </div>
        </div>
        <button class="btn primary block" onClick={() => setFormOpen(true)}>Update all balances for this month</button>
      </div>

      <div class="card">
        <div class="card-head"><h2>Actual vs projected</h2><AssumptionChip id="history.projection" /></div>
        <SelectField label="Show" value={target} onChange={setTarget}
          options={[{ value: 'total', label: 'Total of all accounts' }, ...activeAccounts(s).map((a) => ({ value: a.id, label: a.name }))]} />
        <div style="margin-top:10px">
          <HistoryChart projected={series.projected} actual={series.actual} summary={summary} />
        </div>
        <p class="small">{summary}</p>
        <p class="small muted">{series.basisText}</p>
      </div>

      <div class="card">
        <h2>Snapshots</h2>
        {months.length === 0 && <p class="empty">No snapshots yet.</p>}
        {months.map((m) => {
          const list = s.snapshots.filter((x) => x.date.startsWith(m));
          const total = list.reduce((a, x) => a + x.balance, 0);
          return (
            <details class="section" key={m} style="background:var(--surface-2)">
              <summary><span class="spacer">{month(m)}</span><span class="tnum">{moneyCompact(total)}</span></summary>
              <div class="sec-body">
                <ul class="list">
                  {list.map((sn) => (
                    <li class="list-item" key={sn.id}>
                      <div class="li-main">
                        <div class="li-title">{accName(sn.accountId)}</div>
                        <div class="li-sub">{date(sn.date)}{sn.note ? ` · ${sn.note}` : ''}</div>
                      </div>
                      <div class="li-value">{money(sn.balance)}</div>
                      <button class="icon-btn" aria-label={`Delete ${accName(sn.accountId)} snapshot ${month(m)}`} onClick={async () => {
                        if (await confirmDialog({ title: 'Delete snapshot?', message: `${accName(sn.accountId)}, ${date(sn.date)}: ${money(sn.balance)}`, confirmLabel: 'Delete', danger: true })) await removeSnapshot(sn.id);
                      }}><Icon name="trash" /></button>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          );
        })}
      </div>
      {formOpen && <UpdateBalancesSheet onClose={() => setFormOpen(false)} />}
    </div>
  );
}

function interp(pts: { x: number; y: number }[], x: number): number | null {
  if (!pts.length || x < pts[0].x) return null;
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i].x) {
      const a = pts[i - 1], b = pts[i];
      return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x || 1);
    }
  }
  return null;
}

function UpdateBalancesSheet({ onClose }: { onClose: () => void }) {
  const s = store.value!;
  const [ym, setYm] = useState(today.value.slice(0, 7));
  const accounts = activeAccounts(s);
  const existing = (id: string) => s.snapshots.find((x) => x.accountId === id && x.date.startsWith(ym))?.balance;
  const [vals, setVals] = useState<Record<string, number>>(() => Object.fromEntries(accounts.map((a) => [a.id, existing(a.id) ?? a.balance])));
  const [alsoUpdate, setAlsoUpdate] = useState(true);
  const [busy, setBusy] = useState(false);
  const total = accounts.reduce((t, a) => t + (vals[a.id] ?? 0), 0);
  return (
    <Sheet title={`Balances for ${month(ym)}`} onClose={onClose} label="balance update" footer={
      <>
        <button class="btn" onClick={onClose}>Cancel</button>
        <button class="btn primary" disabled={busy || !/^\d{4}-\d{2}$/.test(ym)} onClick={async () => {
          setBusy(true);
          await recordMonth(ym, accounts.map((a) => ({ accountId: a.id, balance: vals[a.id] ?? 0 })), alsoUpdate);
          setBusy(false);
          onClose();
        }}>Save {accounts.length} balances</button>
      </>
    }>
      <div class="stack">
        <div class="field">
          <label class="f-label" for="snap-month">Month</label>
          <input id="snap-month" class="input" type="month" value={ym} max={today.value.slice(0, 7)} onChange={(e) => {
            const v = (e.target as HTMLInputElement).value;
            if (/^\d{4}-\d{2}$/.test(v)) {
              setYm(v);
              setVals(Object.fromEntries(accounts.map((a) => [a.id, s.snapshots.find((x) => x.accountId === a.id && x.date.startsWith(v))?.balance ?? a.balance])));
            }
          }} />
        </div>
        <p class="small muted">Pre-filled with each account's current balance (or the snapshot already saved for this month).</p>
        {accounts.map((a) => (
          <NumField key={a.id + ym} label={a.name} prefix="$" min={0} value={vals[a.id]} hint={`Current: ${money(a.balance)} as of ${date(a.balanceAsOf)}`}
            onCommit={(n) => setVals({ ...vals, [a.id]: n })} />
        ))}
        <p><b>Total {money(total)}</b></p>
        <Toggle label="Also update each account's current balance and as-of date" checked={alsoUpdate} onChange={setAlsoUpdate}
          hint="Only when this month is at least as recent as the account's current as-of date." />
      </div>
    </Sheet>
  );
}
