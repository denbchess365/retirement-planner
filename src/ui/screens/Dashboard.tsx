import type { RunResult } from '../../engine/types';
import type { ReturnMethod } from '../../model/schema';
import { needsBackupReminder, storeHasData } from '../../storage/backup';
import { AssumptionChip, Banner, BigMoney, Seg } from '../components/ui';
import { FanChart } from '../components/charts';
import { age, date, moneyCompact, pct } from '../format';
import { activeAccounts, esopStatus, netWorth, pensionContributionsTotal, staleAccounts } from '../logic';
import { navigate } from '../router';
import { mainError, mainKey, mainProgress, mainResult, mainRunning, mainSustainable, runKey } from '../runs';
import { clearDemo, displayMode, exportNow, patchAssumptions, planInput, snoozeBackup, store, today } from '../state';
import { confirmDialog } from '../components/ui';

export const METHOD_OPTIONS: { value: ReturnMethod; label: string }[] = [
  { value: 'monteCarlo', label: 'Monte Carlo' },
  { value: 'historical', label: 'Historical' },
  { value: 'deterministic', label: 'Fixed' },
];

export function setMethod(m: ReturnMethod) {
  return patchAssumptions((a) => ({ ...a, method: m }));
}
export function setDisplayMode(m: 'real' | 'nominal') {
  return patchAssumptions((a) => ({ ...a, displayMode: m }));
}

export function successStatus(r: RunResult, target: number): { cls: 'good' | 'warn' | 'bad'; text: string } {
  if (r.method === 'deterministic') return r.successPct >= 100 ? { cls: 'good', text: 'Lasts to horizon' } : { cls: 'bad', text: 'Runs short' };
  if (r.successPct >= target) return { cls: 'good', text: 'On track' };
  if (r.successPct >= Math.max(0, target - 15)) return { cls: 'warn', text: 'Borderline' };
  return { cls: 'bad', text: 'At risk' };
}

export function StatusLabel({ cls, text }: { cls: string; text: string }) {
  return <span class={`status ${cls}`}><span class="dot" aria-hidden="true" />{text}</span>;
}

export function DemoBanner() {
  const s = store.value;
  if (!s?.household.demo) return null;
  return (
    <Banner kind="demo" icon="D" label="Demo data" actions={
      <button class="btn small" onClick={async () => {
        if (await confirmDialog({ title: 'Clear demo data?', message: 'This removes the demo household and starts setup with empty templates.', confirmLabel: 'Clear demo', danger: true })) await clearDemo();
      }}>Clear demo</button>
    }>
      <b>DEMO</b> — you are looking at a fake household ("Example" names, round numbers). Nothing here is real.
    </Banner>
  );
}

export function ModeToggle() {
  return (
    <div class="row" style="gap:4px">
      <div style="flex:1">
        <Seg label="Dollar display" value={displayMode.value} onChange={setDisplayMode}
          options={[{ value: 'real', label: "Today's $" }, { value: 'nominal', label: 'Future $' }]} />
      </div>
      <AssumptionChip id="realNominal" />
    </div>
  );
}

export function Dashboard() {
  const s = store.value!;
  const r = mainResult.value;
  const mode = displayMode.value;
  const t = today.value;
  const A = s.assumptions;
  const names = { me: s.household.people.me.displayName, wife: s.household.people.wife.displayName };
  const nw = netWorth(s);
  const penContrib = pensionContributionsTotal(s);
  const esops = activeAccounts(s).map((a) => ({ a, st: esopStatus(a, t) })).filter((x) => x.st && x.a.balance > 0);
  const unvested = esops.reduce((sum, x) => sum + x.st!.unvested, 0);
  const stale = staleAccounts(s, t);
  const showBackup = needsBackupReminder(s.meta, new Date(), storeHasData(s)) && !s.household.demo;
  const status = r ? successStatus(r, A.targetSuccessPct) : null;
  const bal = r ? r.balanceAtRetirement[mode] : null;
  const retireYear = r ? r.calendarYears[r.retirementYearIdx] : null;
  const fresh = !!r && !!planInput.value && mainKey.value === runKey(planInput.value);
  const busy = mainRunning.value || !fresh;

  return (
    <div data-fresh={fresh && !mainRunning.value ? 'true' : 'false'}>
      <DemoBanner />
      {showBackup && (
        <Banner kind="info" icon="↓" label="Backup reminder" actions={
          <>
            <button class="btn small primary" onClick={() => exportNow()}>Export backup</button>
            <button class="btn small" onClick={() => snoozeBackup()}>Snooze 7 days</button>
          </>
        }>
          {s.meta.lastExportAt ? `Last backup ${date(s.meta.lastExportAt)}.` : 'You have never exported a backup.'} Your data lives only on this device.
        </Banner>
      )}
      {stale.length > 0 && (
        <Banner kind="warn" label="Stale balances" actions={<button class="btn small" onClick={() => navigate('history')}>Update balances</button>}>
          <span class="row" style="gap:2px"><b>{stale.length} balance{stale.length > 1 ? 's are' : ' is'} over 90 days old</b><AssumptionChip id="staleBalance" /></span>
          <span class="small muted">{stale.map((a) => `${a.name} (${date(a.balanceAsOf)})`).join(', ')}</span>
        </Banner>
      )}
      {A.spendingGoalMonthlyToday <= 0 && (
        <Banner kind="info" label="Spending goal missing" actions={<button class="btn small" onClick={() => navigate('settings/plan')}>Set spending goal</button>}>
          Set your monthly retirement spending goal to get a meaningful success rate.
        </Banner>
      )}

      <div class="card" style="padding:10px">
        <div class="row" style="gap:4px">
          <div style="flex:1"><Seg label="Projection method" value={A.method} onChange={setMethod} options={METHOD_OPTIONS} /></div>
          <AssumptionChip id="method" />
        </div>
        <div style="margin-top:8px"><ModeToggle /></div>
        {busy && (
          <div class="progress" role="progressbar" aria-label="Running projection" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(mainProgress.value * 100)}>
            <div style={`width:${Math.max(5, mainProgress.value * 100)}%`} />
          </div>
        )}
      </div>

      {mainError.value && <Banner kind="warn">Projection failed: {mainError.value}</Banner>}

      {busy && r && <p class="small muted" role="status" style="margin:0 4px 8px">Updating projection… numbers below are from the previous run.</p>}
      <div class="kpis">
        <div class="kpi wide">
          <div class="k-label">Net worth today</div>
          <div class="k-value xl"><BigMoney value={nw} /></div>
          {penContrib > 0.5 && (
            <div class="k-sub">{moneyCompact(penContrib)} in pension contributions, not counted (they fund the pension) <AssumptionChip id="stateRefund" /></div>
          )}
          {unvested > 0.5 && (
            <div class="k-sub">
              Includes {moneyCompact(unvested)} unvested ESOP ({esops.map((x) => `${x.a.name}: ${x.st!.vestedPct.toFixed(0)}% vested`).join(', ')}) <AssumptionChip id="esop.vesting" />
            </div>
          )}
        </div>

        <div class="kpi wide" aria-busy={busy} style={busy && r ? 'opacity:0.55' : ''}>
          <div class="k-label">Probability of success <AssumptionChip id="success" /></div>
          {r && status ? (
            <>
              <div class="row" style="align-items:baseline; gap:12px">
                <div class={`k-value xl ${status.cls}-text`}>{pct(r.successPct)}</div>
                <StatusLabel {...status} />
              </div>
              <div class="k-sub">
                {r.method === 'monteCarlo' ? `${r.sims.toLocaleString()} simulations` : r.method === 'historical' ? `${r.sims} historical start years` : 'Fixed returns'}
                {' '}· target {A.targetSuccessPct}% · to age {A.horizonAge} of the younger spouse
              </div>
            </>
          ) : <div class="k-value muted">…</div>}
        </div>

        <div class="kpi wide" style={busy && r ? 'opacity:0.55' : ''}>
          <div class="k-label">Balance at retirement{retireYear ? ` (${retireYear})` : ''} <AssumptionChip id="balanceAtRetirement" /></div>
          {bal ? (
            <>
              <div class="k-value"><BigMoney value={bal.p50} /> <span class="small muted">median</span></div>
              <RangeBar lo={bal.p10} mid={bal.p50} hi={bal.p90} />
              <div class="k-sub tnum">10th–90th percentile: {moneyCompact(bal.p10)} – {moneyCompact(bal.p90)}</div>
            </>
          ) : <div class="k-value muted">…</div>}
        </div>

        <div class="kpi">
          <div class="k-label">Sustainable income <AssumptionChip id="sustainableIncome" /></div>
          <div class="k-value">{mainSustainable.value != null ? moneyCompact(mainSustainable.value) : <span class="muted small">{busy || r ? 'Computing…' : '—'}</span>}</div>
          <div class="k-sub">per month, today's $, at {A.targetSuccessPct}% success</div>
        </div>
        <div class="kpi">
          <div class="k-label">Money runs out <AssumptionChip id="depletionAge" /></div>
          {r ? (
            r.method === 'deterministic' ? (
              <div class="k-value">{r.depletionAgeMe.worst == null ? 'Never' : `Age ${age(Math.floor(r.depletionAgeMe.worst))}`}</div>
            ) : (
              <>
                <div class="k-value">{r.depletionAgeMe.p10 == null ? 'Never' : `Age ${Math.floor(r.depletionAgeMe.p10)}`}</div>
                <div class="k-sub">bad case (10th pct) for {names.me}; worst: {r.depletionAgeMe.worst == null ? 'never' : `age ${Math.floor(r.depletionAgeMe.worst)}`}</div>
              </>
            )
          ) : <div class="k-value muted">…</div>}
        </div>
      </div>

      {r && (
        <div class="card">
          <div class="card-head"><h2>Total balance over time</h2><AssumptionChip id="fanChart" /></div>
          <p class="small muted">{mode === 'real' ? "Today's dollars" : 'Future (nominal) dollars'} · {r.method === 'deterministic' ? 'single fixed-return path' : 'percentiles across outcomes'}</p>
          <FanChart years={r.calendarYears} ageMe={r.ageMe} ageWife={r.ageWife} fan={r.fan[mode]} retirementIdx={r.retirementYearIdx} names={names}
            modeLabel={mode === 'real' ? "today's dollars" : 'nominal dollars'} />
        </div>
      )}

      {r?.historical && <HistoricalCard r={r} />}

      {r && r.warnings.length > 0 && (
        <div class="card">
          <h2>Notes on this projection</h2>
          <ul class="small" style="padding-left:18px; margin:6px 0 0">
            {r.warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        </div>
      )}

      <p class="footer-note">
        Educational planning estimates, not financial, tax or legal advice. Results depend on assumptions you can view and change.{' '}
        <AssumptionChip id="conventions.timing" />
      </p>
    </div>
  );
}

function RangeBar({ lo, mid, hi }: { lo: number; mid: number; hi: number }) {
  const max = Math.max(hi, 1) * 1.1;
  const l = (lo / max) * 100, w = ((hi - lo) / max) * 100, m = (mid / max) * 100;
  return (
    <div class="range-bar" aria-hidden="true">
      <div class="fill" style={`left:${l}%; width:${Math.max(1, w)}%`} />
      <div class="mid" style={`left:calc(${m}% - 1px)`} />
    </div>
  );
}

function HistoricalCard({ r }: { r: RunResult }) {
  const h = r.historical!;
  const rows: { label: string; w: typeof h.best }[] = [
    { label: 'Best', w: h.best }, { label: 'Median', w: h.median }, { label: 'Worst', w: h.worst },
  ];
  const wins = h.windows.length ? h.windows : null;
  const failures = wins ? wins.filter((w) => !w.success).map((w) => w.startYear) : [];
  return (
    <div class="card">
      <div class="card-head"><h2>Historical start years</h2><AssumptionChip id="method.historical" /></div>
      <table class="tbl">
        <thead><tr><th>Start year</th><th>Outcome</th><th>At retirement</th><th>At horizon</th></tr></thead>
        <tbody>
          {rows.map(({ label, w }) => (
            <tr key={label}>
              <td><b>{label}</b>: {w.startYear}{w.wrapped ? '*' : ''}</td>
              <td>{w.success ? 'Lasts' : `Runs out at ${w.depletionAgeMe != null ? Math.floor(w.depletionAgeMe) : '—'}`}</td>
              <td>{moneyCompact(w.balanceAtRetirement)}</td>
              <td>{moneyCompact(w.endBalance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="small muted">Balances in today's dollars. * = window wraps past the last data year.</p>
      {wins && failures.length > 0 && <p class="small">Failing start years ({failures.length} of {wins.length}): {failures.join(', ')}</p>}
      {wins && failures.length === 0 && <p class="small good-text">Every one of the {wins.length} historical start years lasted to the horizon.</p>}
    </div>
  );
}
