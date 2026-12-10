import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Keyboard-reachable elements inside `root`, in DOM order (hidden ones skipped). */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hidden && !el.closest('[hidden], [inert]') && rendered(el));
}

/** Rendered (not display:none / visibility:hidden); permissive where the check is unavailable. */
function rendered(el: HTMLElement): boolean {
  const ck = (el as HTMLElement & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
  return typeof ck === 'function' ? ck.call(el, { visibilityProperty: true }) : true;
}

/**
 * Modal focus containment (WAI-ARIA dialog pattern): while `active`, focus moves into `ref` (its first
 * focusable element, or `initial`), Tab / Shift+Tab cycle inside it, focus that escapes (click on the
 * page behind, programmatic focus) is pulled back, Escape calls `onEscape`, and on deactivation focus
 * returns to the element that had it before.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, onEscape?: () => void, initial: 'first' | 'container' = 'container'): void {
  // read through a ref: callers usually pass a fresh closure each render, which must not re-run the trap
  const esc = useRef(onEscape);
  esc.current = onEscape;
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    const prev = document.activeElement as HTMLElement | null;
    const first = initial === 'first' ? focusables(root)[0] : null;
    (first ?? root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && esc.current) { e.stopPropagation(); esc.current(); return; }
      if (e.key !== 'Tab') return;
      const els = focusables(root);
      if (!els.length) { e.preventDefault(); root.focus(); return; }
      const a = els[0], b = els[els.length - 1];
      const cur = document.activeElement;
      const inside = cur instanceof Node && root.contains(cur);
      if (e.shiftKey && (cur === a || cur === root || !inside)) { e.preventDefault(); b.focus(); }
      else if (!e.shiftKey && (cur === b || !inside)) { e.preventDefault(); a.focus(); }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof Node && !root.contains(e.target)) (focusables(root)[0] ?? root).focus();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn);
      if (prev && prev.isConnected) prev.focus?.();
    };
  }, [ref, active, initial]);
}
