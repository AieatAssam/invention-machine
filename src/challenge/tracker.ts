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
  DISQUALIFIED_FITNESS, type ChallengeSpec, type ObjectiveTracker, type ScoreBreakdown, type WorldProbe,
} from '../core';
import { buildExprEnv, compileNode, createScope, type BoolFn, type NumFn } from './expr/compile';
import { typeCheckExpr } from './expr/check';
import { challengeExprCost } from './expr/cost';
import type { ValidationIssue } from './util';

export function normalizeObjective(v: number, worst: number, best: number): number {
  const d = best - worst;
  if (d === 0 || !Number.isFinite(v)) return 0;
  const n = (v - worst) / d;
  return n <= 0 ? 0 : n >= 1 ? 1 : n;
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
      steps++;
      for (let i = 0; i < nUps; i++) ups[i]();
      return nDq ? checkDisqualify() : null;
    },
    finalize(probe: WorldProbe): ScoreBreakdown {
      rt.probe = probe;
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
      steps = 0;
      dq = null;
      rt.nonFinite = 0;
    },
  };
  return tracker;
}
