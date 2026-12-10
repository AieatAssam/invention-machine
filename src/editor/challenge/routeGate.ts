/**
 * Route helpers for the challenge editor (#/editor).
 *
 * Intended landing behaviour (documented once, enforced by the tests):
 *  - Plain `#/editor` (no query) asks for nothing. The screen follows the editor session: if a
 *    challenge is open (the in-memory store survives leaving for the Lab and coming back) its
 *    workspace is shown; otherwise the start screen with "My challenges" is shown. The header's
 *    "Challenges" button is the explicit way back to the list.
 *  - `?c=`, `?new`, `?clone=` and `?edit=` are one-shot requests. Their load must apply exactly
 *    once and must not be re-applied when something unrelated (the engine becoming ready, a
 *    re-render) changes the component's dependencies.
 */

export type RouteIntent =
  | { kind: 'none' }
  | { kind: 'shared'; code: string }
  | { kind: 'new' }
  | { kind: 'open'; mode: 'edit' | 'clone'; id: string };

/** The one-shot request in a `#/editor?…` query. `?c=` wins over `?new`, which wins over `?clone=` / `?edit=`. */
export function routeIntent(query: string): RouteIntent {
  const q = new URLSearchParams(query);
  const c = q.get('c');
  if (c) return { kind: 'shared', code: c };
  if (q.has('new')) return { kind: 'new' };
  const clone = q.get('clone'), edit = q.get('edit');
  if (clone) return { kind: 'open', mode: 'clone', id: clone };
  if (edit) return { kind: 'open', mode: 'edit', id: edit };
  return { kind: 'none' };
}

/**
 * Latest-run gate for asynchronous route loads. `begin()` starts a run and returns a predicate that
 * says whether that run is still the current one; starting a newer run or `cancel()` (effect cleanup,
 * unmount) makes every older run stale, so its late result is dropped instead of overwriting the
 * editor.
 */
export interface RunGate {
  begin(): () => boolean;
  cancel(): void;
}

export function createRunGate(): RunGate {
  let current = 0;
  return {
    begin() {
      const id = ++current;
      return () => id === current;
    },
    cancel() { current++; },
  };
}
