/**
 * STATIC EVALUATION-COST MODEL of the expression language (DoS guard).
 *
 * Every expression of a challenge (objectives, metrics, success, penalties,
 * disqualify rules) is assigned an upper bound on the work ONE evaluation
 * does, in abstract COST UNITS (1 unit ≈ 0.01 µs measured with the real
 * physics probe). The challenge is rejected when the SUM over all its
 * expressions exceeds `CHALLENGE_LIMITS.maxExprCost`. The sum is charged as
 * if everything ran every scored step — the worst case: disqualify rules and
 * the arguments of temporal operators really do run every step; the rest runs
 * once at the end (and at a few Hz for live metrics).
 *
 *   literal                         0
 *   arithmetic / logic node         1 + Σ args            (`if`: 1 + cond + max(then, else))
 *   time / const                    1
 *   world query                     8 (distanceToRegion 18; touching, contactForce, inRegion,
 *                                     fractionInRegion 12)
 *                                     + ⌈set size / 4⌉ per "machine" (40 parts) / "tag:<t>" reference
 *                                     + 10 for measures that iterate the machine's parts
 *   tag aggregation over tag T      2 + |T| · (1 + cost(arg))   — nested aggregations multiply
 *   temporal operator               4 (state update) + Σ args
 *     pathLength                    + 8
 *     trackingError                 + 8 + ⌈path segments / 2⌉
 *     pathCoverage                  + 8 + ⌈bins / 2⌉
 *
 * Calibration (src/challenge/cost.test.ts builds, for every expensive
 * operator, the largest challenge the budget accepts and times it with the
 * real simulation): ≤ ~0.011 µs per unit, so the 18 000-unit limit keeps
 * expression evaluation at ≈ 0.2 ms per physics step in the worst case.
 * Typical library challenges use 50–2500 units.
 */
import { CHALLENGE_LIMITS, GENOME_LIMITS, type ChallengeSpec, type Expr, type ExprNode } from '../../core';
import { OPS } from './ops';
import { pathSegmentCount, type TargetPath } from './paths';

export const EXPR_COST_UNITS = {
  node: 1,
  query: 8,
  /** Queries measured to be ~2× a plain kinematics lookup. */
  queryHeavy: { distanceToRegion: 18, touching: 12, contactForce: 12, inRegion: 12, fractionInRegion: 12 } as Readonly<Record<string, number>>,
  /** Extra for measures that iterate over the machine's parts. */
  partIteratingMeasure: 10,
  temporal: 4,
  aggregateBase: 2,
  perItem: 1,
  /** Bodies per extra unit for set-valued references ("machine", "tag:…"). */
  bodiesPerUnit: 4,
  /** Target-path segments / coverage bins per unit. */
  segmentsPerUnit: 2,
} as const;

/** Above this the numbers stop being meaningful; also keeps messages readable. */
const COST_CAP = 1e15;

/** Measures whose evaluation iterates over the machine's parts. */
const PART_ITERATING_MEASURES = new Set(['minX', 'minY', 'maxX', 'maxY', 'kineticEnergy', 'potentialEnergy', 'elasticEnergy', 'activeMotors']);

export interface CostEnv {
  /** Number of objects carrying each tag. */
  tagSizes: ReadonlyMap<string, number>;
  /** Upper bound on machine parts (the global genome limit, not the spec's — variations may change spec limits). */
  machineParts: number;
}

export function buildCostEnv(spec: Pick<ChallengeSpec, 'objects'>): CostEnv {
  const tagSizes = new Map<string, number>();
  for (const o of spec.objects ?? []) {
    // counted exactly like compile.ts builds its member lists (a duplicated tag is iterated twice)
    for (const t of o.tags ?? []) tagSizes.set(t, (tagSizes.get(t) ?? 0) + 1);
  }
  return { tagSizes, machineParts: GENOME_LIMITS.maxParts };
}

function setExtra(ref: unknown, env: CostEnv): number {
  if (typeof ref !== 'string') return 0;
  const U = EXPR_COST_UNITS.bodiesPerUnit;
  if (ref === 'machine') return Math.ceil(env.machineParts / U);
  if (ref.startsWith('tag:')) return Math.ceil((env.tagSizes.get(ref.slice(4)) ?? 0) / U);
  return 0;
}

/** Upper bound on the cost (units) of ONE evaluation of a structurally valid expression. */
export function exprCost(e: Expr, env: CostEnv): number {
  const walk = (x: Expr): number => {
    if (typeof x !== 'object' || x === null) return 0;
    const n = x as ExprNode;
    const def = OPS.get(n.op);
    if (!def) return 0;
    const args = n.args ?? [];
    const P = n as Record<string, unknown>;
    const U = EXPR_COST_UNITS;
    let c: number;
    switch (def.category) {
      case 'aggregate': {
        const L = env.tagSizes.get(String(P.tag)) ?? 0;
        c = args.length ? U.aggregateBase + L * (U.perItem + walk(args[0])) : U.node;
        break;
      }
      case 'temporal': {
        c = U.temporal;
        for (const a of args) c += walk(a);
        if (n.op === 'pathLength') c += U.query;
        else if (n.op === 'trackingError') c += U.query + Math.ceil(pathSegmentCount(P.path as TargetPath) / U.segmentsPerUnit);
        else if (n.op === 'pathCoverage') c += U.query + Math.ceil((typeof P.bins === 'number' ? P.bins : 32) / U.segmentsPerUnit);
        break;
      }
      case 'world': {
        if (n.op === 'time' || n.op === 'const') { c = U.node; break; }
        c = (U.queryHeavy[n.op] ?? U.query) + setExtra(P.ref, env) + setExtra(P.a, env) + setExtra(P.b, env);
        if (n.op === 'measure' && PART_ITERATING_MEASURES.has(String(P.name))) c += U.partIteratingMeasure;
        for (const a of args) c += walk(a);
        break;
      }
      default: {
        if (n.op === 'if' && args.length === 3) c = U.node + walk(args[0]) + Math.max(walk(args[1]), walk(args[2]));
        else { c = U.node; for (const a of args) c += walk(a); }
      }
    }
    return c > COST_CAP ? COST_CAP : c;
  };
  return walk(e);
}

export interface ChallengeCostReport {
  /** Σ over all expressions (units per scored step, worst case). */
  total: number;
  limit: number;
  /** Per-expression costs, most expensive first. */
  items: { path: string; cost: number }[];
}

/** Cost of every expression of a (structurally valid) spec, combined. */
export function challengeExprCost(spec: Pick<ChallengeSpec, 'objects' | 'objectives' | 'metrics' | 'success' | 'penalties' | 'disqualify'>): ChallengeCostReport {
  const env = buildCostEnv(spec);
  const items: { path: string; cost: number }[] = [];
  (spec.objectives ?? []).forEach((o, i) => items.push({ path: `$.objectives[${i}].expr`, cost: exprCost(o.expr, env) }));
  for (const [k, m] of Object.entries(spec.metrics ?? {})) items.push({ path: `$.metrics.${k}.expr`, cost: exprCost(m.expr, env) });
  items.push({ path: '$.success', cost: exprCost(spec.success, env) });
  (spec.penalties ?? []).forEach((p, i) => items.push({ path: `$.penalties[${i}].expr`, cost: exprCost(p.expr, env) }));
  (spec.disqualify ?? []).forEach((d, i) => items.push({ path: `$.disqualify[${i}].when`, cost: exprCost(d.when, env) }));
  const total = Math.min(COST_CAP, items.reduce((a, b) => a + b.cost, 0));
  items.sort((a, b) => b.cost - a.cost);
  return { total, limit: CHALLENGE_LIMITS.maxExprCost, items };
}

/** Human-readable explanation of the biggest cost driver of an expression (largest tag aggregation chain). */
export function describeCostDriver(e: Expr, env: CostEnv): string | null {
  let best: { depth: number; tags: string[] } | null = null;
  const walk = (x: Expr, chain: string[]) => {
    if (typeof x !== 'object' || x === null) return;
    const def = OPS.get(x.op);
    const next = def?.category === 'aggregate' && x.args?.length ? [...chain, String((x as Record<string, unknown>).tag)] : chain;
    if (next.length && (!best || next.length > best.depth)) best = { depth: next.length, tags: next };
    for (const a of x.args ?? []) walk(a, next);
  };
  walk(e, []);
  const b = best as { depth: number; tags: string[] } | null;
  if (!b) return null;
  const parts = b.tags.map((t) => `"${t}" (${env.tagSizes.get(t) ?? 0} objects)`);
  return b.depth > 1 ? `nested tag aggregations over ${parts.join(' × ')}` : `a tag aggregation over ${parts[0]}`;
}
