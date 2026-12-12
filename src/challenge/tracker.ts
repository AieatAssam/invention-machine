/**
 * ObjectiveTracker: consumes the WorldProbe each scored step and produces the
 * ScoreBreakdown.
 *
 *   n_i      = clamp((v_i − worst_i) / (best_i − worst_i), 0, 1)
 *   fitness  = Σ w_i·n_i / Σ w_i  −  Σ p_j·max(0, e_j)
 *   disqualified (any `when` true at any step, or at the end) → DISQUALIFIED_FITNESS
 *
 * All expressions are compiled once; onStep runs the temporal updaters
 * (allocation-free) and the disqualify conditions only.
 */
import {
  DISQUALIFIED_FITNESS, type ChallengeSpec, type Expr, type ExprNode, type ObjectiveTracker, type ScoreBreakdown,
  type SuccessCondition, type SuccessHold, type WorldProbe,
} from '../core';
import { buildExprEnv, compileNode, createScope, type BoolFn, type NumFn } from './expr/compile';
import { splitSuccessTerms } from './successTerms';
import { typeCheckExpr } from './expr/check';
import { challengeExprCost } from './expr/cost';
import type { ValidationIssue } from './util';

export function normalizeObjective(v: number, worst: number, best: number): number {
  const d = best - worst;
  if (d === 0 || !Number.isFinite(v)) return 0;
  const n = (v - worst) / d;
  return n <= 0 ? 0 : n >= 1 ? 1 : n;
}

const COMPARISON_OPS = new Set(['lt', 'le', 'gt', 'ge', 'eq', 'ne', 'between']);

/** The measured left-hand operand of a comparison term (null for other terms, or when it is a literal). */
function measuredOperand(t: Expr): Expr | null {
  if (typeof t !== 'object' || t === null || !COMPARISON_OPS.has((t as ExprNode).op)) return null;
  const args = (t as ExprNode).args ?? [];
  if (args.length === 0) return null;
  const pick = typeof args[0] === 'number' && args.length > 1 && typeof args[1] !== 'number' ? args[1] : args[0];
  return typeof pick === 'number' ? null : pick;
}

export interface ChallengeObjectiveTracker extends ObjectiveTracker {
  /** Number of scored steps seen. */
  readonly steps: number;
  /** Current metric values (cheap enough for a live UI at a few Hz). */
  liveMetrics(probe: WorldProbe): Record<string, number>;
  /** Start over (same compiled program). */
  reset(): void;
}

/**
 * Create a tracker for a VALIDATED spec (use validateChallenge / resolveChallenge first).
 * Throws if an expression fails type/reference checking or the expressions
 * exceed the evaluation-cost budget (CHALLENGE_LIMITS.maxExprCost).
 */
export function createObjectiveTracker(spec: ChallengeSpec): ChallengeObjectiveTracker {
  const env = buildExprEnv(spec);
  const issues: ValidationIssue[] = [];
  spec.objectives.forEach((o, i) => typeCheckExpr(o.expr, 'number', env, `$.objectives[${i}].expr`, issues));
  for (const [k, m] of Object.entries(spec.metrics)) typeCheckExpr(m.expr, 'number', env, `$.metrics.${k}.expr`, issues);
  typeCheckExpr(spec.success, 'boolean', env, '$.success', issues);
  spec.penalties.forEach((p, i) => typeCheckExpr(p.expr, 'number', env, `$.penalties[${i}].expr`, issues));
  spec.disqualify.forEach((d, i) => typeCheckExpr(d.when, 'boolean', env, `$.disqualify[${i}].when`, issues));
  const errs = issues.filter((i) => i.severity === 'error');
  if (errs.length) throw new Error(`challenge "${spec.id}" has invalid expressions: ${errs.slice(0, 3).map((e) => `${e.path}: ${e.message}`).join('; ')}`);
  // Defence in depth for callers that skipped validateChallenge (e.g. stored specs): never compile a
  // program whose per-step cost is unbounded (nested tag aggregations).
  const cost = challengeExprCost(spec);
  if (cost.total > cost.limit) throw new Error(`challenge "${spec.id}" expressions exceed the evaluation-cost budget (${Math.round(Math.min(cost.total, 1e12))} > ${cost.limit} units; largest: ${cost.items[0].path})`);

  const sc = createScope(spec);
  const rt = sc.rt;
  const objectives = spec.objectives.map((o) => ({ o, f: compileNode(o.expr, sc) as NumFn }));
  const metrics = Object.entries(spec.metrics).map(([id, m]) => ({ id, f: compileNode(m.expr, sc) as NumFn }));
  const success = compileNode(spec.success, sc) as BoolFn;
  const penalties = spec.penalties.map((p) => ({ p, f: compileNode(p.expr, sc) as NumFn }));
  const disq = spec.disqualify.map((d) => ({ d, f: compileNode(d.when, sc) as BoolFn }));
  const ups = sc.updaters;
  const nUps = ups.length;
  const nDq = disq.length;

  // Per-condition status (ScoreBreakdown.conditions). A SEPARATE scope: these reads never touch the main
  // program's state, its non-finite counter or its fitness/success, so the score's other fields are unaffected.
  const split = splitSuccessTerms(spec.success);
  const sc2 = createScope(spec);
  const rt2 = sc2.rt;
  const ups2 = sc2.updaters;
  const condTruth = split.terms.map((t) => compileNode(t, sc2) as BoolFn);
  const condValue = split.terms.map((t) => { const o = measuredOperand(t); return o === null ? null : compileNode(o, sc2) as NumFn; });
  const condHeld = split.terms.map((t) => (typeof t === 'object' && t !== null && (t as ExprNode).op === 'heldFor'
    ? compileNode({ op: 'longestStreak', seconds: (t as ExprNode).seconds, args: [((t as ExprNode).args ?? [])[0] ?? true] } as ExprNode, sc2) as NumFn
    : null));
  const holdFn = split.holdSeconds !== null
    ? compileNode({ op: 'longestStreak', seconds: split.holdSeconds, args: [split.held] } as ExprNode, sc2) as NumFn
    : null;
  const holdNeed = split.holdSeconds ?? 0;
  const holdEps = 1e-6 * Math.max(1, holdNeed);
  // Fraction of scored steps each term was true: one counter per term, updated after the terms' own state.
  const trueSteps = split.terms.map(() => 0);
  let scoredSteps2 = 0;
  if (split.terms.length > 0) {
    sc2.updaters.push(() => {
      scoredSteps2++;
      for (let i = 0; i < condTruth.length; i++) if (condTruth[i]()) trueSteps[i]++;
    });
  }
  /** Each term's OWN truth at the final step, its measured value, its time fraction; the hold is reported in readHold. */
  const readConditions = (): SuccessCondition[] => split.terms.map((_, i) => {
    const c: SuccessCondition = { met: condTruth[i]() };
    const v = condValue[i] ? condValue[i]!() : NaN;
    if (Number.isFinite(v)) c.value = v;
    if (scoredSteps2 > 0) c.fraction = trueSteps[i] / scoredSteps2;
    if (condHeld[i]) { const h = condHeld[i]!(); if (Number.isFinite(h)) c.heldFor = h; }
    return c;
  });
  const readHold = (): SuccessHold | undefined => {
    if (!holdFn) return undefined;
    const longest = holdFn();
    return { seconds: holdNeed, heldFor: Number.isFinite(longest) ? longest : 0, met: longest >= holdNeed - holdEps };
  };
  const totalWeight = spec.objectives.reduce((a, o) => a + o.weight, 0);

  let steps = 0;
  let dq: { id: string; label: string } | null = null;

  const checkDisqualify = (): string | null => {
    for (let i = 0; i < nDq; i++) {
      if (disq[i].f()) { dq = { id: disq[i].d.id, label: disq[i].d.label }; return dq.id; }
    }
    return null;
  };

  const tracker: ChallengeObjectiveTracker = {
    get steps() { return steps; },
    onStep(probe: WorldProbe): string | null {
      if (dq) return dq.id;
      rt.probe = probe;
      rt2.probe = probe;
      steps++;
      for (let i = 0; i < nUps; i++) ups[i]();
      for (let i = 0; i < ups2.length; i++) ups2[i]();
      return nDq ? checkDisqualify() : null;
    },
    finalize(probe: WorldProbe): ScoreBreakdown {
      rt.probe = probe;
      rt2.probe = probe;
      if (!dq && nDq) checkDisqualify();
      const out: ScoreBreakdown = {
        fitness: 0, objectives: {}, normalized: {}, metrics: {}, penalties: {}, success: false, disqualified: dq,
      };
      let weighted = 0;
      for (const { o, f } of objectives) {
        const v = f();
        const n = normalizeObjective(v, o.normalize.worst, o.normalize.best);
        out.objectives[o.id] = v;
        out.normalized[o.id] = n;
        weighted += o.weight * n;
      }
      for (const { id, f } of metrics) out.metrics[id] = f();
      let pen = 0;
      for (const { p, f } of penalties) {
        const raw = f();
        const v = raw > 0 ? p.weight * raw : 0;
        out.penalties[p.id] = v;
        pen += v;
      }
      out.success = !dq && success();
      const fit = (totalWeight > 0 ? weighted / totalWeight : 0) - pen;
      out.fitness = dq ? DISQUALIFIED_FITNESS : Number.isFinite(fit) ? Math.max(fit, DISQUALIFIED_FITNESS / 2) : 0;
      if (rt.nonFinite > 0) out.nonFiniteValues = rt.nonFinite;
      if (split.terms.length > 0) out.conditions = readConditions();
      const hold = readHold();
      if (hold) out.hold = hold;
      return out;
    },
    liveMetrics(probe: WorldProbe): Record<string, number> {
      rt.probe = probe;
      const m: Record<string, number> = {};
      for (const { id, f } of metrics) m[id] = f();
      return m;
    },
    reset() {
      for (const r of sc.resetters) r();
      for (const r of sc2.resetters) r();
      rt2.nonFinite = 0;
      scoredSteps2 = 0;
      for (let i = 0; i < trueSteps.length; i++) trueSteps[i] = 0;
      steps = 0;
      dq = null;
      rt.nonFinite = 0;
    },
  };
  return tracker;
}
