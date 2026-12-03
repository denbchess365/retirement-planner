import { useMemo, useState } from 'preact/hooks';
import type {
  Account, AccountType, AssetClass, ContributionPlan, EmployeeContribution, EsopSettings, Holding, MatchTier, Owner, PensionStream, TaxTreatment,
} from '../../model/schema';
import { ASSET_CLASSES } from '../../model/schema';
import { sevenYearGraded } from '../../model/defaults';
import { isoDate, newId } from '../../storage/repo';
import { AssumptionChip, CellInput, Icon, NumField, SelectField, Sheet, TextField, Toggle, confirmDialog } from '../components/ui';
import { date, money, moneyCompact, pct } from '../format';
import {
  ACCOUNT_TYPES, CLASS_LABELS, EMPLOYER_TYPES, TAX_LABELS, defaultTaxFor, esopStatus, holdingsTotal, matchInfo, matchSentence,
  ownerName, ownerSalary,
} from '../logic';
import { back } from '../router';
import { removeAccount, saveAccount, setArchived, store, today } from '../state';
import { TRAILING, benchmarkTrailing, benchmarkYear, marketYears } from '../benchmark';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function blankAccount(): Account {
  const d = isoDate();
  return {
    id: newId('acct'), name: '', owner: 'me', type: 'taxable', taxTreatment: 'taxable', balance: 0, balanceAsOf: d,
    holdings: [], archived: false, createdAt: d, updatedAt: d,
  };
}

function defaultPlan(owner: Owner): ContributionPlan {
  return { employee: { mode: 'pctSalary', pct: 0 }, catchUpEnabled: true, employerMatch: [], annualIncreasePct: 0, stopAtRetirementOf: owner === 'wife' ? 'wife' : 'me' };
}

function defaultEsop(): EsopSettings {
  return { vesting: sevenYearGraded(isoDate()), companyGrowthPct: 6, riskModel: 'smallCapShifted', diversify: 'statutory55', distribution: 'rollToIraAtRetirement' };
}

export function AccountEdit({ id }: { id: string }) {
  const s = store.value!;
  const existing = id === 'new' ? undefined : s.accounts.find((a) => a.id === id);
  const [draft, setDraft] = useState<Account>(() => (existing ? clone(existing) : blankAccount()));
  const [dirty, setDirty] = useState(false);
  const isNew = !existing;
  if (id !== 'new' && !existing) {
    return <Sheet title="Account not found" onClose={() => back('accounts')} full><p>This account no longer exists.</p></Sheet>;
  }
  const upd = (fn: (a: Account) => void) => {
    setDraft((cur) => { const n = clone(cur); fn(n); return n; });
    setDirty(true);
  };
  const close = async () => {
    if (dirty && !(await confirmDialog({ title: 'Discard changes?', message: 'Your edits to this account have not been saved.', confirmLabel: 'Discard', danger: true }))) return;
    back('accounts');
  };
  const total = holdingsTotal(draft);
  const holdingsOk = draft.holdings.length === 0 || Math.abs(total - 100) < 0.01;
  const nameOk = draft.name.trim().length > 0;
  const save = async () => {
    const a = clone(draft);
    a.name = a.name.trim();
    delete a.isTemplate;
    await saveAccount(a);
    back('accounts');
  };
  const people = s.household.people;
  const ownerOpts = [
    { value: 'me' as Owner, label: people.me.displayName },
    { value: 'wife' as Owner, label: people.wife.displayName },
    { value: 'joint' as Owner, label: 'Joint' },
  ];
  const salary = ownerSalary(s.household, draft.owner);

  return (
    <Sheet
      full
      title={isNew ? 'Add account' : `Edit ${existing!.name || 'account'}`}
      label="account editor"
      onClose={close}
      footer={
        <>
          <button class="btn" onClick={close}>Cancel</button>
          <button class="btn primary" disabled={!nameOk || !holdingsOk} onClick={save}>Save</button>
        </>
      }
    >
      <div class="stack">
        {existing?.isTemplate && <p class="badge template">Template — fill me in</p>}
        {!holdingsOk && <p class="warn-text small" role="alert">Holdings must add up to 100% (now {total.toFixed(2)}%) before saving.</p>}

        <section class="card" aria-label="Basics">
          <h2>Basics</h2>
          <div class="stack">
            <TextField label="Name" value={draft.name} onCommit={(v) => upd((a) => { a.name = v; })} placeholder="e.g. Schwab — Me" required />
            <div class="grid2">
              <SelectField label="Owner" value={draft.owner} options={ownerOpts} onChange={(v) => upd((a) => {
                a.owner = v;
                if (a.contributions) a.contributions.stopAtRetirementOf = v === 'wife' ? 'wife' : 'me';
              })} />
              <SelectField label="Type" value={draft.type} options={ACCOUNT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
                onChange={(v: AccountType) => upd((a) => {
                  a.type = v;
                  a.taxTreatment = defaultTaxFor(v);
                  if (v === 'esop' && !a.esop) {
                    a.esop = defaultEsop();
                    if (!a.holdings.length) a.holdings = [{ id: newId('h'), name: 'Company stock', pctOfAccount: 100, expenseRatioPct: 0, assetClass: 'companyStock' }];
                  }
                  if (v === 'state_dc' && !a.stateChoice) a.stateChoice = 'dc';
                })} />
            </div>
            <SelectField label="Tax treatment" chip="taxTreatment" value={draft.taxTreatment}
              options={(Object.keys(TAX_LABELS) as TaxTreatment[]).map((k) => ({ value: k, label: TAX_LABELS[k] }))}
              onChange={(v) => upd((a) => { a.taxTreatment = v; })} />
            <div class="grid2">
              <NumField label="Balance" prefix="$" value={draft.balance} min={0} onCommit={(n) => upd((a) => { a.balance = n; })} />
              <TextField label="As of" type="date" value={draft.balanceAsOf} onCommit={(v) => upd((a) => { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) a.balanceAsOf = v; })} />
            </div>
            <TextField label="Notes" multiline value={draft.notes ?? ''} onCommit={(v) => upd((a) => { if (v) a.notes = v; else delete a.notes; })} />
          </div>
        </section>

        <ContributionsSection draft={draft} upd={upd} salary={salary} ownerLabel={ownerName(s.household, draft.owner)} />
        <HoldingsSection draft={draft} upd={upd} />
        {draft.type === 'esop' && <EsopSection draft={draft} upd={upd} />}
        {draft.type === 'state_dc' && <StateSection draft={draft} upd={upd} />}

        {!isNew && (
          <section class="card" aria-label="Manage account">
            <h2>Manage</h2>
            <p class="small muted">Archive keeps the account and its history but leaves it out of projections.</p>
            <div class="row wrap">
              <button class="btn" onClick={async () => { await setArchived(draft.id, !existing!.archived); back('accounts'); }}>
                {existing!.archived ? 'Unarchive' : 'Archive'}
              </button>
              <button class="btn danger" onClick={async () => {
                const n = s.snapshots.filter((x) => x.accountId === draft.id).length;
                if (await confirmDialog({
                  title: `Delete ${existing!.name}?`,
                  message: <p>This permanently deletes the account{n ? ` and its ${n} balance snapshot${n > 1 ? 's' : ''}` : ''}. Consider archiving instead.</p>,
                  confirmLabel: 'Delete', danger: true,
                })) { await removeAccount(draft.id); back('accounts'); }
              }}>Delete…</button>
            </div>
          </section>
        )}
      </div>
    </Sheet>
  );
}

type Upd = (fn: (a: Account) => void) => void;

// ------------------------------------------------------------------ contributions

function ContributionsSection({ draft, upd, salary, ownerLabel }: { draft: Account; upd: Upd; salary: number; ownerLabel: string }) {
  const s = store.value!;
  const c = draft.contributions;
  const employer = EMPLOYER_TYPES.has(draft.type);
  const year = Number(today.value.slice(0, 4));
  const limits = [...s.assumptions.irsLimits].sort((a, b) => a.year - b.year);
  const row = limits.find((r) => r.year === year) ?? limits[limits.length - 1];
  const setEmp = (e: EmployeeContribution) => upd((a) => { a.contributions!.employee = e; });
  return (
    <section class="card" aria-label="Contributions">
      <div class="card-head"><h2>Contributions</h2><AssumptionChip id="conventions.contributions" /></div>
      <Toggle label="Contributions go into this account" checked={!!c} onChange={(on) => upd((a) => {
        if (on) a.contributions = defaultPlan(a.owner); else delete a.contributions;
      })} />
      {c && (
        <div class="stack">
          <SelectField label="Employee contribution" value={c.employee.mode} options={[
            { value: 'pctSalary', label: '% of salary' }, { value: 'fixed', label: 'Fixed amount' }, { value: 'none', label: 'None (employer only)' },
          ]} onChange={(m) => setEmp(m === 'pctSalary' ? { mode: 'pctSalary', pct: 0 } : m === 'fixed' ? { mode: 'fixed', amount: 0, per: 'month' } : { mode: 'none' })} />
          {c.employee.mode === 'pctSalary' && (
            <NumField label="Percent of salary" suffix="%" value={c.employee.pct} min={0} max={100}
              hint={salary > 0 ? `${money((c.employee.pct / 100) * salary)}/yr at ${ownerLabel}'s salary of ${money(salary)}` : `Set ${ownerLabel}'s salary in Settings → Household.`}
              onCommit={(n) => setEmp({ mode: 'pctSalary', pct: n })} />
          )}
          {c.employee.mode === 'fixed' && (() => {
            const e = c.employee;
            return (
              <div class="grid2">
                <NumField label="Amount" prefix="$" value={e.amount} min={0} onCommit={(n) => setEmp({ ...e, amount: n })} />
                <SelectField label="Per" value={e.per} options={[{ value: 'paycheck', label: 'Paycheck' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }]}
                  onChange={(p) => setEmp({ ...e, per: p, ...(p === 'paycheck' ? { paychecksPerYear: e.paychecksPerYear ?? 26 } : {}) })} />
                {e.per === 'paycheck' && (
                  <NumField label="Paychecks per year" value={e.paychecksPerYear ?? 26} min={1} max={52} onCommit={(n) => setEmp({ ...e, paychecksPerYear: Math.round(n) })} />
                )}
              </div>
            );
          })()}
          {c.employee.mode !== 'none' && (
            <>
              {employer && <Toggle label="Roth deferrals" checked={!!c.employeeIsRoth} onChange={(b) => upd((a) => { a.contributions!.employeeIsRoth = b || undefined; })} />}
              <Toggle label="Use catch-up contributions (50+, 60–63)" chip="catchUp" checked={c.catchUpEnabled} onChange={(b) => upd((a) => { a.contributions!.catchUpEnabled = b; })}
                hint={row ? `${row.year}: base ${money(row.deferral402g)}, catch-up ${money(row.catchUp50)}, ages 60–63 ${money(row.superCatchUp60to63)}${row.verified ? '' : ' (seed — verify)'}` : undefined} />
              <div class="grid2">
                <NumField label={c.employee.mode === 'pctSalary' ? 'Annual increase (pts)' : 'Annual increase'} suffix={c.employee.mode === 'pctSalary' ? 'pt' : '%'}
                  value={c.annualIncreasePct} min={0} max={100} onCommit={(n) => upd((a) => { a.contributions!.annualIncreasePct = n; })} />
                {c.employee.mode === 'pctSalary' && (
                  <NumField label="Max %" suffix="%" value={c.maxEmployeePct} allowEmpty min={0} max={100} placeholder="none"
                    onEmpty={() => upd((a) => { delete a.contributions!.maxEmployeePct; })}
                    onCommit={(n) => upd((a) => { a.contributions!.maxEmployeePct = n; })} />
                )}
              </div>
            </>
          )}
          {employer && <MatchEditor plan={c} upd={upd} salary={salary} compLimit={row?.compLimit401a17} />}
          {employer && (
            <NumField label="Employer non-elective / profit-sharing" suffix="%" value={c.employerNonElectivePct ?? 0} min={0} max={100}
              hint={salary > 0 && c.employerNonElectivePct ? `${money(((c.employerNonElectivePct ?? 0) / 100) * salary)}/yr` : '% of pay, regardless of your deferral'}
              onCommit={(n) => upd((a) => { a.contributions!.employerNonElectivePct = n || undefined; })} />
          )}
          <SelectField label="Contributions stop when this person retires" value={c.stopAtRetirementOf}
            options={[{ value: 'me', label: s.household.people.me.displayName }, { value: 'wife', label: s.household.people.wife.displayName }]}
            onChange={(v) => upd((a) => { a.contributions!.stopAtRetirementOf = v; })} />
        </div>
      )}
    </section>
  );
}

function MatchEditor({ plan, upd, salary, compLimit }: { plan: ContributionPlan; upd: Upd; salary: number; compLimit?: number }) {
  const tiers = plan.employerMatch;
  const info = matchInfo(plan, salary, compLimit ?? Infinity);
  const setTier = (i: number, patch: Partial<MatchTier>) => upd((a) => { Object.assign(a.contributions!.employerMatch[i], patch); });
  return (
    <div class="subcard">
      <div class="card-head"><h3>Employer match</h3><AssumptionChip id="matchTiers" /></div>
      <p><b>{matchSentence(tiers)}</b></p>
      {tiers.length > 0 && salary > 0 && (
        <p class="small">At your current {info.deferralPct.toFixed(1)}% you get <b>{money(info.match)}/yr</b>
          {info.match + 1 < info.maxMatch ? <> — the full match is {money(info.maxMatch)}/yr if you contribute {info.maxAtPct}%.</> : ' — the full match.'}
        </p>
      )}
      {tiers.map((t, i) => (
        <div class="grid3" key={i} style="margin-top:8px; align-items:end">
          <NumField label={`Tier ${i + 1}: match`} suffix="%" value={t.matchPct} min={0} max={1000} onCommit={(n) => setTier(i, { matchPct: n })} />
          <NumField label="of pay from" suffix="%" value={t.ofSalaryFromPct} min={0} max={100} onCommit={(n) => setTier(i, { ofSalaryFromPct: n })} />
          <div class="row" style="align-items:end; gap:4px">
            <NumField label="to" suffix="%" value={t.ofSalaryToPct} min={0} max={100} onCommit={(n) => setTier(i, { ofSalaryToPct: n })} />
            <button class="icon-btn" aria-label={`Remove tier ${i + 1}`} onClick={() => upd((a) => { a.contributions!.employerMatch.splice(i, 1); })}><Icon name="trash" /></button>
          </div>
        </div>
      ))}
      <button class="btn small" style="margin-top:10px" onClick={() => upd((a) => {
        const m = a.contributions!.employerMatch;
        const from = m.length ? Math.max(...m.map((x) => x.ofSalaryToPct)) : 0;
        m.push({ matchPct: m.length ? 50 : 100, ofSalaryFromPct: from, ofSalaryToPct: from + (m.length ? 2 : 4) });
      })}>+ Add tier</button>
    </div>
  );
}

// ------------------------------------------------------------------ holdings

function HoldingsSection({ draft, upd }: { draft: Account; upd: Upd }) {
  const total = holdingsTotal(draft);
  const ok = Math.abs(total - 100) < 0.01;
  const year = Number(today.value.slice(0, 4));
  const setH = (i: number, patch: Partial<Holding>) => upd((a) => { Object.assign(a.holdings[i], patch); });
  return (
    <section class="card" aria-label="Holdings">
      <div class="card-head"><h2>Holdings</h2><AssumptionChip id="proxies" /></div>
      {draft.holdings.length === 0 && <p class="small muted">No holdings entered — the engine models this account as a balanced 60/40 mix.</p>}
      {draft.holdings.map((h, i) => (
        <div class="subcard" key={h.id}>
          <div class="row">
            <h3 class="spacer">{h.name || `Holding ${i + 1}`}</h3>
            <button class="icon-btn" aria-label={`Remove ${h.name || `holding ${i + 1}`}`} onClick={() => upd((a) => { a.holdings.splice(i, 1); })}><Icon name="trash" /></button>
          </div>
          <div class="stack">
            <div class="grid2">
              <TextField label="Ticker" value={h.ticker ?? ''} onCommit={(v) => setH(i, { ticker: v.toUpperCase() || undefined })} />
              <NumField label="% of account" suffix="%" value={h.pctOfAccount} min={0} max={100} onCommit={(n) => setH(i, { pctOfAccount: n })} />
            </div>
            <TextField label="Fund name" value={h.name} onCommit={(v) => setH(i, { name: v })} />
            <div class="grid2">
              <SelectField label="Asset class" chip="proxies" value={h.assetClass}
                options={ASSET_CLASSES.map((c) => ({ value: c, label: CLASS_LABELS[c] }))}
                onChange={(c: AssetClass) => setH(i, { assetClass: c, ...(c === 'targetDate' && !h.targetYear ? { targetYear: year + 20 } : {}) })} />
              <NumField label="Expense ratio" chip="expenseRatio" suffix="%" value={h.expenseRatioPct} min={0} max={5} step="any" onCommit={(n) => setH(i, { expenseRatioPct: n })} />
            </div>
            {h.assetClass === 'targetDate' && (
              <NumField label="Target year" chip="glidePath" value={h.targetYear ?? year + 20} min={1990} max={2100} onCommit={(n) => setH(i, { targetYear: Math.round(n) })} />
            )}
            <FundReturnsEditor h={h} onChange={(fr) => setH(i, { fundReturns: fr })} />
          </div>
        </div>
      ))}
      <div class="row" style="margin-top:10px">
        <button class="btn small" onClick={() => upd((a) => {
          a.holdings.push({ id: newId('h'), name: '', pctOfAccount: Math.max(0, 100 - holdingsTotal(a)), expenseRatioPct: 0, assetClass: 'usLarge' });
        })}>+ Add holding</button>
        <span class="spacer" />
        {draft.holdings.length > 0 && (
          <span class={`tnum ${ok ? 'good-text' : 'warn-text'}`} role="status" aria-live="polite">
            Total {total.toFixed(2).replace(/\.00$/, '')}%{ok ? ' ✓' : ' — must be 100%'}
          </span>
        )}
      </div>
    </section>
  );
}

function FundReturnsEditor({ h, onChange }: { h: Holding; onChange: (fr: Holding['fundReturns']) => void }) {
  const spec = store.value!.assumptions.glidePath;
  const fr = h.fundReturns ?? {};
  const annual = Object.entries(fr.annual ?? {}).map(([y, v]) => [Number(y), v] as const).sort((a, b) => b[0] - a[0]);
  const { last } = useMemo(() => marketYears(), []);
  const comparable = h.assetClass !== 'companyStock';
  const set = (next: Holding['fundReturns']) => {
    const clean: NonNullable<Holding['fundReturns']> = {};
    if (next?.annual && Object.keys(next.annual).length) clean.annual = next.annual;
    if (next?.trailing && Object.keys(next.trailing).length) clean.trailing = next.trailing;
    onChange(clean.annual || clean.trailing ? clean : undefined);
  };
  return (
    <details class="plain">
      <summary>Fund past returns vs benchmark (optional)</summary>
      <div class="stack">
        <p class="small muted">
          Display only. Projections use the asset-class model minus the expense ratio — never the fund's own past.
          Benchmark = the {CLASS_LABELS[h.assetClass]} historical series (data through {last}). <AssumptionChip id="fundReturns" />
        </p>
        <h3 class="small">Trailing (annualized)</h3>
        <table class="tbl">
          <thead><tr><th>Period</th><th>Fund</th><th>Benchmark</th><th>Δ</th></tr></thead>
          <tbody>
            {TRAILING.map(({ key, years }) => {
              const b = comparable ? benchmarkTrailing(h, years, spec) : { pct: null, from: 0, to: 0 };
              const f = fr.trailing?.[key];
              return (
                <tr key={key}>
                  <td>{key}</td>
                  <td class="tbl-inputs">
                    <CellInput label={`Fund ${key} return %`} value={f ?? ''} onCommit={(raw) => {
                      const v = raw.trim();
                      const t = { ...(fr.trailing ?? {}) };
                      if (v === '' || !Number.isFinite(Number(v))) delete t[key]; else t[key] = Number(v);
                      set({ ...fr, trailing: t });
                    }} />
                  </td>
                  <td>{b.pct != null ? pct(b.pct, 1) : '—'}</td>
                  <td>{f != null && b.pct != null ? `${f - b.pct >= 0 ? '+' : ''}${(f - b.pct).toFixed(1)}` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {comparable && <p class="small muted">Benchmark trailing periods end in {last}; your fund's figures may end later.</p>}
        <h3 class="small">Annual returns</h3>
        <table class="tbl">
          <thead><tr><th>Year</th><th>Fund %</th><th>Benchmark</th><th /></tr></thead>
          <tbody>
            {annual.map(([y, v]) => {
              const b = comparable ? benchmarkYear(h, y, spec) : null;
              return (
                <tr key={y}>
                  <td>{y}</td>
                  <td class="tbl-inputs">
                    <CellInput label={`Fund return ${y} %`} value={v} onCommit={(raw) => {
                      const n = Number(raw);
                      if (Number.isFinite(n)) set({ ...fr, annual: { ...(fr.annual ?? {}), [y]: n } });
                    }} />
                  </td>
                  <td>{b != null ? pct(b, 1) : 'no data'}</td>
                  <td><button class="icon-btn" aria-label={`Remove ${y}`} onClick={() => { const a = { ...(fr.annual ?? {}) }; delete a[y]; set({ ...fr, annual: a }); }}><Icon name="trash" /></button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button class="btn small" onClick={() => {
          const ys = annual.map(([y]) => y);
          const next = ys.length ? Math.min(...ys) - 1 : last;
          set({ ...fr, annual: { ...(fr.annual ?? {}), [next]: 0 } });
        }}>+ Add year</button>
      </div>
    </details>
  );
}

// ------------------------------------------------------------------ ESOP

function EsopSection({ draft, upd }: { draft: Account; upd: Upd }) {
  const e = draft.esop ?? defaultEsop();
  const st = esopStatus({ ...draft, esop: e }, today.value)!;
  const setE = (fn: (x: EsopSettings) => void) => upd((a) => { a.esop ??= defaultEsop(); fn(a.esop); });
  const product = e.shares && e.sharePrice ? e.shares * e.sharePrice : null;
  return (
    <section class="card" aria-label="ESOP">
      <div class="card-head"><h2>ESOP</h2><AssumptionChip id="esop.model" /></div>
      <div class="kpis" style="margin:4px 0 10px">
        <div class="kpi"><div class="k-label">Vested now</div><div class="k-value">{st.vestedPct.toFixed(0)}%</div><div class="k-sub">{st.serviceYears.toFixed(1)} yrs of service</div></div>
        <div class="kpi"><div class="k-label">Vested / unvested</div><div class="k-value" style="font-size:1.2rem">{moneyCompact(st.vested)}</div><div class="k-sub">{moneyCompact(st.unvested)} unvested</div></div>
      </div>
      <div class="stack">
        <TextField label="Service start date" type="date" chip="esop.vesting" value={e.vesting.serviceStart}
          onCommit={(v) => { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) setE((x) => { x.vesting.serviceStart = v; }); }} />
        <div class="subcard">
          <h3>Vesting schedule</h3>
          {e.vesting.steps.map((step, i) => (
            <div class="row" key={i} style="align-items:end; margin-top:6px">
              <NumField label="After years" value={step.years} min={0} max={50} onCommit={(n) => setE((x) => { x.vesting.steps[i].years = n; x.vesting.steps.sort((a, b) => a.years - b.years); })} />
              <NumField label="Vested" suffix="%" value={step.vestedPct} min={0} max={100} onCommit={(n) => setE((x) => { x.vesting.steps[i].vestedPct = n; })} />
              <button class="icon-btn" aria-label={`Remove step ${i + 1}`} onClick={() => setE((x) => { x.vesting.steps.splice(i, 1); })}><Icon name="trash" /></button>
            </div>
          ))}
          <div class="row wrap" style="margin-top:8px">
            <button class="btn small" onClick={() => setE((x) => {
              const lastS = x.vesting.steps[x.vesting.steps.length - 1];
              x.vesting.steps.push({ years: (lastS?.years ?? 0) + 1, vestedPct: Math.min(100, (lastS?.vestedPct ?? 0) + 20) });
            })}>+ Add step</button>
            <button class="btn small" onClick={() => setE((x) => { x.vesting.steps = sevenYearGraded(x.vesting.serviceStart).steps; })}>7-yr graded</button>
            <button class="btn small" onClick={() => setE((x) => { x.vesting.steps = [{ years: 3, vestedPct: 100 }]; })}>3-yr cliff</button>
          </div>
        </div>
        <NumField label="Vested balance from statement (optional)" prefix="$" value={e.vestedBalanceOverride} allowEmpty min={0}
          onEmpty={() => setE((x) => { delete x.vestedBalanceOverride; })} onCommit={(n) => setE((x) => { x.vestedBalanceOverride = n; })} />
        <div class="grid2">
          <NumField label="Company growth" suffix="%" value={e.companyGrowthPct} min={-50} max={50} onCommit={(n) => setE((x) => { x.companyGrowthPct = n; })} />
          <SelectField label="Risk model" chip="esop.model" value={e.riskModel} options={[{ value: 'smallCapShifted', label: 'Small-cap shifted' }, { value: 'fixedRate', label: 'Fixed rate' }]}
            onChange={(v) => setE((x) => { x.riskModel = v; })} />
        </div>
        <SelectField label="Diversification" chip="esop.diversification" value={e.diversify}
          options={[{ value: 'statutory55', label: 'Statutory (55 + 10 yrs)' }, { value: 'fullAtRetirement', label: 'All at retirement' }, { value: 'none', label: 'None' }]}
          onChange={(v) => setE((x) => { x.diversify = v; })} />
        <SelectField label="Distribution" chip="esop.distribution" value={e.distribution}
          options={[{ value: 'rollToIraAtRetirement', label: 'Roll to IRA at retirement' }, { value: 'installments5y', label: '5 yearly installments' }]}
          onChange={(v) => setE((x) => { x.distribution = v; })} />
        <div class="subcard">
          <h3>Shares × price helper (optional)</h3>
          <div class="grid2">
            <NumField label="Shares" value={e.shares} allowEmpty min={0} onEmpty={() => setE((x) => { delete x.shares; })} onCommit={(n) => setE((x) => { x.shares = n; })} />
            <NumField label="Share price" prefix="$" value={e.sharePrice} allowEmpty min={0} onEmpty={() => setE((x) => { delete x.sharePrice; })} onCommit={(n) => setE((x) => { x.sharePrice = n; })} />
          </div>
          {product != null && (
            <button class="btn small" style="margin-top:8px" onClick={() => upd((a) => { a.balance = Math.round(product * 100) / 100; a.balanceAsOf = isoDate(); })}>
              Set balance = {money(product)}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ state plan

function StateSection({ draft, upd }: { draft: Account; upd: Upd }) {
  const s = store.value!;
  const choice = draft.stateChoice ?? 'dc';
  const owner = draft.owner === 'joint' ? null : draft.owner;
  const pensions = s.incomeStreams.filter((x): x is PensionStream => x.kind === 'pension' && (owner === null || x.owner === owner));
  const linked = pensions.find((x) => x.id === draft.linkedPensionId);
  return (
    <section class="card" aria-label="State retirement plan">
      <div class="card-head"><h2>State retirement plan</h2><AssumptionChip id="stateRefund" /><AssumptionChip id="mpsersMip" /></div>
      <SelectField label="Plan choice" value={choice} options={[
        { value: 'pension', label: 'Pension — contributions stay in the plan (no separate balance)' },
        { value: 'refundOfContributions', label: 'Refund of contributions (gives up the pension)' },
        { value: 'dc', label: 'Defined contribution (stay invested)' },
      ]}
        onChange={(v) => upd((a) => { a.stateChoice = v; })} />
      {choice !== 'dc' && (
        <div class="stack" style="margin-top:10px">
          <SelectField label="Linked pension" value={draft.linkedPensionId ?? ''}
            options={[{ value: '', label: pensions.length ? 'None' : 'No pension for this owner — add one under Income' }, ...pensions.map((x) => ({ value: x.id, label: x.name || 'Pension' }))]}
            onChange={(v) => upd((a) => { if (v) a.linkedPensionId = v; else a.linkedPensionId = undefined; })} />
          <p class="small muted">
            {choice === 'pension'
              ? <>The {money(draft.balance)} balance is the member contributions that fund {linked ? <>“{linked.name}”</> : 'the pension'}. It is <b>not counted</b> in net worth or projected — the pension is paid instead, so nothing is counted twice.</>
              : <>A refund pays back the contributions and <b>gives up the pension</b>: {linked ? <>“{linked.name}”</> : 'the linked pension'} is not paid in the projection.</>}
            {choice === 'pension' && !linked && <> Link the pension stream so the plan knows which pension these contributions buy.</>}
          </p>
        </div>
      )}
      {choice === 'refundOfContributions' && (
        <div class="stack" style="margin-top:10px">
          <NumField label="Refund amount" prefix="$" value={draft.refundAmount ?? 0} min={0} hint="0 = use the balance" onCommit={(n) => upd((a) => { a.refundAmount = n; })} />
          <NumField label="Refund at age" value={draft.refundAtAge} allowEmpty min={18} max={100} placeholder="retirement age"
            onEmpty={() => upd((a) => { delete a.refundAtAge; })} onCommit={(n) => upd((a) => { a.refundAtAge = n; })} />
          <SelectField label="Refund goes to" value={draft.refundDestination ?? 'trad_ira'} options={[{ value: 'trad_ira', label: 'Traditional IRA (rollover, untaxed)' }, { value: 'taxable', label: 'Taxable account (taxed now)' }]}
            onChange={(v) => upd((a) => { a.refundDestination = v; })} />
        </div>
      )}
      <p class="small muted">As of {date(draft.balanceAsOf)}.</p>
    </section>
  );
}
