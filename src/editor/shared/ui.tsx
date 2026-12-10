/** Compact form controls for inspector panels (design-system classes from app.css + editor.css). */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Vec2 } from '@/core';
import { Icon } from '@/app/components/Icon';

export { Icon };
export { Switch, Segmented, Tabs, TabPanel } from '@/app/components/controls';

/** Numeric input that tolerates intermediate text ("-", "1.") and only commits finite numbers. */
export function Num({ label, value, onChange, step = 0.01, min, max, unit, disabled, hint, compact, id: idIn }: {
  label: ReactNode; value: number | undefined; onChange: (v: number) => void; step?: number; min?: number; max?: number; unit?: string;
  disabled?: boolean; hint?: string; compact?: boolean; id?: string;
}) {
  const gen = useId();
  const id = idIn ?? gen;
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(value === undefined ? '' : String(value)); }, [value]);
  const commit = (t: string) => {
    const v = Number(t);
    if (t.trim() === '' || !Number.isFinite(v)) return;
    onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)));
  };
  return (
    <div className={`efield${compact ? ' efield--compact' : ''}`}>
      <label htmlFor={id} className="efield__label">{label}{unit && <span className="faint"> {unit}</span>}</label>
      <input id={id} className="input num efield__input" type="number" inputMode="decimal" step={step} min={min} max={max} value={text} disabled={disabled}
        aria-describedby={hint ? `${id}-h` : undefined}
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; setText(value === undefined ? '' : String(value)); }}
        onChange={(e) => { setText(e.target.value); commit(e.target.value); }} />
      {hint && <span id={`${id}-h`} className="field__hint">{hint}</span>}
    </div>
  );
}

export function Text({ label, value, onChange, multiline, disabled, placeholder, maxLength, hint, invalid }: {
  label: ReactNode; value: string; onChange: (v: string) => void; multiline?: boolean; disabled?: boolean; placeholder?: string; maxLength?: number; hint?: string; invalid?: boolean;
}) {
  const id = useId();
  return (
    <div className="efield efield--wide">
      <label htmlFor={id} className="efield__label">{label}</label>
      {multiline
        ? <textarea id={id} className="input" value={value} disabled={disabled} placeholder={placeholder} maxLength={maxLength} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)} />
        : <input id={id} className="input" value={value} disabled={disabled} placeholder={placeholder} maxLength={maxLength} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)} />}
      {hint && <span className="field__hint">{hint}</span>}
    </div>
  );
}

/** Text that is only committed on blur / Enter (for ids, which must stay valid). */
export function CommitText({ label, value, onCommit, validate, hint }: { label: ReactNode; value: string; onCommit: (v: string) => boolean | void; validate?: (v: string) => string | null; hint?: string }) {
  const id = useId();
  const [t, setT] = useState(value);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setT(value); setErr(null); }, [value]);
  const go = () => {
    if (t === value) return;
    const e = validate?.(t) ?? null;
    if (e) { setErr(e); return; }
    if (onCommit(t) === false) { setErr('Not allowed (taken or invalid).'); return; }
    setErr(null);
  };
  return (
    <div className="efield efield--wide">
      <label htmlFor={id} className="efield__label">{label}</label>
      <input id={id} className="input mono" value={t} aria-invalid={!!err || undefined} aria-describedby={`${id}-h`}
        onChange={(e) => setT(e.target.value)} onBlur={go} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } if (e.key === 'Escape') { setT(value); setErr(null); } }} />
      <span id={`${id}-h`} className={`field__hint${err ? ' is-error' : ''}`}>{err ?? hint ?? 'Press Enter to apply.'}</span>
    </div>
  );
}

export function Select<T extends string>({ label, value, options, onChange, disabled, hint }: {
  label: ReactNode; value: T; options: readonly ({ value: T; label: string } | T)[]; onChange: (v: T) => void; disabled?: boolean; hint?: string;
}) {
  const id = useId();
  const opts = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  return (
    <div className="efield">
      <label htmlFor={id} className="efield__label">{label}</label>
      <select id={id} className="select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
        {!opts.some((o) => o.value === value) && <option value={value}>{value || '—'}</option>}
        {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {hint && <span className="field__hint">{hint}</span>}
    </div>
  );
}

export function Check({ label, checked, onChange, disabled, hint }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; hint?: string }) {
  return (
    <label className="echeck" title={hint}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function VecField({ label, value, onChange, step = 0.05, unit = 'm' }: { label: string; value: Vec2; onChange: (v: Vec2) => void; step?: number; unit?: string }) {
  return (
    <fieldset className="evec">
      <legend className="efield__label">{label}{unit && <span className="faint"> {unit}</span>}</legend>
      <Num compact label="x" value={value.x} step={step} onChange={(x) => onChange({ ...value, x })} />
      <Num compact label="y" value={value.y} step={step} onChange={(y) => onChange({ ...value, y })} />
    </fieldset>
  );
}

export function Group({ title, children, open = true, actions }: { title: ReactNode; children: ReactNode; open?: boolean; actions?: ReactNode }) {
  return (
    <details className="egroup" open={open}>
      <summary><span className="egroup__title">{title}</span>{actions && <span className="egroup__actions" onClick={(e) => e.preventDefault()}>{actions}</span>}</summary>
      <div className="egroup__body">{children}</div>
    </details>
  );
}

export function Gauge({ label, value, max, unit, digits = 1 }: { label: string; value: number; max: number | undefined; unit?: string; digits?: number }) {
  const has = max !== undefined && Number.isFinite(max) && max > 0;
  const f = has ? value / max! : 0;
  const tone = !has ? 'ok' : f > 1 + 1e-9 ? 'bad' : f > 0.85 ? 'warn' : 'ok';
  return (
    <div className="gauge" data-tone={tone} role="meter" aria-label={label} aria-valuenow={Number(value.toFixed(3))} aria-valuemin={0} aria-valuemax={has ? max : undefined}>
      <div className="gauge__head"><span>{label}</span><span className="num">{value.toFixed(digits)}{has ? ` / ${max}` : ''}{unit ? ` ${unit}` : ''}</span></div>
      <div className="gauge__track"><i style={{ width: `${Math.min(100, f * 100)}%` }} /></div>
    </div>
  );
}

export interface IssueLike { severity: 'error' | 'warning'; message: string; path?: string; hint?: string; code?: string }

export function IssueList({ issues, onPick, empty = 'No problems found.', max = 60 }: { issues: IssueLike[]; onPick?: (i: IssueLike) => void; empty?: string; max?: number }) {
  if (!issues.length) return <p className="issue-empty"><Icon name="check" />{empty}</p>;
  const shown = issues.slice(0, max);
  return (
    <ul className="issues">
      {shown.map((i, k) => (
        <li key={k} data-sev={i.severity}>
          <button type="button" onClick={() => onPick?.(i)} disabled={!onPick}>
            <Icon name={i.severity === 'error' ? 'cross' : 'warn'} />
            <span>
              {i.path && <code className="issues__path">{i.path}</code>}
              <span className="issues__msg">{i.message}</span>
              {i.hint && <span className="issues__hint">{i.hint}</span>}
            </span>
          </button>
        </li>
      ))}
      {issues.length > max && <li className="faint">…and {issues.length - max} more</li>}
    </ul>
  );
}

/** Accessible modal dialog: focus moves in, Escape closes, focus returns on close. */
export function Dialog({ title, children, onClose, actions, wide }: { title: string; children: ReactNode; onClose: () => void; actions?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    (first ?? ref.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab' && ref.current) {
        const els = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])')];
        if (!els.length) return;
        const a = els[0], b = els[els.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); b.focus(); } else if (!e.shiftKey && document.activeElement === b) { e.preventDefault(); a.focus(); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="edialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={`edialog${wide ? ' edialog--wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <header className="edialog__head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="btn btn--ghost btn--icon" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </header>
        <div className="edialog__body">{children}</div>
        {actions && <footer className="edialog__foot">{actions}</footer>}
      </div>
    </div>
  );
}

/** Hidden file input + button. */
export function FileButton({ label, accept, onFile, className = 'btn btn--sm', icon = 'upload' }: { label: string; accept: string; onFile: (f: File) => void; className?: string; icon?: 'upload' | 'download' }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} onClick={() => ref.current?.click()}><Icon name={icon} />{label}</button>
      <input ref={ref} type="file" accept={accept} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
    </>
  );
}

/** Score breakdown table for an EvalResult-like object. */
export function fmtNum(v: number | undefined | null, d = 3): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e4) return v.toExponential(2);
  return String(Math.round(v * 10 ** d) / 10 ** d);
}
