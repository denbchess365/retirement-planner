// Shared UI primitives: icons, Sheet, AssumptionChip, form fields, segmented control, confirm dialog.
import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { getAssumption } from '../../model/assumptionsRegistry';
import { money, moneyCompact, parseNum } from '../format';

// ------------------------------------------------------------------ icons (inline SVG, no external assets)

const P: Record<string, string> = {
  dashboard: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
  accounts: 'M4 10h3v7H4v-7zm6.5 0h3v7h-3v-7zM2 19h20v3H2v-3zm15-9h3v7h-3v-7zM12 1 2 6v2h20V6L12 1z',
  income: 'M3 17h3v4H3v-4zm5-5h3v9H8v-9zm5 3h3v6h-3v-6zm5-8h3v14h-3V7zM3 13l5-5 5 3 7-7 1.4 1.4L13 13.8l-5-3-3.6 3.6L3 13z',
  whatif: 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z',
  history: 'M13 3a9 9 0 0 0-9 9H1l3.9 3.9.1.1L9 12H6a7 7 0 1 1 2.1 5L6.7 18.4A9 9 0 1 0 13 3zm-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8H12z',
  gear: 'M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1l.4 2.6h4l.4-2.6c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5-2.3-1.6zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z',
  close: 'M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z',
  info: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z',
  back: 'M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z',
  plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  up: 'M7.4 15.4 12 10.8l4.6 4.6L18 14l-6-6-6 6z',
  down: 'M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6z',
  trash: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
};

export function Icon({ name, title }: { name: keyof typeof P | string; title?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden={title ? undefined : 'true'} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      <path d={P[name] ?? P.info} />
    </svg>
  );
}

// ------------------------------------------------------------------ Sheet (dialog)

let openSheets = 0;

export function Sheet(props: {
  title: ComponentChildren;
  onClose: () => void;
  children: ComponentChildren;
  footer?: ComponentChildren;
  full?: boolean;
  label?: string;
  /** false: no close button, Escape and backdrop do nothing (a choice is required). */
  dismissible?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(props.onClose);
  const dismissible = props.dismissible !== false;
  onCloseRef.current = dismissible ? props.onClose : () => {};
  useLayoutEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    openSheets++;
    document.body.style.overflow = 'hidden';
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus() ?? ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onCloseRef.current(); }
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (--openSheets === 0) document.body.style.overflow = '';
      prev?.focus?.();
    };
  }, []);
  return createPortal(
    <div class="sheet-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onCloseRef.current(); }}>
      <div class={`sheet${props.full ? ' full' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} ref={ref} tabIndex={-1}>
        {!props.full && <div class="grabber" aria-hidden="true" />}
        <div class="sheet-head">
          <h2 id={id}>{props.title}</h2>
          {dismissible && (
            <button class="icon-btn" onClick={props.onClose} aria-label={`Close ${props.label ?? ''}`.trim()}>
              <Icon name="close" />
            </button>
          )}
        </div>
        <div class="sheet-body">{props.children}</div>
        {props.footer && <div class="sheet-foot">{props.footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ------------------------------------------------------------------ AssumptionChip

export function AssumptionChip({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const info = getAssumption(id);
  if (!info) return null;
  return (
    <>
      <button type="button" class="chip-btn" aria-label={`About: ${info.label}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}>
        <Icon name="info" />
      </button>
      {open && (
        <Sheet title={info.label} onClose={() => setOpen(false)} label="explanation">
          <div class="stack">
            <p>{info.explanation}</p>
            <div>
              <div class="f-label muted small"><b>Source</b></div>
              <p class="small">{info.source}</p>
            </div>
            {info.defaultNote && (
              <div>
                <div class="muted small"><b>Default</b></div>
                <p class="small">{info.defaultNote}</p>
              </div>
            )}
            {info.verifyUrl && (
              <p class="small">
                Verify at the official source:{' '}
                <a href={info.verifyUrl} target="_blank" rel="noopener noreferrer">{new URL(info.verifyUrl).hostname}</a>
              </p>
            )}
          </div>
        </Sheet>
      )}
    </>
  );
}

// ------------------------------------------------------------------ native change events
// Preact 11 maps `onChange` on text/range inputs to the `input` event (fires on every keystroke / drag
// step). Commit-on-blur and commit-on-release need the browser's real `change` event, attached here.

export function useNativeChange<T extends HTMLElement>(fn: (el: T) => void) {
  const ref = useRef<T>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = () => fnRef.current(el);
    el.addEventListener('change', h);
    return () => el.removeEventListener('change', h);
  }, []);
  return ref;
}

/**
 * Local draft of a stored number (e.g. a slider backed by the store). While the user interacts, the draft wins:
 * `commit(v)` saves after `delay` ms (debounced, flushed on unmount), store updates that echo our own saves are
 * ignored, and only a store change from elsewhere replaces the draft. Prevents rapid key presses from being
 * clobbered by the echo of an older save (QA P2-2).
 */
export function useStoredDraft(external: number, save: (v: number) => void, delay = 250) {
  const [draft, setDraft] = useState(external);
  const sent = useRef<number[]>([]);
  const pending = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveRef = useRef(save);
  saveRef.current = save;
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  const flush = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const v = pending.current;
    if (v == null) return;
    pending.current = null;
    sent.current.push(v);
    saveRef.current(v);
  };
  useLayoutEffect(() => {
    const i = sent.current.findIndex((v) => same(v, external));
    if (i >= 0) { sent.current.splice(0, i + 1); return; } // echo of our own save
    if (pending.current != null) return;                   // mid-interaction: the user's value wins
    sent.current = [];
    setDraft(external);
  }, [external]);
  useEffect(() => flush, []);
  const commit = (v: number) => {
    setDraft(v);
    pending.current = v;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, delay);
  };
  return [draft, setDraft, commit] as const;
}

/** Table-cell input: local text while typing, `onCommit(text)` on the native change event (blur / Enter). */
export function CellInput(props: { value: string | number; onCommit: (s: string) => void; label: string; inputMode?: 'decimal' | 'numeric'; style?: string }) {
  const [t, setT] = useState(String(props.value));
  useEffect(() => setT(String(props.value)), [props.value]);
  const ref = useNativeChange<HTMLInputElement>((el) => props.onCommit(el.value));
  return (
    <input ref={ref} aria-label={props.label} inputMode={props.inputMode ?? 'decimal'} style={props.style} value={t}
      onInput={(e) => setT((e.target as HTMLInputElement).value)}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
  );
}

// ------------------------------------------------------------------ fields

interface BaseFieldProps { label: ComponentChildren; chip?: string; hint?: ComponentChildren; class?: string }

function FieldLabel({ htmlFor, label, chip }: { htmlFor: string; label: ComponentChildren; chip?: string }) {
  return (
    <span class="f-label">
      <label for={htmlFor}>{label}</label>
      {chip && <AssumptionChip id={chip} />}
    </span>
  );
}

export function NumField(props: BaseFieldProps & {
  value: number | undefined | null;
  onCommit: (n: number) => void;
  prefix?: string;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number | 'any';
  allowEmpty?: boolean;
  onEmpty?: () => void;
  placeholder?: string;
}) {
  const id = useId();
  const fmt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '' : String(+v.toFixed(6)));
  const [text, setText] = useState(fmt(props.value));
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(fmt(props.value)); setBad(false); }, [props.value]);
  const ref = useNativeChange<HTMLInputElement>((el) => commit(el.value));
  const commit = (text: string) => {
    const n = parseNum(text);
    if (Number.isNaN(n)) {
      if (props.allowEmpty && text.trim() === '') { props.onEmpty?.(); setBad(false); return; }
      setBad(true);
      return;
    }
    if ((props.min != null && n < props.min) || (props.max != null && n > props.max)) { setBad(true); return; }
    setBad(false);
    if (n !== props.value) props.onCommit(n);
  };
  return (
    <div class={`field ${props.class ?? ''}`}>
      <FieldLabel htmlFor={id} label={props.label} chip={props.chip} />
      <div class="input-wrap">
        {props.prefix && <span class="affix pre" aria-hidden="true">{props.prefix}</span>}
        <input
          ref={ref}
          id={id}
          class={`input tnum${props.prefix ? ' has-pre' : ''}${props.suffix ? ' has-post' : ''}`}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={text}
          placeholder={props.placeholder}
          aria-invalid={bad ? 'true' : undefined}
          aria-describedby={bad ? `${id}-err` : undefined}
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        />
        {props.suffix && <span class="affix post" aria-hidden="true">{props.suffix}</span>}
      </div>
      {bad && (
        <span id={`${id}-err`} class="f-hint bad-text">
          Enter a number{props.min != null ? ` ≥ ${props.min}` : ''}{props.max != null ? ` and ≤ ${props.max}` : ''}.
        </span>
      )}
      {props.hint && !bad && <span class="f-hint">{props.hint}</span>}
    </div>
  );
}

export function TextField(props: BaseFieldProps & { value: string; onCommit: (s: string) => void; type?: string; multiline?: boolean; placeholder?: string; required?: boolean }) {
  const id = useId();
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  const ref = useNativeChange<HTMLInputElement & HTMLTextAreaElement>((el) => { if (el.value !== props.value) props.onCommit(el.value); });
  const common = {
    id, class: 'input', value: text, placeholder: props.placeholder, ref,
    onInput: (e: Event) => setText((e.currentTarget as HTMLInputElement).value),
  };
  return (
    <div class={`field ${props.class ?? ''}`}>
      <FieldLabel htmlFor={id} label={props.label} chip={props.chip} />
      {props.multiline ? <textarea {...common} /> : <input {...common} type={(props.type ?? 'text') as 'text'} required={props.required} autoComplete="off" />}
      {props.hint && <span class="f-hint">{props.hint}</span>}
    </div>
  );
}

export function SelectField<T extends string | number>(props: BaseFieldProps & {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div class={`field ${props.class ?? ''}`}>
      <FieldLabel htmlFor={id} label={props.label} chip={props.chip} />
      <select
        id={id}
        class="input"
        value={String(props.value)}
        onChange={(e) => {
          const raw = (e.target as HTMLSelectElement).value;
          const opt = props.options.find((o) => String(o.value) === raw);
          if (opt) props.onChange(opt.value);
        }}
      >
        {props.options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
      </select>
      {props.hint && <span class="f-hint">{props.hint}</span>}
    </div>
  );
}

export function Toggle(props: { label: ComponentChildren; checked: boolean; onChange: (b: boolean) => void; chip?: string; hint?: ComponentChildren }) {
  const id = useId();
  return (
    <div>
      <div class="check">
        <label for={id} style="flex:1; display:flex; align-items:center; gap:2px; min-height:44px">{props.label}</label>
        {props.chip && <AssumptionChip id={props.chip} />}
        <input id={id} type="checkbox" role="switch" class="switch" checked={props.checked} onChange={(e) => props.onChange((e.target as HTMLInputElement).checked)} />
      </div>
      {props.hint && <div class="f-hint muted small">{props.hint}</div>}
    </div>
  );
}

export function Seg<T extends string>(props: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div class="seg" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          type="button"
          role="radio"
          aria-checked={o.value === props.value ? 'true' : 'false'}
          onClick={() => props.onChange(o.value)}
          key={o.value}
          onKeyDown={(e) => {
            const i = props.options.findIndex((x) => x.value === props.value);
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); props.onChange(props.options[(i + 1) % props.options.length].value); }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); props.onChange(props.options[(i - 1 + props.options.length) % props.options.length].value); }
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Compact dollars; tap to see the full figure. */
export function BigMoney({ value, class: cls }: { value: number | null | undefined; class?: string }) {
  const [full, setFull] = useState(false);
  const compact = moneyCompact(value);
  const exact = money(value);
  if (compact === exact) return <span class={cls}>{exact}</span>;
  return (
    <button type="button" class={`big-money ${cls ?? ''}`} onClick={() => setFull(!full)} aria-label={`${exact}${full ? '' : ', tap for full amount'}`}>
      {full ? exact : compact}
    </button>
  );
}

export function Slider(props: {
  label: ComponentChildren;
  chip?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  baseline?: number | null;
  onInput: (v: number) => void;
  onCommit: (v: number) => void;
  disabled?: boolean;
  id?: string;
}) {
  const gen = useId();
  const id = props.id ?? gen;
  const ref = useNativeChange<HTMLInputElement>((el) => props.onCommit(Number(el.value)));
  return (
    <div class="slider-field">
      <div class="s-top">
        <span class="s-label"><label for={id}>{props.label}</label>{props.chip && <AssumptionChip id={props.chip} />}</span>
        <span class="s-value" aria-hidden="true">{props.format(props.value)}</span>
      </div>
      <input
        ref={ref}
        id={id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        disabled={props.disabled}
        aria-valuetext={props.format(props.value)}
        onInput={(e) => props.onInput(Number((e.target as HTMLInputElement).value))}
      />
      {props.baseline != null && <div class="s-base">Baseline {props.format(props.baseline)}</div>}
    </div>
  );
}

export function Banner(props: { kind: 'warn' | 'info' | 'demo'; icon?: string; children: ComponentChildren; actions?: ComponentChildren; label?: string }) {
  return (
    <div class={`banner ${props.kind}`} role={props.kind === 'warn' ? 'alert' : 'status'} aria-label={props.label}>
      <span class="b-icon" aria-hidden="true">{props.icon ?? (props.kind === 'warn' ? '!' : 'i')}</span>
      <div class="b-body">
        {props.children}
        {props.actions && <div class="b-actions">{props.actions}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ confirm dialog (global)

interface ConfirmReq { title: string; message: ComponentChildren; confirmLabel: string; danger?: boolean; resolve: (b: boolean) => void }
const confirmReq = signal<ConfirmReq | null>(null);

export function confirmDialog(opts: Omit<ConfirmReq, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => { confirmReq.value = { ...opts, resolve }; });
}

export function ConfirmHost() {
  const r = confirmReq.value;
  if (!r) return null;
  const done = (b: boolean) => { confirmReq.value = null; r.resolve(b); };
  return (
    <Sheet
      title={r.title}
      onClose={() => done(false)}
      footer={
        <>
          <button class="btn" onClick={() => done(false)} data-autofocus>Cancel</button>
          <button class={`btn ${r.danger ? 'danger solid' : 'primary'}`} onClick={() => done(true)}>{r.confirmLabel}</button>
        </>
      }
    >
      <div class="stack">{r.message}</div>
    </Sheet>
  );
}
