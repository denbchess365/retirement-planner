import { useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Assumptions, BaseAssetClass, IrsLimitsRow, PersonId, PresetName, TaxTreatment } from '../../model/schema';
import { BASE_ASSET_CLASSES } from '../../model/schema';
import { MARKET_DATA_VERSION } from '../../engine/marketData';
import returnsFile from '../../../data/market/returns.json';
import { BackupError, parseBackup, summarizeImport } from '../../storage/backup';
import { AssumptionChip, CellInput, Icon, NumField, Seg, SelectField, TextField, Toggle, confirmDialog } from '../components/ui';
import { date } from '../format';
import { CLASS_LABELS, PEOPLE, TAX_LABELS } from '../logic';
import { navigate } from '../router';
import {
  changePasscode, clearDemo, doImport, exportNow, loadDemo, patchAssumptions, resetEverything, saveHousehold, showToast, store,
} from '../state';
import { setThemePref, themePref, type ThemePref } from '../theme';
import { METHOD_OPTIONS } from './Dashboard';

const DISCLAIMER = 'Educational planning estimates, not financial, tax or legal advice. Results depend on assumptions you can view and change. Verify IRS, SSA and Medicare figures with official sources.';
export { DISCLAIMER };

function Section(props: { id: string; title: string; open?: boolean; children: ComponentChildren; chip?: string }) {
  return (
    <details class="section" id={`set-${props.id}`} open={props.open}>
      <summary>{props.title}{props.chip && <AssumptionChip id={props.chip} />}</summary>
      <div class="sec-body stack">{props.children}</div>
    </details>
  );
}

export function Settings({ section }: { section?: string }) {
  const s = store.value!;
  const A = s.assumptions;
  const pa = (fn: (a: Assumptions) => void) => patchAssumptions((a) => { fn(a); return a; });
  return (
    <div>
      <Section id="appearance" title="Appearance" open={section === 'appearance'}>
        <Seg label="Theme" value={themePref.value} onChange={(v: ThemePref) => setThemePref(v)}
          options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
        <Seg label="Dollar display" value={A.displayMode} onChange={(v) => pa((a) => { a.displayMode = v; })}
          options={[{ value: 'real', label: "Today's $ (real)" }, { value: 'nominal', label: 'Future $ (nominal)' }]} />
      </Section>

      <Section id="household" title="Household" open={section === 'household'}>
        {PEOPLE.map((pid) => <PersonForm key={pid} pid={pid} />)}
      </Section>

      <Section id="plan" title="Spending & withdrawals" open={section === 'plan'} chip="withdrawal.strategy">
        <NumField label="Spending goal (today's $ per month)" chip="spendingGoal" prefix="$" value={A.spendingGoalMonthlyToday} min={0}
          onCommit={(n) => pa((a) => { a.spendingGoalMonthlyToday = n; })} />
        <SelectField label="Withdrawal strategy" chip="withdrawal.strategy" value={A.withdrawal.strategy}
          options={[{ value: 'fixedReal', label: 'Fixed real (goal + inflation)' }, { value: 'pctPortfolio', label: '% of portfolio' }, { value: 'guardrails', label: 'Guardrails' }]}
          onChange={(v) => pa((a) => { a.withdrawal.strategy = v; })} />
        {A.withdrawal.strategy === 'pctPortfolio' && (
          <NumField label="% of portfolio per year" suffix="%" value={A.withdrawal.pctOfPortfolio} min={0} max={20} step="any" onCommit={(n) => pa((a) => { a.withdrawal.pctOfPortfolio = n; })} />
        )}
        {A.withdrawal.strategy === 'guardrails' && <GuardrailsForm />}
        {A.withdrawal.strategy !== 'fixedReal' && (
          <NumField label="Failure floor (% of goal)" chip="failureFloor" suffix="%" value={A.withdrawal.failureFloorPctOfGoal} min={0} max={100} onCommit={(n) => pa((a) => { a.withdrawal.failureFloorPctOfGoal = n; })} />
        )}
        <OrderEditor />
        <div class="grid2">
          <NumField label="Horizon age" chip="horizon" value={A.horizonAge} min={70} max={110} onCommit={(n) => pa((a) => { a.horizonAge = Math.round(n); })} />
          <NumField label="Success target" chip="targetSuccess" suffix="%" value={A.targetSuccessPct} min={50} max={99} onCommit={(n) => pa((a) => { a.targetSuccessPct = n; })} />
        </div>
      </Section>

      <Section id="returns" title="Returns & inflation" open={section === 'returns'} chip="method">
        <SelectField label="Projection method" chip="method" value={A.method} options={METHOD_OPTIONS.map((o) => ({ ...o, label: o.value === 'deterministic' ? 'Fixed returns' : o.label }))}
          onChange={(v) => pa((a) => { a.method = v; })} />
        <SelectField label="Return preset (fixed-returns method)" chip="returns.presets" value={A.preset}
          options={(['conservative', 'moderate', 'optimistic', 'custom'] as PresetName[]).map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))}
          onChange={(v) => pa((a) => { a.preset = v; })} />
        <ReturnTable />
        <NumField label="Inflation (fixed-returns method)" chip="inflation" suffix="%" value={A.inflationPct} min={-5} max={20} step="any" onCommit={(n) => pa((a) => { a.inflationPct = n; })} />
        <GlidePathForm />
        <p class="small"><AssumptionChip id="proxies" /> How each asset class maps to historical data.</p>
      </Section>

      <Section id="taxes" title="Taxes" open={section === 'taxes'} chip="taxes.effective">
        <div class="grid2">
          <NumField label="Federal effective" chip="taxes.effective" suffix="%" value={A.taxes.federalEffectivePct} min={0} max={60} step="any" onCommit={(n) => pa((a) => { a.taxes.federalEffectivePct = n; })} />
          <NumField label="State effective" suffix="%" value={A.taxes.stateEffectivePct} min={0} max={20} step="any" onCommit={(n) => pa((a) => { a.taxes.stateEffectivePct = n; })} />
          <NumField label="Capital gains" chip="taxes.ltcg" suffix="%" value={A.taxes.ltcgPct} min={0} max={40} step="any" onCommit={(n) => pa((a) => { a.taxes.ltcgPct = n; })} />
          <NumField label="Taxable gain fraction" chip="taxes.gainFraction" value={A.taxes.taxableGainFraction} min={0} max={1} step="any" onCommit={(n) => pa((a) => { a.taxes.taxableGainFraction = n; })} />
          <NumField label="SS taxable share" chip="taxes.ssTaxable" suffix="%" value={A.taxes.ssTaxablePct} min={0} max={85} onCommit={(n) => pa((a) => { a.taxes.ssTaxablePct = n; })} />
        </div>
        <Toggle label="10% early-withdrawal penalty before 59½" chip="taxes.penalty" checked={A.taxes.earlyWithdrawalPenalty} onChange={(b) => pa((a) => { a.taxes.earlyWithdrawalPenalty = b; })} />
      </Section>

      <Section id="simulation" title="Simulation" open={section === 'simulation'} chip="method.monteCarlo">
        <div class="grid2">
          <NumField label="Simulations" chip="simCount" value={A.simCount} min={100} max={20000} onCommit={(n) => pa((a) => { a.simCount = Math.round(n); })} />
          <NumField label="Preview simulations" value={A.previewSimCount} min={50} max={5000} onCommit={(n) => pa((a) => { a.previewSimCount = Math.round(n); })} />
          <NumField label="Random seed" chip="seed" value={A.seed} min={0} max={2147483647} onCommit={(n) => pa((a) => { a.seed = Math.round(n); })} />
          <NumField label="Block length (years)" chip="bootstrap.blockYears" value={A.bootstrapBlockYears} min={1} max={10} onCommit={(n) => pa((a) => { a.bootstrapBlockYears = Math.round(n); })} />
        </div>
        <SelectField label="Bootstrap era" chip="bootstrap.era" value={A.bootstrapEra} options={[{ value: 'all', label: 'All years (1928→)' }, { value: 'fullDataOnly', label: 'Full data only (no proxies)' }]}
          onChange={(v) => pa((a) => { a.bootstrapEra = v; })} />
      </Section>

      <Section id="irs" title="IRS limits" open={section === 'irs'} chip="irsLimits"><IrsTable /></Section>
      <Section id="rmd" title="RMD start ages" open={section === 'rmd'} chip="rmdAges"><RmdTable /></Section>

      <Section id="healthcare" title="Healthcare" open={section === 'healthcare'} chip="healthcareInflation">
        <p class="small">Healthcare premiums, Medicare costs and healthcare inflation are edited on the Income tab.</p>
        <button class="btn" onClick={() => navigate('income')}>Open healthcare settings</button>
      </Section>

      <Section id="privacy" title="Passcode (privacy screen)" open={section === 'privacy'} chip="passcode"><PasscodeForm /></Section>
      <Section id="backup" title="Backup & data" open={section === 'backup'} chip="backup"><BackupForm /></Section>

      <Section id="about" title="About" open={section === 'about'} chip="conventions.survivor">
        <p class="small">{DISCLAIMER}</p>
        <p class="small">App version <b>{__APP_VERSION__}</b> · market data <b>{MARKET_DATA_VERSION}</b> ({returnsFile.firstYear}–{returnsFile.lastYear})</p>
        <h3 class="small">Market data sources</h3>
        <ul class="small" style="padding-left:18px; margin:0">
          {returnsFile.sources.map((src) => (
            <li key={src.url}><a href={src.url} target="_blank" rel="noopener noreferrer">{src.name}</a> — retrieved {src.retrievedOn}. {src.licenseNote}</li>
          ))}
        </ul>
        <h3 class="small">Modelling conventions</h3>
        <p class="small row wrap" style="gap:4px">
          Timing <AssumptionChip id="conventions.timing" /> · Account access <AssumptionChip id="conventions.accessibility" /> ·
          Contributions <AssumptionChip id="conventions.contributions" /> · Plan start <AssumptionChip id="planStart" /> · Not modelled <AssumptionChip id="conventions.survivor" />
        </p>
        <p class="small muted">All data stays on this device. The app makes no network requests.</p>
      </Section>
    </div>
  );
}

// ------------------------------------------------------------------ household

function PersonForm({ pid }: { pid: PersonId }) {
  const s = store.value!;
  const p = s.household.people[pid];
  const save = (patch: Partial<typeof p>) => saveHousehold({ ...s.household, people: { ...s.household.people, [pid]: { ...p, ...patch } } });
  return (
    <div class="subcard">
      <h3>{pid === 'me' ? 'Me' : 'Spouse'}: {p.displayName}</h3>
      <div class="stack">
        <TextField label="Display name" value={p.displayName} onCommit={(v) => v.trim() && save({ displayName: v.trim() })} />
        <div class="grid2">
          <NumField label="Birth year" value={p.birthYear} min={1900} max={2020} onCommit={(n) => save({ birthYear: Math.round(n) })} />
          <SelectField label="Birth month" value={p.birthMonth} options={Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: new Date(2000, i, 1).toLocaleString('en-US', { month: 'long' }) }))}
            onChange={(v) => save({ birthMonth: v })} />
          <NumField label="Retirement age" chip="retirementAge" value={p.retirementAge} min={40} max={85} step="any" onCommit={(n) => save({ retirementAge: n })} />
          <NumField label="Medicare age" chip="medicareAge" value={p.medicareAge} min={60} max={70} onCommit={(n) => save({ medicareAge: n })} />
          <NumField label="Salary (annual)" prefix="$" value={p.salary} min={0} onCommit={(n) => save({ salary: n })} />
          <NumField label="Salary growth" chip="salaryGrowth" suffix="%" value={p.salaryGrowthPct} min={-10} max={20} step="any" onCommit={(n) => save({ salaryGrowthPct: n })} />
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ withdrawals

function GuardrailsForm() {
  const g = store.value!.assumptions.withdrawal.guardrails;
  const pg = (fn: (x: typeof g) => void) => patchAssumptions((a) => { fn(a.withdrawal.guardrails); return a; });
  return (
    <div class="subcard">
      <div class="card-head"><h3>Guardrails</h3><AssumptionChip id="guardrails" /></div>
      <div class="grid2">
        <NumField label="Upper guardrail" suffix="%" value={g.upperPct} min={0} max={100} onCommit={(n) => pg((x) => { x.upperPct = n; })} />
        <NumField label="Lower guardrail" suffix="%" value={g.lowerPct} min={0} max={100} onCommit={(n) => pg((x) => { x.lowerPct = n; })} />
        <NumField label="Adjustment" suffix="%" value={g.adjustPct} min={0} max={50} onCommit={(n) => pg((x) => { x.adjustPct = n; })} />
        <NumField label="Floor (% of goal)" suffix="%" value={g.floorPctOfGoal} min={0} max={100} onCommit={(n) => pg((x) => { x.floorPctOfGoal = n; })} />
        <NumField label="Ceiling (% of goal)" suffix="%" value={g.ceilingPctOfGoal} allowEmpty min={100} max={1000} placeholder="none"
          onEmpty={() => pg((x) => { delete x.ceilingPctOfGoal; })} onCommit={(n) => pg((x) => { x.ceilingPctOfGoal = n; })} />
        <NumField label="No cuts in last N years" value={g.disableLastYears} min={0} max={50} onCommit={(n) => pg((x) => { x.disableLastYears = Math.round(n); })} />
      </div>
      <Toggle label="Skip inflation raise after a losing year" checked={g.skipInflationAfterLossYear} onChange={(b) => pg((x) => { x.skipInflationAfterLossYear = b; })} />
    </div>
  );
}

function OrderEditor() {
  const order = store.value!.assumptions.withdrawal.order;
  const all: TaxTreatment[] = [...order, ...(['taxable', 'pretax', 'roth'] as TaxTreatment[]).filter((t) => !order.includes(t))];
  const move = (i: number, d: -1 | 1) => patchAssumptions((a) => {
    const o = [...all];
    const j = i + d;
    if (j < 0 || j >= o.length) return a;
    [o[i], o[j]] = [o[j], o[i]];
    a.withdrawal.order = o;
    return a;
  });
  return (
    <div class="subcard">
      <div class="card-head"><h3>Withdrawal order</h3><AssumptionChip id="withdrawal.order" /></div>
      <ol class="list" aria-label="Withdrawal order">
        {all.map((t, i) => (
          <li class="list-item" key={t} style="min-height:48px; padding:2px">
            <span class="li-main"><b>{i + 1}.</b> {TAX_LABELS[t]}</span>
            <button class="icon-btn" aria-label={`Move ${TAX_LABELS[t]} up`} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" /></button>
            <button class="icon-btn" aria-label={`Move ${TAX_LABELS[t]} down`} disabled={i === all.length - 1} onClick={() => move(i, 1)}><Icon name="down" /></button>
          </li>
        ))}
      </ol>
      <p class="small muted">HSA pays healthcare first, then follows this order.</p>
    </div>
  );
}

// ------------------------------------------------------------------ returns

function ReturnTable() {
  const A = store.value!.assumptions;
  const p = A.preset;
  const set = (c: BaseAssetClass, v: number) => patchAssumptions((a) => { a.presets[p][c] = v; return a; });
  return (
    <div>
      <div class="f-label">Nominal return per year — {p} preset <AssumptionChip id="returns.presets" /></div>
      <table class="tbl tbl-inputs">
        <tbody>
          {BASE_ASSET_CLASSES.map((c) => (
            <tr key={c}>
              <td>{CLASS_LABELS[c]}</td>
              <td style="width:110px">
                <CellInput label={`${p} ${CLASS_LABELS[c]} return %`} value={A.presets[p][c]}
                  onCommit={(v) => { const n = Number(v); if (v.trim() !== '' && Number.isFinite(n)) set(c, n); }} />
              </td>
              <td style="width:20px" class="muted">%</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="small muted">Edits change the selected preset. Used by the Fixed-returns method only; Monte Carlo and Historical use the actual return series.</p>
    </div>
  );
}

function GlidePathForm() {
  const g = store.value!.assumptions.glidePath;
  const pg = (fn: (x: typeof g) => void) => patchAssumptions((a) => { fn(a.glidePath); return a; });
  return (
    <div class="subcard">
      <div class="card-head"><h3>Target-date glide path</h3><AssumptionChip id="glidePath" /></div>
      {g.points.map((pt, i) => (
        <div class="row" key={i} style="align-items:end; margin-top:6px">
          <NumField label="Years to target" value={pt.yearsToTarget} min={-30} max={60} onCommit={(n) => pg((x) => { x.points[i].yearsToTarget = n; })} />
          <NumField label="Stocks" suffix="%" value={pt.equityPct} min={0} max={100} onCommit={(n) => pg((x) => { x.points[i].equityPct = n; })} />
          <button class="icon-btn" aria-label={`Remove glide point ${i + 1}`} disabled={g.points.length <= 1} onClick={() => pg((x) => { x.points.splice(i, 1); })}><Icon name="trash" /></button>
        </div>
      ))}
      <button class="btn small" style="margin-top:8px" onClick={() => pg((x) => { x.points.push({ yearsToTarget: 10, equityPct: 65 }); x.points.sort((a, b) => b.yearsToTarget - a.yearsToTarget); })}>+ Add point</button>
      <div class="grid3" style="margin-top:10px">
        <NumField label="Intl % of stocks" suffix="%" value={g.intlShareOfEquityPct} min={0} max={100} onCommit={(n) => pg((x) => { x.intlShareOfEquityPct = n; })} />
        <NumField label="TIPS % of bonds" suffix="%" value={g.tipsShareOfBondsPct} min={0} max={100} onCommit={(n) => pg((x) => { x.tipsShareOfBondsPct = n; })} />
        <NumField label="Cash at end" suffix="%" value={g.cashShareAtEndPct} min={0} max={100} onCommit={(n) => pg((x) => { x.cashShareAtEndPct = n; })} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ IRS & RMD tables

const IRS_COLS: { key: keyof Omit<IrsLimitsRow, 'year' | 'verified'>; label: string }[] = [
  { key: 'deferral402g', label: '402(g)' }, { key: 'catchUp50', label: 'Catch-up 50+' }, { key: 'superCatchUp60to63', label: '60–63' },
  { key: 'annualAdditions415c', label: '415(c)' }, { key: 'compLimit401a17', label: '401(a)(17)' }, { key: 'iraLimit', label: 'IRA' },
  { key: 'iraCatchUp50', label: 'IRA 50+' }, { key: 'hsaSelf', label: 'HSA self' }, { key: 'hsaFamily', label: 'HSA family' },
  { key: 'hsaCatchUp55', label: 'HSA 55+' }, { key: 'rothCatchUpWageThreshold', label: 'Roth catch-up wage' },
];

function IrsTable() {
  const rows = [...store.value!.assumptions.irsLimits].sort((a, b) => a.year - b.year);
  const upd = (year: number, fn: (r: IrsLimitsRow) => void) => patchAssumptions((a) => { const r = a.irsLimits.find((x) => x.year === year); if (r) fn(r); return a; });
  return (
    <>
      <p class="small warn-text">Seed values — verify each year at <a href="https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-401k-and-profit-sharing-plan-contribution-limits" target="_blank" rel="noopener noreferrer">irs.gov</a> and tick "verified". Years after the table grow with inflation.</p>
      <div class="scroll-x">
        <table class="tbl tbl-inputs">
          <thead><tr><th>Year</th><th>Verified</th>{IRS_COLS.map((c) => <th key={c.key}>{c.label}</th>)}<th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.year}>
                <td><b>{r.year}</b></td>
                <td><input type="checkbox" style="width:22px;height:22px;min-width:0" aria-label={`${r.year} verified`} checked={r.verified} onChange={(e) => upd(r.year, (x) => { x.verified = (e.target as HTMLInputElement).checked; })} /></td>
                {IRS_COLS.map((c) => (
                  <td key={c.key}>
                    <CellInput label={`${r.year} ${c.label}`} inputMode="numeric" value={r[c.key]}
                      onCommit={(v) => { const n = Number(v.replace(/[,$]/g, '')); if (v.trim() !== '' && Number.isFinite(n) && n >= 0) upd(r.year, (x) => { x[c.key] = n; }); }} />
                  </td>
                ))}
                <td><button class="icon-btn" aria-label={`Delete ${r.year}`} disabled={rows.length <= 1} onClick={async () => {
                  if (await confirmDialog({ title: `Delete ${r.year} limits?`, message: 'The row is removed from the table.', confirmLabel: 'Delete', danger: true })) {
                    patchAssumptions((a) => { a.irsLimits = a.irsLimits.filter((x) => x.year !== r.year); return a; });
                  }
                }}><Icon name="trash" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button class="btn small" onClick={() => patchAssumptions((a) => {
        const last = [...a.irsLimits].sort((x, y) => x.year - y.year).pop()!;
        a.irsLimits.push({ ...last, year: last.year + 1, verified: false });
        return a;
      })}>+ Add {rows[rows.length - 1].year + 1} (copy of {rows[rows.length - 1].year})</button>
    </>
  );
}

function RmdTable() {
  const rows = store.value!.assumptions.rmd.startAgeByBirthYear;
  const upd = (i: number, k: 'from' | 'to' | 'age', n: number) => patchAssumptions((a) => { a.rmd.startAgeByBirthYear[i][k] = Math.round(n); return a; });
  return (
    <>
      <p class="small">Required minimum distributions start at these ages by birth year (SECURE 2.0). The Uniform Lifetime Table divisors are built in. <a href="https://www.irs.gov/publications/p590b" target="_blank" rel="noopener noreferrer">Verify at irs.gov</a>.</p>
      <table class="tbl tbl-inputs">
        <thead><tr><th>Born from</th><th>to</th><th>RMD age</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {(['from', 'to', 'age'] as const).map((k) => (
                <td key={k}><CellInput label={`RMD row ${i + 1} ${k}`} inputMode="numeric" value={r[k]} onCommit={(v) => { const n = Number(v); if (v.trim() !== '' && Number.isFinite(n)) upd(i, k, n); }} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

// ------------------------------------------------------------------ passcode

function PasscodeForm() {
  const has = !!store.value!.meta.passcode;
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [msg, setMsg] = useState('');
  const submit = async (e: Event) => {
    e.preventDefault();
    if (a.length < 4) { setMsg('Use at least 4 characters.'); return; }
    if (a !== b) { setMsg('The two entries do not match.'); return; }
    await changePasscode(a);
    setA(''); setB(''); setMsg('');
    showToast(has ? 'Passcode changed' : 'Passcode set');
  };
  return (
    <>
      <p class="small"><b>Privacy screen, not encryption.</b> It hides your numbers on launch and after 5 minutes in the background. Your data is still stored unencrypted on this device.</p>
      <form onSubmit={submit} class="stack">
        <div class="grid2">
          <div class="field"><label class="f-label" for="pc-a">{has ? 'New passcode' : 'Passcode'}</label>
            <input id="pc-a" class="input" type="password" inputMode="numeric" autoComplete="new-password" value={a} onInput={(e) => setA((e.target as HTMLInputElement).value)} /></div>
          <div class="field"><label class="f-label" for="pc-b">Repeat</label>
            <input id="pc-b" class="input" type="password" inputMode="numeric" autoComplete="new-password" value={b} onInput={(e) => setB((e.target as HTMLInputElement).value)} /></div>
        </div>
        {msg && <p class="small bad-text" role="alert">{msg}</p>}
        <div class="row wrap">
          <button class="btn primary" type="submit">{has ? 'Change passcode' : 'Set passcode'}</button>
          {has && <button class="btn danger" type="button" onClick={async () => {
            if (await confirmDialog({ title: 'Remove passcode?', message: 'The app will open without asking for a passcode.', confirmLabel: 'Remove', danger: true })) {
              await changePasscode(null);
              showToast('Passcode removed');
            }
          }}>Remove passcode</button>}
        </div>
      </form>
    </>
  );
}

// ------------------------------------------------------------------ backup & data

function BackupForm() {
  const s = store.value!;
  const fileRef = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  const onFile = async (e: Event) => {
    setErr('');
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    try {
      const parsed = parseBackup(await f.text());
      const sum = summarizeImport(parsed, s);
      const ok = await confirmDialog({
        title: 'Replace all data?',
        confirmLabel: 'Replace everything',
        danger: true,
        message: (
          <>
            <p>The backup from <b>{sum.exportedAt ? date(sum.exportedAt.slice(0, 10)) : 'an unknown date'}</b>{sum.appVersion ? ` (app ${sum.appVersion})` : ''}{sum.incomingIsDemo ? ' contains DEMO data' : ''}.</p>
            <table class="tbl">
              <thead><tr><th /><th>On this device</th><th>In backup</th></tr></thead>
              <tbody>
                {(['accounts', 'incomeStreams', 'scenarios', 'snapshots'] as const).map((k) => (
                  <tr key={k}><td>{k === 'incomeStreams' ? 'Income streams' : k[0].toUpperCase() + k.slice(1)}</td><td>{sum.current?.[k] ?? 0}</td><td>{sum.incoming[k]}</td></tr>
                ))}
              </tbody>
            </table>
            <p class="small">Everything on this device is replaced. Your passcode (if any) is kept.</p>
          </>
        ),
      });
      if (!ok) return;
      if (await doImport(parsed)) showToast('Backup imported');
    } catch (ex) {
      setErr(ex instanceof BackupError ? ex.message : `Could not read the file: ${(ex as Error).message}`);
    }
  };
  return (
    <>
      <p class="small">Last export: <b>{s.meta.lastExportAt ? date(s.meta.lastExportAt) : 'never'}</b>. The backup file contains all your numbers — store it privately.</p>
      <div class="row wrap">
        <button class="btn primary" onClick={() => exportNow()}>Export backup</button>
        <button class="btn" onClick={() => fileRef.current?.click()}>Import backup…</button>
        <input ref={fileRef} type="file" accept=".json,application/json" class="sr-only" aria-label="Choose backup file" onChange={onFile} />
      </div>
      {err && <p class="small bad-text" role="alert">{err}</p>}
      <h3 class="small" style="margin-top:12px">Demo data</h3>
      <div class="row wrap">
        {s.household.demo
          ? <button class="btn" onClick={async () => { if (await confirmDialog({ title: 'Clear demo data?', message: 'Starts again with empty templates.', confirmLabel: 'Clear demo', danger: true })) await clearDemo(); }}>Clear demo</button>
          : <button class="btn" onClick={async () => { if (await confirmDialog({ title: 'Load demo data?', message: 'This REPLACES all your data with a fake demo household. Export a backup first if you have real data.', confirmLabel: 'Load demo', danger: true })) await loadDemo(); }}>Load demo data</button>}
      </div>
      <h3 class="small" style="margin-top:12px">Danger zone</h3>
      <button class="btn danger" onClick={async () => {
        if (!(await confirmDialog({ title: 'Erase all data?', message: 'Every account, balance, scenario, setting and the passcode will be deleted from this device.', confirmLabel: 'Continue', danger: true }))) return;
        if (!(await confirmDialog({ title: 'Are you absolutely sure?', message: <p><b>This cannot be undone.</b> Export a backup first if you might need this data.</p>, confirmLabel: 'Erase everything', danger: true }))) return;
        await resetEverything();
        showToast('All data erased');
      }}>Reset all data…</button>
    </>
  );
}
