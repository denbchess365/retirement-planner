import { useState } from 'preact/hooks';
import type { IncomeStream, OtherIncomeStream, Owner, PensionStream, PersonId, SocialSecurityStream } from '../../model/schema';
import { fullRetirementAge, spousalMonthly, ssMonthly } from '../../engine/socialSecurity';
import { pensionAnnualAtStart, pensionAnnualInYear } from '../../engine/pension';
import { newId } from '../../storage/repo';
import { AssumptionChip, NumField, SelectField, Sheet, Slider, TextField, Toggle, confirmDialog, useStoredDraft } from '../components/ui';
import { IncomeChart } from '../components/charts';
import { age, money } from '../format';
import { PEOPLE } from '../logic';
import { mainResult } from '../runs';
import { displayMode, removeIncomeStream, saveHealthcare, saveIncomeStream, store } from '../state';
import { DemoBanner, ModeToggle } from './Dashboard';

export function Income() {
  const s = store.value!;
  const r = mainResult.value;
  const mode = displayMode.value;
  const names = { me: s.household.people.me.displayName, wife: s.household.people.wife.displayName };
  const pensions = s.incomeStreams.filter((x): x is PensionStream => x.kind === 'pension');
  const others = s.incomeStreams.filter((x): x is OtherIncomeStream => x.kind === 'other');
  const [editOther, setEditOther] = useState<OtherIncomeStream | null>(null);
  return (
    <div>
      <DemoBanner />
      <div class="card">
        <div class="card-head"><h2>Retirement income vs expenses</h2></div>
        <ModeToggle />
        {r ? (
          <>
            <p class="small muted" style="margin-top:8px">
              {r.method === 'deterministic' ? 'Fixed-return path' : 'Median path'} · {mode === 'real' ? "today's dollars" : 'future dollars'} · tap a year to inspect.
            </p>
            <IncomeChart years={r.calendarYears} ageMe={r.ageMe} ageWife={r.ageWife} inc={r.income[mode]} retirementIdx={r.retirementYearIdx}
              names={names} modeLabel={mode === 'real' ? "today's dollars" : 'nominal dollars'} />
          </>
        ) : <p class="muted">Running projection…</p>}
      </div>

      {PEOPLE.map((pid) => {
        const ss = s.incomeStreams.find((x): x is SocialSecurityStream => x.kind === 'socialSecurity' && x.owner === pid);
        return ss ? <SocialSecurityCard key={pid} ss={ss} pid={pid} /> : (
          <div class="card" key={pid}>
            <h2>Social Security — {names[pid]}</h2>
            <button class="btn" onClick={() => saveIncomeStream({ kind: 'socialSecurity', id: pid === 'me' ? 'ss-me' : 'ss-wife', owner: pid, monthlyAt62Today: 0, monthlyAtFraToday: 0, monthlyAt70Today: 0, claimAge: 67, spousalEnabled: true })}>Add Social Security</button>
          </div>
        );
      })}

      {pensions.map((p) => <PensionCard key={p.id} p={p} />)}
      <div class="card">
        <div class="card-head"><h2>Other income</h2><AssumptionChip id="otherIncome" /></div>
        {others.length === 0 && <p class="small muted">Part-time work, rental income, annuities…</p>}
        <ul class="list">
          {others.map((o) => (
            <li key={o.id}>
              <button class="list-item tap" onClick={() => setEditOther(o)} aria-label={`Edit ${o.name}`}>
                <div class="li-main">
                  <div class="li-title">{o.name}</div>
                  <div class="li-sub">{o.owner === 'joint' ? 'Joint' : names[o.owner]} · ages {o.startAge}–{o.endAge ?? 'life'} · {o.inflationAdjusted ? 'inflation-adjusted' : 'fixed $'}</div>
                </div>
                <div class="li-value">{money(o.monthlyToday)}/mo</div>
              </button>
            </li>
          ))}
        </ul>
        <div class="row wrap" style="margin-top:8px">
          <button class="btn small" onClick={() => setEditOther({ kind: 'other', id: newId('inc'), owner: 'me', name: '', monthlyToday: 0, startAge: 65, inflationAdjusted: true, taxablePct: 100 })}>+ Add income</button>
          <button class="btn small" onClick={() => saveIncomeStream({
            kind: 'pension', id: newId('pension'), owner: 'me', name: 'Pension', startAge: 65,
            method: { kind: 'estimate', monthlyAtStart: 0 }, colaPct: 0, survivorOptionReductionPct: 0, taxablePct: 100,
          })}>+ Add pension</button>
        </div>
      </div>
      {editOther && <OtherIncomeSheet initial={editOther} onClose={() => setEditOther(null)} />}
      <HealthcareCard />
    </div>
  );
}

// ------------------------------------------------------------------ Social Security

function SocialSecurityCard({ ss, pid }: { ss: SocialSecurityStream; pid: PersonId }) {
  const s = store.value!;
  const p = s.household.people[pid];
  const other = s.household.people[pid === 'me' ? 'wife' : 'me'];
  const otherSs = s.incomeStreams.find((x): x is SocialSecurityStream => x.kind === 'socialSecurity' && x.owner !== pid);
  const fra = fullRetirementAge(p.birthYear);
  const save = (patch: Partial<SocialSecurityStream>) => saveIncomeStream({ ...ss, ...patch });
  const [claim, setClaim, commitClaim] = useStoredDraft(ss.claimAge, (v) => save({ claimAge: v }));
  const pia = ss.monthlyAtFraToday;
  const benefit = ssMonthly(pia, claim, fra);
  const check = (atAge: number, statement: number) => {
    if (!pia || !statement) return null;
    const model = ssMonthly(pia, atAge, fra);
    const off = Math.abs(model - statement) / statement;
    return off > 0.02 ? `Statement ${money(statement)} vs ${money(model)} from your FRA amount (${(off * 100).toFixed(0)}% off) — check the numbers.` : null;
  };
  const warn62 = check(62, ss.monthlyAt62Today), warn70 = check(70, ss.monthlyAt70Today);
  const spousal = ss.spousalEnabled && otherSs && otherSs.monthlyAtFraToday > 0
    ? spousalMonthly(pia, otherSs.monthlyAtFraToday, Math.max(claim, otherSs.claimAge + (other.birthYear - p.birthYear) + (other.birthMonth - p.birthMonth) / 12), fra)
    : 0;
  return (
    <div class="card">
      <div class="card-head"><h2>Social Security — {p.displayName}</h2><AssumptionChip id="ssFactors" /></div>
      <p class="small muted">Monthly amounts in today's dollars from the SSA statement (ssa.gov/myaccount). Full retirement age: {age(fra)}.</p>
      <div class="grid3">
        <NumField label="At 62" prefix="$" value={ss.monthlyAt62Today} min={0} onCommit={(n) => save({ monthlyAt62Today: n })} />
        <NumField label={`At FRA`} prefix="$" value={ss.monthlyAtFraToday} min={0} onCommit={(n) => save({ monthlyAtFraToday: n })} />
        <NumField label="At 70" prefix="$" value={ss.monthlyAt70Today} min={0} onCommit={(n) => save({ monthlyAt70Today: n })} />
      </div>
      {(warn62 || warn70) && <p class="small warn-text">{warn62} {warn70}</p>}
      <Slider label="Claim at age" chip="ssFactors" min={62} max={70} step={1 / 12} value={claim} format={age}
        onInput={setClaim} onCommit={(v) => commitClaim(Math.round(v * 12) / 12)} />
      <div class="kpi" style="margin-top:4px">
        <div class="k-label">Monthly benefit at {age(claim)} (today's $)</div>
        <div class="k-value">{pia > 0 ? money(benefit) : '—'}</div>
        {pia > 0 && <div class="k-sub">{((benefit / pia) * 100).toFixed(1)}% of the FRA amount{spousal > 0.5 ? ` + about ${money(spousal)} spousal` : ''}</div>}
        {pia <= 0 && <div class="k-sub">Enter the FRA amount from the statement.</div>}
      </div>
      <Toggle label="Spousal benefit" chip="ssSpousal" checked={ss.spousalEnabled} onChange={(b) => save({ spousalEnabled: b })} />
    </div>
  );
}

// ------------------------------------------------------------------ pension

function PensionCard({ p }: { p: PensionStream }) {
  const s = store.value!;
  const save = (patch: Partial<PensionStream>) => saveIncomeStream({ ...p, ...patch } as PensionStream);
  const annual = pensionAnnualAtStart(p);
  const linked = s.accounts.find((a) => !a.archived && a.linkedPensionId === p.id);
  const forfeited = linked?.stateChoice === 'refundOfContributions';
  const isMpsers = /MPSERS|\bMIP\b/i.test(`${p.name} ${p.planNote ?? ''}`);
  return (
    <div class="card">
      <div class="card-head"><h2>{p.name || 'Pension'}</h2><AssumptionChip id="pension" /></div>
      {linked && (
        <p class={forfeited ? 'small' : 'small muted'} role={forfeited ? 'status' : undefined} style={forfeited ? 'margin:0 0 8px;color:var(--warning-text)' : 'margin:0 0 8px'}>
          {forfeited
            ? <><b>Not paid (refund chosen).</b> “{linked.name}” is set to a refund of contributions, which gives up this pension. Change the plan choice on that account to model the pension instead.</>
            : linked.stateChoice === 'pension'
              ? <>Linked to “{linked.name}”; paid only if the pension option is chosen there (it is). Those contributions are not counted as savings.</>
              : <>Linked to “{linked.name}”; paid only if the pension option is chosen. That account is set to defined contribution, so its balance is projected and this pension is paid as entered — check you are not counting the same money twice.</>}
        </p>
      )}
      {p.planNote && <p class="small muted" style="margin:0 0 8px">{p.planNote} <AssumptionChip id="mpsersMip" /></p>}
      <div class="stack">
        <div class="grid2">
          <TextField label="Name" value={p.name} onCommit={(v) => save({ name: v })} />
          <SelectField label="Owner" value={p.owner} options={PEOPLE.map((pid) => ({ value: pid, label: s.household.people[pid].displayName }))} onChange={(v) => save({ owner: v })} />
        </div>
        <SelectField label="Amount from" value={p.method.kind} options={[{ value: 'estimate', label: "Plan's estimate" }, { value: 'formula', label: 'Formula (FAC × years × multiplier)' }]}
          onChange={(k) => save({ method: k === 'estimate' ? { kind: 'estimate', monthlyAtStart: p.method.kind === 'estimate' ? p.method.monthlyAtStart : Math.round(annual / 12) } : { kind: 'formula', finalAvgComp: 0, years: 0, multiplierPct: 2 } })} />
        {p.method.kind === 'estimate' ? (
          <NumField label="Monthly at start age (nominal $)" prefix="$" value={p.method.monthlyAtStart} min={0}
            onCommit={(n) => save({ method: { kind: 'estimate', monthlyAtStart: n } })} />
        ) : (() => {
          const m = p.method;
          return (
            <div class="stack">
              <NumField label={isMpsers ? 'Final average compensation (average of best 3 years)' : 'Final average compensation (average of the highest years your plan uses)'}
                prefix="$" value={m.finalAvgComp} min={0} onCommit={(n) => save({ method: { ...m, finalAvgComp: n } })} />
              <div class="grid2">
                <NumField label="Years of service" value={m.years} min={0} max={60} onCommit={(n) => save({ method: { ...m, years: n } })} />
                <NumField label="Multiplier" suffix="%" value={m.multiplierPct} min={0} max={10} step="any" onCommit={(n) => save({ method: { ...m, multiplierPct: n } })} />
              </div>
            </div>
          );
        })()}
        <div class="grid2">
          <NumField label="Start age" value={p.startAge} min={40} max={90} onCommit={(n) => save({ startAge: n })} />
          <NumField label="COLA" suffix="%" value={p.colaPct} min={0} max={10} step="any" onCommit={(n) => save({ colaPct: n })} />
          <SelectField label="COLA type" chip="pensionCola" value={p.colaType ?? 'compound'}
            options={[{ value: 'compound', label: 'Compound' }, { value: 'simple', label: 'Simple — % of original' }]}
            onChange={(v) => save({ colaType: v })} />
          <NumField label="COLA starts after" suffix="yrs" value={p.colaStartsAfterYears ?? 0} min={0} max={10} step={1}
            hint="0 = first raise in the 2nd year of payments" onCommit={(n) => save({ colaStartsAfterYears: n })} />
          <NumField label="Survivor option reduction" suffix="%" value={p.survivorOptionReductionPct} min={0} max={100} onCommit={(n) => save({ survivorOptionReductionPct: n })} />
          <NumField label="Taxable share" suffix="%" value={p.taxablePct} min={0} max={100} onCommit={(n) => save({ taxablePct: n })} />
        </div>
        <p class="small">First-year pension after survivor reduction: <b>{money(annual)}/yr</b> ({money(annual / 12)}/mo, nominal at age {p.startAge}).
          {p.colaPct > 0 && <> Ten years in: <b>{money(pensionAnnualInYear(p, 10))}/yr</b> ({p.colaType === 'simple' ? 'simple' : 'compound'} {p.colaPct}%{(p.colaStartsAfterYears ?? 0) > 0 ? `, first raise after ${p.colaStartsAfterYears} yr` : ''}).</>}
          {forfeited && <b> Not paid in the projection (refund chosen).</b>}</p>
        <div><button class="btn small danger" onClick={async () => {
          if (await confirmDialog({ title: `Delete ${p.name || 'pension'}?`, message: 'The pension is removed from the plan.', confirmLabel: 'Delete', danger: true })) await removeIncomeStream(p.id);
        }}>Delete pension</button></div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ other income

function OtherIncomeSheet({ initial, onClose }: { initial: OtherIncomeStream; onClose: () => void }) {
  const s = store.value!;
  const [d, setD] = useState<OtherIncomeStream>(initial);
  const exists = s.incomeStreams.some((x) => x.id === initial.id);
  const set = (patch: Partial<OtherIncomeStream>) => setD({ ...d, ...patch });
  return (
    <Sheet title={exists ? `Edit ${initial.name}` : 'Add income'} onClose={onClose} label="income editor" footer={
      <>
        {exists && <button class="btn danger" onClick={async () => { await removeIncomeStream(d.id); onClose(); }}>Delete</button>}
        <button class="btn primary" disabled={!d.name.trim()} onClick={async () => { await saveIncomeStream({ ...d, name: d.name.trim() } as IncomeStream); onClose(); }}>Save</button>
      </>
    }>
      <div class="stack">
        <TextField label="Name" value={d.name} onCommit={(v) => set({ name: v })} placeholder="e.g. Consulting" />
        <SelectField label="Owner (ages refer to this person)" value={d.owner} options={[
          { value: 'me' as Owner, label: s.household.people.me.displayName }, { value: 'wife' as Owner, label: s.household.people.wife.displayName }, { value: 'joint' as Owner, label: 'Joint' },
        ]} onChange={(v) => set({ owner: v })} />
        <NumField label="Monthly amount (today's $)" prefix="$" value={d.monthlyToday} min={0} onCommit={(n) => set({ monthlyToday: n })} />
        <div class="grid2">
          <NumField label="Start age" value={d.startAge} min={0} max={110} onCommit={(n) => set({ startAge: n })} />
          <NumField label="End age" value={d.endAge} allowEmpty min={0} max={120} placeholder="for life" onEmpty={() => { const n = { ...d }; delete n.endAge; setD(n); }} onCommit={(n) => set({ endAge: n })} />
        </div>
        <Toggle label="Rises with inflation" checked={d.inflationAdjusted} onChange={(b) => set({ inflationAdjusted: b })} />
        <NumField label="Taxable share" suffix="%" value={d.taxablePct} min={0} max={100} onCommit={(n) => set({ taxablePct: n })} />
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ healthcare

export function HealthcareCard() {
  const s = store.value!;
  const h = s.healthcare;
  const save = (fn: (x: typeof h) => void) => { const n = structuredClone(h); fn(n); return saveHealthcare(n); };
  return (
    <div class="card" id="healthcare">
      <div class="card-head"><h2>Healthcare costs</h2><AssumptionChip id="medicareAge" /></div>
      <p class="small muted">Per person, monthly unless noted, in today's dollars.</p>
      <h3 style="margin:10px 0 6px; display:flex; align-items:center">Before Medicare <AssumptionChip id="pre65" /></h3>
      <div class="grid2">
        <NumField label="Premium /mo" prefix="$" value={h.pre65.monthlyPremiumToday} min={0} onCommit={(n) => save((x) => { x.pre65.monthlyPremiumToday = n; })} />
        <NumField label="Out-of-pocket /yr" prefix="$" value={h.pre65.annualOopToday} min={0} onCommit={(n) => save((x) => { x.pre65.annualOopToday = n; })} />
      </div>
      <h3 style="margin:14px 0 6px; display:flex; align-items:center">Medicare <AssumptionChip id="partD" /></h3>
      <div class="grid2">
        <NumField label="Part B /mo" chip="partB" prefix="$" value={h.post65.partBMonthlyToday} min={0} step="any" onCommit={(n) => save((x) => { x.post65.partBMonthlyToday = n; })} />
        <NumField label="Part D /mo" prefix="$" value={h.post65.partDMonthlyToday} min={0} onCommit={(n) => save((x) => { x.post65.partDMonthlyToday = n; })} />
        <SelectField label="Supplement" value={h.post65.supplement} options={[{ value: 'medigap', label: 'Medigap' }, { value: 'advantage', label: 'Medicare Advantage' }]}
          onChange={(v) => save((x) => { x.post65.supplement = v; })} />
        <NumField label={h.post65.supplement === 'medigap' ? 'Medigap /mo' : 'Advantage /mo'} prefix="$" value={h.post65.supplementMonthlyToday} min={0} onCommit={(n) => save((x) => { x.post65.supplementMonthlyToday = n; })} />
        <NumField label="Out-of-pocket /yr" prefix="$" value={h.post65.annualOopToday} min={0} onCommit={(n) => save((x) => { x.post65.annualOopToday = n; })} />
        <NumField label="Healthcare inflation" chip="healthcareInflation" suffix="%" value={h.healthcareInflationPct} min={0} max={20} step="any" onCommit={(n) => save((x) => { x.healthcareInflationPct = n; })} />
      </div>
      <p class="small muted" style="margin-top:8px">Medicare ages are set per person in Settings → Household.</p>
    </div>
  );
}
