import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export interface MenuItem { label: string; hint?: string; onSelect: () => void | Promise<void>; disabled?: boolean }

/**
 * Disclosure menu button (WAI-ARIA menu button pattern): Enter/Space/ArrowDown opens,
 * arrows move, Escape closes and returns focus.
 */
export function MenuButton({ label, icon, items, footer, className = 'btn btn--sm', align = 'end', ariaLabel }: {
  label: ReactNode; icon?: IconName; items: MenuItem[]; footer?: ReactNode; className?: string; align?: 'start' | 'end'; ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const first = menu.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not([disabled])');
    first?.focus();
    const onDoc = (e: PointerEvent) => { if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not([disabled])') ?? [])];
    const i = els.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); els[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); els.at(-1)?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  };
  return (
    <span className="menu-wrap">
      <button ref={btn} type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } }}>
        {icon && <Icon name={icon} />}{label}<Icon name="down" />
      </button>
      {open && (
        <div ref={menu} id={id} className="menu" data-align={align} role="menu" onKeyDown={onKey}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" className="menu__item" disabled={it.disabled}
              onClick={async () => { setOpen(false); btn.current?.focus(); await it.onSelect(); }}>
              <span>{it.label}</span>{it.hint && <span className="menu__hint">{it.hint}</span>}
            </button>
          ))}
          {footer && <div className="menu__foot">{footer}</div>}
        </div>
      )}
    </span>
  );
}
