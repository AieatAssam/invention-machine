import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

export function Switch({ checked, onChange, label, disabled, hint }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="switch" disabled={disabled} onClick={() => onChange(!checked)} title={hint}>
      <span>{label}</span>
      <span className="switch__track" aria-hidden="true" />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, block, disabled }: {
  value: T; options: { value: T; label: ReactNode; title?: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string; block?: boolean; disabled?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    let n = i;
    for (let k = 0; k < options.length; k++) { n = (n + d + options.length) % options.length; if (!options[n].disabled) break; }
    if (options[n].disabled) return;
    onChange(options[n].value); refs.current[n]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={`seg${block ? ' seg--block' : ''}`}>
      {options.map((o, i) => (
        <button key={o.value} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1}
          title={o.title} disabled={disabled || o.disabled} onClick={() => onChange(o.value)} onKeyDown={(e) => onKey(e, i)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Slider({ label, value, min, max, step, onChange, format, hint, disabled }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string; hint?: string; disabled?: boolean;
}) {
  const id = useId();
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>{label}<output htmlFor={id}>{format ? format(value) : value}</output></label>
      <input id={id} className="range" type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        style={{ ['--pct' as string]: `${pct}%` }} aria-describedby={hint ? `${id}-h` : undefined}
        onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <span id={`${id}-h`} className="field__hint">{hint}</span>}
    </div>
  );
}

export function NumberField({ label, value, min, max, step = 1, onChange, disabled, hint }: { label: string; value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; disabled?: boolean; hint?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>{label}</label>
      <input id={id} className="input num" type="number" inputMode="numeric" value={value} min={min} max={max} step={step} disabled={disabled}
        onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v))); }} />
      {hint && <span className="field__hint">{hint}</span>}
    </div>
  );
}

export interface TabDef<T extends string> { id: T; label: ReactNode }

/** WAI-ARIA tabs with roving focus; panels are rendered by the caller with id `${idBase}-panel-${tab}`. */
export function Tabs<T extends string>({ tabs, value, onChange, label, idBase }: { tabs: TabDef<T>[]; value: T; onChange: (t: T) => void; label: string; idBase: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = tabs.length - 1;
    if (n < 0) return;
    e.preventDefault(); onChange(tabs[n].id); refs.current[n]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="tabs">
      {tabs.map((t, i) => (
        <button key={t.id} ref={(el) => { refs.current[i] = el; }} role="tab" type="button" className="tab" id={`${idBase}-tab-${t.id}`}
          aria-selected={t.id === value} aria-controls={`${idBase}-panel-${t.id}`} tabIndex={t.id === value ? 0 : -1}
          onClick={() => onChange(t.id)} onKeyDown={(e) => onKey(e, i)}>{t.label}</button>
      ))}
    </div>
  );
}

export function TabPanel({ idBase, id, children, className }: { idBase: string; id: string; children: ReactNode; className?: string }) {
  return <div role="tabpanel" id={`${idBase}-panel-${id}`} aria-labelledby={`${idBase}-tab-${id}`} className={className} tabIndex={0}>{children}</div>;
}

export function Readout({ k, v, unit, title }: { k: string; v: ReactNode; unit?: string; title?: string }) {
  return (
    <div className="readout" title={title}>
      <span className="readout__v">{v}{unit && <span className="faint"> {unit}</span>}</span>
      <span className="readout__k">{k}</span>
    </div>
  );
}
