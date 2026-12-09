import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from './Icon';

export function Panel({ title, meta, children, flush, collapsible, collapsed, onCollapse, className, id }: {
  title: ReactNode; meta?: ReactNode; children: ReactNode; flush?: boolean; collapsible?: boolean; collapsed?: boolean;
  onCollapse?: (c: boolean) => void; className?: string; id?: string;
}) {
  return (
    <section className={`panel ${className ?? ''}`} data-collapsed={collapsed ? 'true' : 'false'} aria-labelledby={id ? `${id}-h` : undefined}>
      <header className="panel__head">
        <h2 className="panel__title" id={id ? `${id}-h` : undefined}>{title}</h2>
        <div className="panel__meta">
          {meta}
          {collapsible && (
            <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-expanded={!collapsed} aria-label={collapsed ? 'Expand panel' : 'Collapse panel'} onClick={() => onCollapse?.(!collapsed)}>
              <Icon name={collapsed ? 'up' : 'down'} />
            </button>
          )}
        </div>
      </header>
      <div className={`panel__body${flush ? ' panel__body--flush' : ''}`}>{children}</div>
    </section>
  );
}

/**
 * Drag / keyboard resizable separator. `value` is in px (or %, caller's choice);
 * onChange receives the pointer delta-applied value, clamped to [min, max].
 */
export function Splitter({ orientation, value, min, max, onChange, label, className, invert, step = 16, pxToUnit = 1 }: {
  orientation: 'vertical' | 'horizontal'; value: number; min: number; max: number; onChange: (v: number) => void; label: string; className?: string;
  /** true when growing the pointer coordinate shrinks the panel (e.g. a right-hand side panel). */
  invert?: boolean; step?: number; pxToUnit?: number;
}) {
  const start = useRef<{ p: number; v: number } | null>(null);
  const [drag, setDrag] = useState(false);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const onKey = (e: KeyboardEvent) => {
    const fwd = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown', back = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
    let d = 0;
    if (e.key === fwd) d = step; else if (e.key === back) d = -step;
    else if (e.key === 'Home') { onChange(min); e.preventDefault(); return; } else if (e.key === 'End') { onChange(max); e.preventDefault(); return; }
    if (!d) return;
    e.preventDefault();
    onChange(clamp(value + (invert ? -d : d) * pxToUnit));
  };
  return (
    <div role="separator" tabIndex={0} aria-orientation={orientation === 'vertical' ? 'vertical' : 'horizontal'} aria-label={label}
      aria-valuenow={Math.round(value)} aria-valuemin={min} aria-valuemax={max} data-drag={drag}
      className={`splitter splitter--${orientation === 'vertical' ? 'v' : 'h'} ${className ?? ''}`}
      onKeyDown={onKey}
      onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); start.current = { p: orientation === 'vertical' ? e.clientX : e.clientY, v: value }; setDrag(true); }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const d = (orientation === 'vertical' ? e.clientX : e.clientY) - start.current.p;
        onChange(clamp(start.current.v + (invert ? -d : d) * pxToUnit));
      }}
      onPointerUp={() => { start.current = null; setDrag(false); }}
      onPointerCancel={() => { start.current = null; setDrag(false); }}
    />
  );
}
