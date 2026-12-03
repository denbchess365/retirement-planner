import type { Account, Owner, TaxTreatment } from '../../model/schema';
import { AssumptionChip, BigMoney } from '../components/ui';
import { SegBar } from '../components/charts';
import { date, daysBetween, moneyCompact } from '../format';
import { ALLOC_ORDER, CLASS_LABELS, STALE_DAYS, TAX_LABELS, activeAccounts, allocationByClass, allocationByTax, countedAccounts, esopStatus, netWorth, pensionContributionsTotal, ownerName, typeLabel } from '../logic';
import { navigate } from '../router';
import { setArchived, store, today } from '../state';
import { cssVar } from '../theme';
import { effectiveTheme } from '../theme';
import { DemoBanner } from './Dashboard';
import { AccountEdit } from './AccountEdit';

const OWNERS: Owner[] = ['me', 'wife', 'joint'];

export function Accounts({ editId }: { editId?: string }) {
  const s = store.value!;
  const t = today.value;
  const active = activeAccounts(s);
  const archived = s.accounts.filter((a) => a.archived);
  return (
    <div>
      <DemoBanner />
      <div class="card">
        <div class="row">
          <div class="spacer">
            <div class="muted small">Total of active accounts</div>
            <div style="font-size:1.8rem; font-weight:700"><BigMoney value={netWorth(s)} /></div>
            {pensionContributionsTotal(s) > 0.5 && <div class="small muted">Excludes {moneyCompact(pensionContributionsTotal(s))} of pension contributions (they fund the pension)</div>}
          </div>
          <button class="btn primary" onClick={() => navigate('accounts/new')}>+ Add account</button>
        </div>
      </div>

      {OWNERS.map((o) => {
        const list = active.filter((a) => a.owner === o).sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
        if (!list.length) return null;
        const total = list.reduce((x, a) => x + a.balance, 0);
        return (
          <section key={o} aria-label={ownerName(s.household, o)}>
            <div class="group-title row"><span class="spacer">{ownerName(s.household, o)}</span><span class="tnum">{moneyCompact(total)}</span></div>
            <div class="card" style="padding:0 12px">
              <ul class="list">
                {list.map((a) => <AccountRow key={a.id} a={a} t={t} />)}
              </ul>
            </div>
          </section>
        );
      })}

      {archived.length > 0 && (
        <details class="section">
          <summary>Archived ({archived.length})</summary>
          <div class="sec-body">
            <ul class="list">
              {archived.map((a) => (
                <li class="list-item" key={a.id}>
                  <div class="li-main">
                    <div class="li-title">{a.name}</div>
                    <div class="li-sub">{typeLabel(a.type)} · {moneyCompact(a.balance)}</div>
                  </div>
                  <button class="btn small" onClick={() => setArchived(a.id, false)}>Unarchive</button>
                  <button class="btn small" onClick={() => navigate(`accounts/edit/${a.id}`)}>Edit</button>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}

      <AllocationCard accounts={countedAccounts(s)} />
      {editId && <AccountEdit id={editId} />}
    </div>
  );
}

function AccountRow({ a, t }: { a: Account; t: string }) {
  const stale = a.balance > 0 && daysBetween(a.balanceAsOf, t) > STALE_DAYS;
  const es = esopStatus(a, t);
  return (
    <li>
      <button class="list-item tap" onClick={() => navigate(`accounts/edit/${a.id}`)} aria-label={`Edit ${a.name}`}>
        <div class="li-main">
          <div class="li-title">{a.name}</div>
          <div class="li-sub">
            <span class="badge">{typeLabel(a.type)}</span>
            {a.isTemplate && <span class="badge template">Fill me in</span>}
            <span class={stale ? 'warn-text' : ''}>as of {date(a.balanceAsOf)}{stale ? ' (stale)' : ''}</span>
            {es && a.balance > 0 && <span>{es.vestedPct.toFixed(0)}% vested</span>}
          </div>
        </div>
        <div class="li-value">{moneyCompact(a.balance)}</div>
      </button>
    </li>
  );
}

const TAX_ORDER: TaxTreatment[] = ['pretax', 'roth', 'taxable', 'hsa'];

function AllocationCard({ accounts }: { accounts: Account[] }) {
  void effectiveTheme.value; // re-read colors on theme change
  const s = store.value!;
  const year = Number(today.value.slice(0, 4));
  const byClass = allocationByClass(accounts, s.assumptions.glidePath, year);
  const byTax = allocationByTax(accounts);
  const color = (i: number) => cssVar(`--s${i + 1}`);
  return (
    <div class="card">
      <div class="card-head"><h2>Household allocation</h2><AssumptionChip id="allocation" /></div>
      <h3 class="small muted" style="margin:6px 0">By asset class (target-date funds expanded for {year})</h3>
      <SegBar title="Allocation by asset class" parts={ALLOC_ORDER.map((k, i) => ({
        key: k, label: k === 'unspecified' ? 'Not specified' : CLASS_LABELS[k], value: byClass[k],
        color: k === 'unspecified' ? cssVar('--neutral-fill') : color(i),
      }))} />
      <h3 class="small muted" style="margin:16px 0 6px; display:flex; align-items:center">By tax treatment <AssumptionChip id="taxTreatment" /></h3>
      <SegBar title="Allocation by tax treatment" parts={TAX_ORDER.map((k, i) => ({ key: k, label: TAX_LABELS[k], value: byTax[k], color: color(i) }))} />
    </div>
  );
}
