import { useState } from 'preact/hooks';
import { verifyPasscode } from '../../storage/lock';
import { confirmDialog } from '../components/ui';
import { locked, resetEverything } from '../state';

export function LockScreen() {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div class="lock-screen" role="dialog" aria-modal="true" aria-labelledby="lock-title">
      <form onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await verifyPasscode(code);
        setBusy(false);
        if (ok) { locked.value = false; setCode(''); setErr(''); } else { setErr('Wrong passcode.'); setCode(''); }
      }} class="stack">
        <h1 id="lock-title" style="text-align:center">Retirement Planner</h1>
        <p class="muted small" style="text-align:center">Enter your passcode. (Privacy screen, not encryption.)</p>
        <label class="sr-only" for="lock-code">Passcode</label>
        <input id="lock-code" class="input" type="password" inputMode="numeric" autoComplete="current-password" autoFocus value={code}
          onInput={(e) => setCode((e.target as HTMLInputElement).value)} style="text-align:center; font-size:1.4rem; letter-spacing:0.3em" />
        {err && <p class="bad-text small" role="alert" style="text-align:center">{err}</p>}
        <button class="btn primary block" type="submit" disabled={busy || !code}>{busy ? 'Checking…' : 'Unlock'}</button>
        <button class="link-btn" type="button" style="width:100%" onClick={async () => {
          if (await confirmDialog({ title: 'Forgot passcode?', message: 'The only way in without the passcode is to erase all data on this device (you can re-import a backup afterwards).', confirmLabel: 'Erase all data', danger: true })) {
            await resetEverything();
          }
        }}>Forgot passcode?</button>
      </form>
    </div>
  );
}
