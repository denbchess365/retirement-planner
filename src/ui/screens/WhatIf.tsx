import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { RunResult } from '../../engine/types';
import type { PersonId, Scenario, ScenarioOverrides, StoreSnapshot } from '../../model/schema';
import { buildPlanInput } from '../../model/buildPlanInput';
import { newId } from '../../storage/repo';
import { createEngineClient, debounce, isSuperseded } from '../../worker/client';
import { AssumptionChip, SelectField, Slider, TextField, Toggle, confirmDialog } from '../components/ui';
import { age, deltaMoney, deltaPts, money, moneyCompact, pct, signed } from '../format';
import { mainKey, mainResult, mainSustainable, requestFor, runFull, runKey } from '../runs';
import { displayMode, planInput, removeScenario, saveScenario, showToast, store, today } from '../state';
import {
  baselineLevers, describeOverrides, findTargets, leversToOverrides, overridesToLevers, type WhatIfLevers, type WhatIfTargets,
} from '../whatif';
import { DemoBanner, ModeToggle, StatusLabel, successStatus } from './Dashboard';

// ------------------------------------------------------------------ module state (survives tab switches)

const live = createEngineClient();
const basePrev = createEngineClient();
const cmp = createEngineClient();

const levers = signal<WhatIfLevers | null>(null);
const leversFor = signal('');           // plan key the levers were initialised from
interface LiveOut { r: RunResult; approx: boolean; ms: number; sustainable: number | null }
const liveOut = signal<LiveOut | null>(null);
const liveBusy = signal(false);
const basePreview = signal<{ key: string; r: RunResult } | null>(null);
let liveGen = 0;

function scenarioOf(o: ScenarioOverrides): Scenario {
  return { id: 'whatif', name: 'What-If', createdAt: today.value, overrides: o };
}

function ctx(s: StoreSnapshot) {
  const t = findTargets(s);
  const base = baselineLevers(s, t);
  return { t, base };
}

function runLive(full: boolean): void {
  const s = store.value, l = levers.value;
  if (!s || !l) return;
  const { t, base } = ctx(s);
  const input = buildPlanInput(s, scenarioOf(leversToOverrides(l, base, t)), today.value);
  const A = input.assumptions;
  const req = requestFor(input, full ? A.simCount : A.previewSimCount, full);
  const gen = ++liveGen;
  const t0 = performance.now();
  liveBusy.value = true;
  live.run(req, undefined, (m) => {
    if (gen === liveGen && liveOut.value) liveOut.value = { ...liveOut.value, sustainable: m };
  }).then((r) => {
    if (gen !== liveGen) return;
    liveOut.value = { r, approx: !full && A.method === 'monteCarlo', ms: performance.now() - t0, sustainable: null };
    liveBusy.value = false;
  }).catch((e) => {
    if (isSuperseded(e)) return;
    liveBusy.value = false;
    showToast(`What-If run failed: ${(e as Error).message}`);
  });
}
const previewSoon = debounce(() => runLive(false), 120);

function ensureBasePreview(): void {
  const input = planInput.value;
  if (!input || input.assumptions.method !== 'monteCarlo') return;
  const key = runKey(input);
  if (basePreview.value?.key === key) return;
  basePrev.run(requestFor(input, input.assumptions.previewSimCount, false))
    .then((r) => { basePreview.value = { key, r }; })
    .catch((e) => { if (!isSuperseded(e)) console.error(e); });
}

// ------------------------------------------------------------------ screen

export function WhatIf() {
  const s = store.value!;
  const input = planInput.value!;
  const key = runKey(input);
  const { t, base } = ctx(s);
  useEffect(() => {
    if (leversFor.value !== key || !levers.value) {
      levers.value = base;
      leversFor.value = key;
      liveOut.value = null;
    }
    ensureBasePreview();
  }, [key]);
  const l = levers.value ?? base;
  const names = { me: s.household.people.me.displayName, wife: s.household.people.wife.displayName };
  const set = (patch: Partial<WhatIfLevers>) => { levers.value = { ...l, ...patch }; previewSoon(); };
  const commit = (patch: Partial<WhatIfLevers>) => { levers.value = { ...l, ...patch }; previewSoon.cancel(); runLive(true); };
  const changed = Object.keys(leversToOverrides(l, base, t)).length > 0;
  const accName = (id: string | null) => s.accounts.find((a) => a.id === id)?.name ?? '—';
  const wifeAcc = t.wife ? s.accounts.find((a) => a.id === t.wife!.accountId) : undefined;

  return (
    <div>
      <DemoBanner />
      <ResultsCard changed={changed} />
      <div class="card">
        <div class="card-head"><h2>Adjust the plan</h2>
          <button class="btn small" disabled={!changed} onClick={() => { levers.value = base; liveOut.value = null; previewSoon.cancel(); }}>Reset</button>
        </div>
        <p class="small muted">Drag for a quick estimate (≈, {s.assumptions.previewSimCount} simulations); release for the full run.</p>

        {l.mePct != null ? (
          <Slider id="wi-me-pct" label={`${names.me}: ${accName(t.meAccountId)} contribution`} chip="matchTiers" min={0} max={50} step={0.5} value={l.mePct}
            baseline={base.mePct} format={(v) => `${v.toFixed(1)}%`} onInput={(v) => set({ mePct: v })} onCommit={(v) => commit({ mePct: v })} />
        ) : <p class="small muted">Add a %-of-salary 401(k) for {names.me} to use the contribution slider.</p>}

        {l.wifeValue != null && t.wife ? (
          t.wife.mode === 'pct' ? (
            <Slider id="wi-wife" label={`${names.wife}: ${wifeAcc?.name} contribution`} min={0} max={50} step={0.5} value={l.wifeValue} baseline={base.wifeValue}
              format={(v) => `${v.toFixed(1)}%`} onInput={(v) => set({ wifeValue: v })} onCommit={(v) => commit({ wifeValue: v })} />
          ) : (
            <Slider id="wi-wife" label={`${names.wife}: ${wifeAcc?.name} per month`} min={0} max={3000} step={25} value={l.wifeValue} baseline={base.wifeValue}
              format={(v) => `${money(v)}/mo`} onInput={(v) => set({ wifeValue: v })} onCommit={(v) => commit({ wifeValue: v })} />
          )
        ) : <p class="small muted">Add contributions to one of {names.wife}'s accounts to use her slider.</p>}

        {t.extraCandidates.length > 0 && (
          <div class="subcard">
            <SelectField label="Extra monthly savings go to" value={l.extraAccountId ?? ''} options={t.extraCandidates.map((c) => ({ value: c.id, label: c.name }))}
              onChange={(v) => commit({ extraAccountId: v })} />
            <Slider id="wi-extra" label="Extra savings" min={0} max={5000} step={50} value={l.extraMonthly} baseline={0}
              format={(v) => `${money(v)}/mo`} onInput={(v) => set({ extraMonthly: v })} onCommit={(v) => commit({ extraMonthly: v })} />
          </div>
        )}

        {(['me', 'wife'] as PersonId[]).map((pid) => (
          <Slider key={`r-${pid}`} id={`wi-retire-${pid}`} label={`${names[pid]} retires at`} chip="retirementAge" min={50} max={75} step={0.5} value={l.retire[pid]}
            baseline={base.retire[pid]} format={age} onInput={(v) => set({ retire: { ...l.retire, [pid]: v } })} onCommit={(v) => commit({ retire: { ...l.retire, [pid]: v } })} />
        ))}
        {(['me', 'wife'] as PersonId[]).map((pid) => l.claim[pid] != null && (
          <Slider key={`c-${pid}`} id={`wi-claim-${pid}`} label={`${names[pid]} claims Social Security at`} chip="ssFactors" min={62} max={70} step={1 / 12} value={l.claim[pid]!}
            baseline={base.claim[pid]} format={age} onInput={(v) => set({ claim: { ...l.claim, [pid]: v } })} onCommit={(v) => commit({ claim: { ...l.claim, [pid]: Math.round(v * 12) / 12 } })} />
        ))}
        <Slider id="wi-spend" label="Spending goal (today's $)" chip="spendingGoal" min={0} max={Math.max(15000, Math.ceil((base.spending * 2) / 1000) * 1000)} step={100}
          value={l.spending} baseline={base.spending} format={(v) => `${money(v)}/mo`} onInput={(v) => set({ spending: v })} onCommit={(v) => commit({ spending: v })} />
        <Toggle label="Override stock allocation" chip="allocationOverride" checked={l.equityPct != null} onChange={(b) => commit({ equityPct: b ? 60 : null })} />
        {l.equityPct != null && (
          <Slider id="wi-equity" label="Stocks" min={0} max={100} step={5} value={l.equityPct} format={(v) => `${v}% stocks / ${100 - v}% bonds`}
            onInput={(v) => set({ equityPct: v })} onCommit={(v) => commit({ equityPct: v })} />
        )}
        <SaveScenario overrides={leversToOverrides(l, base, t)} disabled={!changed} />
      </div>
      <PlusOneCard t={t} />
      <ScenariosCard t={t} base={base} />
    </div>
  );
}

// ------------------------------------------------------------------ results

function ResultsCard({ changed }: { changed: boolean }) {
  const s = store.value!;
  const mode = displayMode.value;
  const input = planInput.value!;
  const out = liveOut.value;
  const baseFull = mainKey.value === runKey(input) ? mainResult.value : null;
  const baseP = basePreview.value?.key === runKey(input) ? basePreview.value.r : null;
  const cur = changed && out ? out.r : baseFull;
  const approx = changed && !!out?.approx;
  const baseline = approx ? baseP : baseFull;
  const sustain = changed && out ? out.sustainable : mainSustainable.value;
  const target = s.assumptions.targetSuccessPct;
  return (
    <div class="card" aria-live="polite" aria-busy={liveBusy.value}>
      <div class="card-head"><h2>{changed ? 'What-If result' : 'Baseline'}</h2><AssumptionChip id="commonRandomNumbers" /></div>
      <ModeToggle />
      <div class="kpis" style="margin:10px 0 0">
        <div class="kpi">
          <div class="k-label">Success</div>
          <div class={`k-value ${cur ? `${successStatus(cur, target).cls}-text` : ''}`} data-testid="wi-success">
            {cur ? <span class={approx ? 'approx' : ''}>{pct(cur.successPct)}</span> : '…'}
          </div>
          {cur && <div data-testid="wi-status"><StatusLabel {...successStatus(cur, target)} /></div>}
          <div class="k-sub">{cur && baseline && changed ? `${deltaPts(cur.successPct - baseline.successPct)} vs baseline` : 'baseline'}</div>
        </div>
        <div class="kpi">
          <div class="k-label">At retirement (median)</div>
          <div class="k-value">{cur ? <span class={approx ? 'approx' : ''}>{moneyCompact(cur.balanceAtRetirement[mode].p50)}</span> : '…'}</div>
          <div class="k-sub">{cur && baseline && changed ? `${deltaMoney(cur.balanceAtRetirement[mode].p50 - baseline.balanceAtRetirement[mode].p50)} vs baseline` : ''}</div>
        </div>
        <div class="kpi wide">
          <div class="k-label">Sustainable income (today's $/mo)</div>
          <div class="k-value" style="font-size:1.4rem">
            {sustain != null ? moneyCompact(sustain) : <span class="muted small">{approx ? 'release the slider for this' : 'computing…'}</span>}
            {changed && sustain != null && mainSustainable.value != null && <span class="small muted"> {deltaMoney(sustain - mainSustainable.value)} vs baseline</span>}
          </div>
        </div>
      </div>
      {out && changed && <p class="small muted" data-testid="wi-timing">{approx ? 'Preview' : 'Full run'}: {out.r.sims.toLocaleString()} {out.r.method === 'historical' ? 'windows' : 'sims'} in {Math.round(out.ms)} ms{liveBusy.value ? ' · updating…' : ''}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ save / list / compare scenarios

function SaveScenario({ overrides, disabled }: { overrides: ScenarioOverrides; disabled: boolean }) {
  const [name, setName] = useState('');
  return (
    <div class="row" style="margin-top:12px; align-items:end">
      <div class="field spacer">
        <label class="f-label" for="wi-scn-name">Save as scenario</label>
        <input id="wi-scn-name" class="input" value={name} placeholder="e.g. Retire at 63" autoComplete="off"
          onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      </div>
      <button class="btn primary" disabled={disabled} onClick={async () => {
        const n = name.trim() || `Scenario ${store.value!.scenarios.length + 1}`;
        await saveScenario({ id: newId('scn'), name: n, createdAt: today.value, overrides });
        setName('');
        showToast(`Saved "${n}"`);
      }}>Save</button>
    </div>
  );
}

interface CompareRow { name: string; r: RunResult; sustainable: number | null }
const compareRows = signal<CompareRow[] | null>(null);
const compareStatus = signal('');
let cmpGen = 0;

async function runCompare(ids: string[]): Promise<void> {
  const s = store.value!;
  const gen = ++cmpGen;
  compareRows.value = [];
  const jobs: { name: string; sc?: Scenario }[] = [{ name: 'Baseline' }, ...ids.map((id) => ({ name: s.scenarios.find((x) => x.id === id)!.name, sc: s.scenarios.find((x) => x.id === id)! }))];
  for (let i = 0; i < jobs.length; i++) {
    compareStatus.value = `Running ${i + 1} of ${jobs.length}…`;
    const input = buildPlanInput(s, jobs[i].sc, today.value);
    try {
      const res = await runFull(cmp, requestFor(input));
      if (!res || gen !== cmpGen) return;
      compareRows.value = [...compareRows.value!, { name: jobs[i].name, r: res.result, sustainable: res.sustainable }];
    } catch (e) {
      compareStatus.value = `Failed: ${(e as Error).message}`;
      return;
    }
  }
  compareStatus.value = '';
}

function ScenariosCard({ t, base }: { t: WhatIfTargets; base: WhatIfLevers }) {
  const s = store.value!;
  const mode = displayMode.value;
  const [sel, setSel] = useState<string[]>([]);
  const names = { me: s.household.people.me.displayName, wife: s.household.people.wife.displayName };
  const accName = (id: string) => s.accounts.find((a) => a.id === id)?.name ?? 'account';
  const rows = compareRows.value;
  const b = rows?.[0];
  return (
    <div class="card">
      <div class="card-head"><h2>Saved scenarios</h2></div>
      {s.scenarios.length === 0 && <p class="small muted">Move the sliders, then save to keep a scenario.</p>}
      <ul class="list">
        {s.scenarios.map((sc) => (
          <li class="list-item" key={sc.id} style="flex-wrap:wrap">
            <label class="check" style="min-height:44px">
              <input type="checkbox" checked={sel.includes(sc.id)} aria-label={`Compare ${sc.name}`}
                disabled={!sel.includes(sc.id) && sel.length >= 3}
                onChange={(e) => setSel((e.target as HTMLInputElement).checked ? [...sel, sc.id] : sel.filter((x) => x !== sc.id))} />
            </label>
            <div class="li-main">
              <TextField label={<span class="sr-only">Scenario name</span>} value={sc.name} onCommit={(v) => v.trim() && saveScenario({ ...sc, name: v.trim() })} />
              <div class="li-sub" style="margin-top:4px">{describeOverrides(sc.overrides, names, accName)}</div>
            </div>
            <div class="row">
              <button class="btn small" onClick={() => { levers.value = overridesToLevers(sc.overrides, base, t); runLive(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Load</button>
              <button class="btn small danger" onClick={async () => {
                if (await confirmDialog({ title: `Delete "${sc.name}"?`, message: 'The saved scenario is removed.', confirmLabel: 'Delete', danger: true })) {
                  setSel(sel.filter((x) => x !== sc.id));
                  await removeScenario(sc.id);
                }
              }}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
      {s.scenarios.length > 0 && (
        <button class="btn primary block" style="margin-top:10px" disabled={sel.length < 1} onClick={() => runCompare(sel)}>
          Compare {sel.length ? `${sel.length} ` : ''}vs baseline
        </button>
      )}
      {compareStatus.value && <p class="small muted" role="status">{compareStatus.value}</p>}
      {rows && rows.length > 0 && b && (
        <div class="scroll-x" style="margin-top:10px">
          <table class="tbl" aria-label="Scenario comparison">
            <thead><tr><th>Scenario</th><th>Success</th><th>Retire p50</th><th>Income/mo</th></tr></thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.name + i}>
                  <td><b>{row.name}</b></td>
                  <td>{pct(row.r.successPct)}{i > 0 && <div class="small muted">{deltaPts(row.r.successPct - b.r.successPct)}</div>}</td>
                  <td>{moneyCompact(row.r.balanceAtRetirement[mode].p50)}{i > 0 && <div class="small muted">{deltaMoney(row.r.balanceAtRetirement[mode].p50 - b.r.balanceAtRetirement[mode].p50)}</div>}</td>
                  <td>{row.sustainable != null ? moneyCompact(row.sustainable) : '—'}{i > 0 && row.sustainable != null && b.sustainable != null && <div class="small muted">{deltaMoney(row.sustainable - b.sustainable)}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p class="small muted">Same seed for every row (common random numbers) <AssumptionChip id="commonRandomNumbers" /></p>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ "+1% contribution"

interface PlusOne { accountId: string; base: CompareRow; plus: CompareRow }
const plusOne = signal<PlusOne | null>(null);
const plusBusy = signal(false);

function PlusOneCard({ t }: { t: WhatIfTargets }) {
  const s = store.value!;
  const [acc, setAcc] = useState(t.meAccountId ?? t.pctAccounts[0]?.id ?? '');
  if (!t.pctAccounts.length) return null;
  const a = t.pctAccounts.find((x) => x.id === acc) ?? t.pctAccounts[0];
  const account = s.accounts.find((x) => x.id === a.id)!;
  const salary = s.household.people[a.owner].salary;
  const perYear = salary * 0.01;
  const paychecks = 26;
  const taxRate = (s.assumptions.taxes.federalEffectivePct + s.assumptions.taxes.stateEffectivePct) / 100;
  const pretax = account.taxTreatment === 'pretax' && !account.contributions?.employeeIsRoth;
  const res = plusOne.value?.accountId === a.id ? plusOne.value : null;
  const mode = displayMode.value;
  const calc = async () => {
    const gen = ++cmpGen;
    plusBusy.value = true;
    plusOne.value = null;
    try {
      const b = await runFull(cmp, requestFor(buildPlanInput(s, undefined, today.value)));
      if (!b || gen !== cmpGen) return;
      const ov: ScenarioOverrides = { accountContrib: { [a.id]: { employeePct: a.pct + 1 } } };
      const p = await runFull(cmp, requestFor(buildPlanInput(s, scenarioOf(ov), today.value)));
      if (!p || gen !== cmpGen) return;
      plusOne.value = { accountId: a.id, base: { name: 'Baseline', r: b.result, sustainable: b.sustainable }, plus: { name: '+1%', r: p.result, sustainable: p.sustainable } };
    } catch (e) {
      showToast(`Calculation failed: ${(e as Error).message}`);
    } finally {
      if (gen === cmpGen) plusBusy.value = false;
    }
  };
  return (
    <div class="card">
      <div class="card-head"><h2>What does +1% contribution buy me?</h2><AssumptionChip id="matchTiers" /></div>
      {t.pctAccounts.length > 1 && (
        <SelectField label="Account" value={a.id} options={t.pctAccounts.map((x) => ({ value: x.id, label: `${x.name} (${x.pct}%)` }))} onChange={setAcc} />
      )}
      <p class="small">{account.name}: {a.pct}% → <b>{a.pct + 1}%</b> of {money(salary)} salary costs <b>{money(perYear / paychecks, true)}</b> per paycheck (26/yr) or <b>{money(perYear / 12)}</b>/month
        {pretax ? <> — about {money((perYear * (1 - taxRate)) / 12)}/month less take-home after tax.</> : '.'}</p>
      <button class="btn block" disabled={plusBusy.value} onClick={calc}>{plusBusy.value ? 'Calculating…' : res ? 'Recalculate' : 'Calculate'}</button>
      {res && (
        <table class="tbl" style="margin-top:10px">
          <tbody>
            <tr><td>Success</td><td>{pct(res.base.r.successPct, 1)} → {pct(res.plus.r.successPct, 1)}</td><td><b>{deltaPts(res.plus.r.successPct - res.base.r.successPct)}</b></td></tr>
            <tr><td>Balance at retirement</td><td>{moneyCompact(res.base.r.balanceAtRetirement[mode].p50)} → {moneyCompact(res.plus.r.balanceAtRetirement[mode].p50)}</td>
              <td><b>{deltaMoney(res.plus.r.balanceAtRetirement[mode].p50 - res.base.r.balanceAtRetirement[mode].p50)}</b></td></tr>
            <tr><td>Sustainable income</td><td>{moneyCompact(res.base.sustainable)} → {moneyCompact(res.plus.sustainable)}</td>
              <td><b>{res.base.sustainable != null && res.plus.sustainable != null ? signed(res.plus.sustainable - res.base.sustainable, (x) => `${money(x)}/mo`) : '—'}</b></td></tr>
          </tbody>
        </table>
      )}
    </div>
  );
}
