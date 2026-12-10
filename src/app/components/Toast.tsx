import { useRef, type FocusEvent } from 'react';
import { useUi } from '../state/uiStore';
import { Icon } from './Icon';

/**
 * The app-wide transient notice ("Ready to work offline.", "Saved to the gallery.", …).
 *
 * - The `role="status"` live region is always mounted (empty when there is no toast), so screen
 *   readers announce each message reliably; the message card is rendered inside it.
 * - It dismisses itself after `TOAST_MS`; the timer pauses while the card is hovered or holds
 *   keyboard focus, and the dismiss button closes it at once.
 * - Placement is pure CSS (`.toast-host`, keyed on `data-route`): bottom-right on desktop; on
 *   phones it sits just above the lab's bottom tab bar (never over the machine drawing) and under
 *   the header on the other screens. The card ignores pointer events except for its button, so it
 *   never blocks a click on what is underneath.
 */
export function Toast({ route }: { route: string }) {
  const toast = useUi((s) => s.toast);
  const dismiss = useUi((s) => s.dismissToast);
  const hold = useUi((s) => s.holdToast);
  const cardRef = useRef<HTMLDivElement>(null);

  const onDismiss = () => {
    const hadFocus = cardRef.current?.contains(document.activeElement) ?? false;
    dismiss();
    // do not strand keyboard focus on <body> when the focused button disappears
    if (hadFocus) document.getElementById('main')?.focus();
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold(false);
  };

  return (
    <div className="toast-host" data-route={route} role="status" aria-live="polite">
      {toast && (
        <div ref={cardRef} className="toast" onPointerEnter={() => hold(true)} onPointerLeave={() => hold(false)} onFocus={() => hold(true)} onBlur={onBlur}>
          <span className="toast__msg">{toast}</span>
          <button type="button" className="btn btn--ghost btn--icon toast__x" aria-label="Dismiss notification" title="Dismiss" onClick={onDismiss}>
            <Icon name="close" />
          </button>
        </div>
      )}
    </div>
  );
}
