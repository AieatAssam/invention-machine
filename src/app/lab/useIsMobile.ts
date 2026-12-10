import { useSyncExternalStore } from 'react';

export const MOBILE_Q = '(max-width: 760px)';

/** True below the phone breakpoint (matches the CSS `max-width: 760px` media queries). */
export function useIsMobile(): boolean {
  return useSyncExternalStore(
    (cb) => { const m = matchMedia(MOBILE_Q); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
    () => matchMedia(MOBILE_Q).matches,
    () => false,
  );
}
