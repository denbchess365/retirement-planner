// Shared "Import backup…" button: file picker → parseBackup → summarizeImport confirm → doImport.
// Used by Settings → Backup and by the onboarding Welcome step (restore on a new device).
import { useRef, useState } from 'preact/hooks';
import { BackupError, parseBackup, summarizeImport } from '../../storage/backup';
import { date } from '../format';
import { doImport, showToast, store } from '../state';
import { confirmDialog } from './ui';

export function ImportBackupButton(props: { label?: string; class?: string }) {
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
      const sum = summarizeImport(parsed, store.value);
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
      <button class={props.class ?? 'btn'} onClick={() => fileRef.current?.click()}>{props.label ?? 'Import backup…'}</button>
      <input ref={fileRef} type="file" accept=".json,application/json" class="sr-only" aria-label="Choose backup file" onChange={onFile} />
      {err && <p class="small bad-text" role="alert" style="flex-basis:100%">{err}</p>}
    </>
  );
}
