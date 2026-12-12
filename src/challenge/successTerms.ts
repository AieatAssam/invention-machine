/**
 * The top-level terms of a challenge's success test. ONE function, used by the objective tracker (per-condition
 * status in the score) and by the app's Goal panel (sentences per condition), so the two always line up by index.
 *
 *   heldFor(X, s)            → the terms of X, holdSeconds = s
 *   and(a, and(b, c))        → [a, b, c]                       (nested conjunctions are flattened)
 *   or(a, b)                 → [a, b], anyOf
 *   anything else            → [that expression]
 *   a boolean constant       → []
 *
 * Pure: no evaluation, no randomness.
 */
import type { Expr, ExprNode } from '../core';

export interface SuccessTerms {
  /** The top-level terms, in order. A constant success test has none. */
  terms: Expr[];
  /** Any-of: one satisfied term is enough. */
  anyOf: boolean;
  /** Required continuous time (s) when the test is wrapped in heldFor; null otherwise. */
  holdSeconds: number | null;
  /** The expression whose truth must hold for `holdSeconds` (the heldFor's argument, or the whole test). */
  held: Expr;
}

const isNode = (e: unknown): e is ExprNode => typeof e === 'object' && e !== null && typeof (e as ExprNode).op === 'string';

function flattenAnd(e: ExprNode): Expr[] {
  const out: Expr[] = [];
  for (const x of e.args ?? []) {
    if (isNode(x) && x.op === 'and') out.push(...flattenAnd(x));
    else out.push(x);
  }
  return out;
}

export function splitSuccessTerms(success: Expr | undefined | null): SuccessTerms {
  if (typeof success === 'boolean' || success === undefined || success === null) {
    return { terms: [], anyOf: false, holdSeconds: null, held: success ?? false };
  }
  if (typeof success === 'number' || !isNode(success)) return { terms: [], anyOf: false, holdSeconds: null, held: success };
  let node: Expr = success;
  let holdSeconds: number | null = null;
  // the outermost hold-for requirement wins
  while (isNode(node) && node.op === 'heldFor') {
    if (holdSeconds === null) holdSeconds = typeof node.seconds === 'number' && Number.isFinite(node.seconds) ? node.seconds : 0;
    node = (node.args ?? [])[0] ?? true;
  }
  if (!isNode(node)) return { terms: [node], anyOf: false, holdSeconds, held: node };
  if (node.op === 'and') return { terms: flattenAnd(node), anyOf: false, holdSeconds, held: node };
  if (node.op === 'or') return { terms: [...(node.args ?? [])], anyOf: true, holdSeconds, held: node };
  return { terms: [node], anyOf: false, holdSeconds, held: node };
}
