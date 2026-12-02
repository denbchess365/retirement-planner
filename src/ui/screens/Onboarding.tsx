import { useState } from 'preact/hooks';
import type { Household, PersonId } from '../../model/schema';
import { Sheet } from '../components/ui';
import { ImportBackupButton } from '../components/ImportBackup';
import { completeOnboarding, loadDemo, store } from '../state';
import { DISCLAIMER } from './Settings';

export function Onboarding() {
  const s = store.value!;
  const [h, setH] = useState<Household>(() => structuredClone(s.household));
  const [step, setStep] = useState<0 | 1>(0);
  const setP = (pid: PersonId, k: 'displayName' | 'birthYear' | 'birthMonth' | 'retirementAge' | 'salary', v: string) => {
    const n = { ...h, people: { ...h.people, [pid]: { ...h.people[pid] } } };
    if (k === 'displayName') n.people[pid].displayName = v;
    else {
      const num = Number(v.replace(/[,$]/g, ''));
      if (Number.isFinite(num)) n.people[pid][k] = num;
    }
    setH(n);
  };
  const valid = (['me', 'wife'] as PersonId[]).every((pid) => {
    const p = h.people[pid];
    return p.birthYear > 1900 && p.birthYear < 2015 && p.birthMonth >= 1 && p.birthMonth <= 12 && p.retirementAge >= 40 && p.retirementAge <= 85 && p.salary >= 0;
  });
  return (
    <Sheet title={step === 0 ? 'Welcome' : 'Your household'} onClose={() => { /* must choose */ }} dismissible={false} label="setup" footer={
      step === 0 ? (
        <>
          <button class="btn" onClick={() => loadDemo()}>Load demo data</button>
          <button class="btn primary" onClick={() => setStep(1)} data-autofocus>Get started</button>
        </>
      ) : (
        <>
          <button class="btn" onClick={() => setStep(0)}>Back</button>
          <button class="btn primary" disabled={!valid} onClick={() => completeOnboarding(h)}>Continue</button>
        </>
      )
    }>
      {step === 0 ? (
        <div class="stack">
          <p><b>A private retirement planner for your household.</b> Everything you enter stays on this device — there is no account, no server and no tracking.</p>
          <div class="banner info" role="note"><span class="b-icon" aria-hidden="true">i</span><div class="b-body small">{DISCLAIMER}</div></div>
          <div class="row wrap" style="align-items:center;gap:8px">
            <span class="small muted" style="flex:1 1 180px">Moving to a new device? Restore the <code>.retirement-backup.json</code> file you exported earlier.</span>
            <ImportBackupButton label="Restore from backup…" />
          </div>
          <p class="small muted">Want to look around first? "Load demo data" fills in an obviously fake household, clearly marked DEMO, which you can clear later.</p>
        </div>
      ) : (
        <div class="stack">
          <p class="small muted">You can change all of this later in Settings → Household. Salaries are current annual pay.</p>
          {(['me', 'wife'] as PersonId[]).map((pid) => {
            const p = h.people[pid];
            const id = (k: string) => `ob-${pid}-${k}`;
            return (
              <fieldset class="subcard" key={pid} style="border:1px solid var(--border)">
                <legend class="small muted" style="padding:0 4px">{pid === 'me' ? 'You' : 'Your wife'}</legend>
                <div class="grid2">
                  <div class="field"><label class="f-label" for={id('name')}>Name shown</label>
                    <input id={id('name')} class="input" value={p.displayName} onInput={(e) => setP(pid, 'displayName', (e.target as HTMLInputElement).value)} /></div>
                  <div class="field"><label class="f-label" for={id('ret')}>Retirement age</label>
                    <input id={id('ret')} class="input" inputMode="decimal" value={p.retirementAge} onInput={(e) => setP(pid, 'retirementAge', (e.target as HTMLInputElement).value)} /></div>
                  <div class="field"><label class="f-label" for={id('by')}>Birth year</label>
                    <input id={id('by')} class="input" inputMode="numeric" value={p.birthYear} onInput={(e) => setP(pid, 'birthYear', (e.target as HTMLInputElement).value)} /></div>
                  <div class="field"><label class="f-label" for={id('bm')}>Birth month</label>
                    <select id={id('bm')} class="input" value={p.birthMonth} onChange={(e) => setP(pid, 'birthMonth', (e.target as HTMLSelectElement).value)}>
                      {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{new Date(2000, i, 1).toLocaleString('en-US', { month: 'long' })}</option>)}
                    </select></div>
                  <div class="field" style="grid-column:1/-1"><label class="f-label" for={id('sal')}>Salary ($/yr)</label>
                    <input id={id('sal')} class="input" inputMode="decimal" value={p.salary || ''} placeholder="0" onInput={(e) => setP(pid, 'salary', (e.target as HTMLInputElement).value || '0')} /></div>
                </div>
              </fieldset>
            );
          })}
          {!valid && <p class="small warn-text">Check birth years (1900–2015) and retirement ages (40–85).</p>}
        </div>
      )}
    </Sheet>
  );
}
