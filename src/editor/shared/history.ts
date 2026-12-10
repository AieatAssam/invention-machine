/**
 * Generic, immutable undo/redo history used by both editor stores.
 *
 *  - `commit` pushes the previous present onto the undo stack.
 *  - Edits sharing a `coalesce` key within COALESCE_MS replace the present
 *    without a new undo step (typing in a field = one step).
 *  - Gestures (drags): `begin` remembers the state at pointer-down, `transient`
 *    updates the present freely, `end` records ONE undo step for the gesture.
 */
export const HISTORY_LIMIT = 200;
export const COALESCE_MS = 1200;

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  /** State at the start of an open gesture (null = no gesture). */
  anchor: T | null;
  lastKey: string | null;
  lastAt: number;
}

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], anchor: null, lastKey: null, lastAt: 0 };
}

export interface CommitOptions { coalesce?: string; now?: number; limit?: number }

export function commit<T>(h: History<T>, next: T, opts: CommitOptions = {}): History<T> {
  if (next === h.present) return h;
  const now = opts.now ?? Date.now();
  if (h.anchor !== null) return { ...h, present: next }; // inside a gesture: recorded at end()
  if (opts.coalesce && opts.coalesce === h.lastKey && now - h.lastAt < COALESCE_MS && h.past.length) {
    return { ...h, present: next, future: [], lastAt: now };
  }
  const past = [...h.past, h.present];
  const limit = opts.limit ?? HISTORY_LIMIT;
  return { past: past.length > limit ? past.slice(past.length - limit) : past, present: next, future: [], anchor: null, lastKey: opts.coalesce ?? null, lastAt: now };
}

export function begin<T>(h: History<T>): History<T> {
  return h.anchor !== null ? h : { ...h, anchor: h.present };
}

export function transient<T>(h: History<T>, next: T): History<T> {
  return { ...h, present: next };
}

export function end<T>(h: History<T>): History<T> {
  if (h.anchor === null) return h;
  const anchor = h.anchor;
  if (anchor === h.present) return { ...h, anchor: null };
  const past = [...h.past, anchor];
  return { past: past.length > HISTORY_LIMIT ? past.slice(past.length - HISTORY_LIMIT) : past, present: h.present, future: [], anchor: null, lastKey: null, lastAt: 0 };
}

/** Abort an open gesture, restoring the state from before it. */
export function cancel<T>(h: History<T>): History<T> {
  return h.anchor === null ? h : { ...h, present: h.anchor, anchor: null };
}

export function undo<T>(h: History<T>): History<T> {
  const base = h.anchor !== null ? end(h) : h;
  if (!base.past.length) return base;
  const prev = base.past[base.past.length - 1];
  return { past: base.past.slice(0, -1), present: prev, future: [base.present, ...base.future], anchor: null, lastKey: null, lastAt: 0 };
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  const [next, ...rest] = h.future;
  return { past: [...h.past, h.present], present: next, future: rest, anchor: null, lastKey: null, lastAt: 0 };
}

/** Replace everything (new document): history is cleared. */
export function reset<T>(present: T): History<T> { return createHistory(present); }

export const canUndo = (h: History<unknown>) => h.past.length > 0 || (h.anchor !== null && h.anchor !== h.present);
export const canRedo = (h: History<unknown>) => h.future.length > 0;
