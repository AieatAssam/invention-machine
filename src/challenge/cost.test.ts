/**
 * Expression evaluation-cost budget (adversarial report D1): the validator bounds the per-step work of
 * all expressions of a challenge combined, so nested tag aggregations cannot freeze evaluation workers.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { CHALLENGE_LIMITS, type ChallengeSpec, type Expr, type Genome } from '../core';
import { createSimulation, initPhysics } from '../physics';
import { ALL_CHALLENGES } from '../challenges';
import { SEED_CHALLENGES } from '../challenges/seed';
import {
  buildCostEnv, challengeExprCost, compileExpression, createObjectiveTracker, exprCost, validateChallenge,
} from './index';

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const LIMIT = CHALLENGE_LIMITS.maxExprCost;

/** Sprint with 120 tagged dynamic objects, a tilted box region and an otherwise trivial program. */
function base(): ChallengeSpec {
  const spec = clone(SEED_CHALLENGES.find((c) => c.id === 'sprint')!) as ChallengeSpec;
  spec.id = 'cost-probe';
  spec.world.bounds = { min: { x: -6, y: -6 }, max: { x: 58, y: 60 } };
  spec.materials.cargo = { friction: 0.6, restitution: 0.1, density: 300 };
  spec.objects = Array.from({ length: 120 }, (_, i) => ({
    id: `o${i}`, body: 'dynamic' as const, material: 'cargo', tags: ['t'], shapes: [{ type: 'circle' as const, radius: 0.12 }],
    pose: { x: 8 + (i % 20) * 0.6, y: 0.3 + Math.floor(i / 20) * 0.45, angle: 0 },
  }));
  spec.regions = [...spec.regions, { id: 'rb', role: 'info', shape: { type: 'box', width: 3, height: 3 }, pose: { x: 10, y: 1, angle: 0.3 } }];
  spec.metrics = {}; spec.penalties = []; spec.disqualify = []; spec.success = false;
  spec.objectives = [{ id: 'x', label: 'x', expr: 1, goal: 'maximize', weight: 1, normalize: { worst: 0, best: 1 } }];
  spec.variations = { count: 0, params: [] };
  delete spec.difficultyLevels;
  return spec;
}
const nest = (d: number): Expr => (d === 0 ? { op: 'speed', ref: '$item' } : { op: 'tagSum', tag: 't', args: [nest(d - 1)] });
const dqRules = (spec: ChallengeSpec, when: Expr, n: number) => {
  spec.disqualify = Array.from({ length: n }, (_, i) => ({ id: `dq${i}`, label: 'dq', when: clone(when) }));
  return spec;
};

describe('static cost model', () => {
  const env = buildCostEnv(base());
  it('charges literals 0, nodes 1, queries 8 and multiplies aggregations by the tag size', () => {
    expect(exprCost(1, env)).toBe(0);
    expect(exprCost({ op: 'add', args: [1, 2] }, env)).toBe(1);
    expect(exprCost({ op: 'posX', ref: 'object:o1' }, env)).toBe(8);
    expect(exprCost(nest(1), env)).toBe(2 + 120 * 9);
    expect(exprCost(nest(2), env)).toBe(2 + 120 * (1 + 2 + 120 * 9));
    expect(exprCost(nest(4), env)).toBeGreaterThan(1e8);
    expect(exprCost({ op: 'maxOver', args: [{ op: 'posX', ref: 'object:o1' }] }, env)).toBe(4 + 8);
    expect(exprCost({ op: 'bounds', ref: 'machine', side: 'width' }, env)).toBe(8 + 40 / 4);
    expect(exprCost({ op: 'if', args: [true, nest(1), 0] }, env)).toBe(1 + exprCost(nest(1), env));
  });

  it('every built-in challenge fits the budget with headroom', () => {
    const costs = ALL_CHALLENGES.map((c) => ({ id: c.id, cost: challengeExprCost(c).total })).sort((a, b) => b.cost - a.cost);
    // eslint-disable-next-line no-console
    console.info(`[cost] ${costs.length} built-in challenges; most expensive: ${costs.slice(0, 3).map((c) => `${c.id} ${c.cost}`).join(', ')} (limit ${LIMIT})`);
    expect(costs[0].cost).toBeLessThan(LIMIT / 2);
  });
});

describe('validator / compiler / tracker enforce the budget', () => {
  it('rejects nested tag aggregations with an actionable message', () => {
    const v = validateChallenge(dqRules(base(), { op: 'lt', args: [nest(3), -1] }, 4));
    expect(v.ok).toBe(false);
    const e = v.issues.find((i) => /too expensive/.test(i.message))!;
    expect(e).toBeDefined();
    expect(e.path).toMatch(/^\$\.disqualify\[\d+\]\.when$/);
    expect(e.message).toMatch(/nested tag aggregations over "t" \(120 objects\) × "t" \(120 objects\)/);
    expect(e.message).toContain(`limit ${LIMIT}`);
    expect(e.hint).toMatch(/multiplies/);
  });

  it('applies to all expressions combined, not per expression', () => {
    const one = 3 + 120 * 9; // lt + tagSum(speed) over 120
    const fits = Math.floor((LIMIT - 10) / one);
    expect(validateChallenge(dqRules(base(), { op: 'lt', args: [nest(1), -1] }, fits)).ok).toBe(true);
    const spec = dqRules(base(), { op: 'lt', args: [nest(1), -1] }, fits);
    spec.metrics = { m: { label: 'm', expr: nest(1) } };
    const v = validateChallenge(spec);
    expect(v.ok).toBe(false);
  });

  it('difficulty patches that enlarge a tag are budgeted too', () => {
    const spec = dqRules(base(), { op: 'lt', args: [nest(1), -1] }, 1);
    spec.objects = spec.objects.slice(0, 2);
    spec.metrics = { a: { label: 'a', expr: nest(2) } };
    expect(validateChallenge(spec).ok).toBe(true);
    spec.difficultyLevels = [{ id: 'crowd', label: 'crowd', patch: { objects: base().objects } }];
    expect(validateChallenge(spec).ok).toBe(false);
  });

  it('compileExpression and createObjectiveTracker refuse over-budget programs (defence in depth)', () => {
    const spec = base();
    expect(compileExpression(nest(3), spec).ok).toBe(false);
    expect(compileExpression(nest(1), spec).ok).toBe(true);
    expect(() => createObjectiveTracker(dqRules(base(), { op: 'lt', args: [nest(2), -1] }, 1))).toThrow(/evaluation-cost budget/);
  });
});

describe('worst-case accepted challenge: measured per-step expression time', () => {
  beforeAll(() => initPhysics());

  const item = (x: Expr): Expr => ({ op: 'tagSum', tag: 't', args: [x] });
  const cnt = (x: Expr): Expr => ({ op: 'tagCount', tag: 't', args: [x] });
  const gt = (x: Expr): Expr => ({ op: 'gt', args: [x, 1e6] });
  const TEMPLATES: Record<string, Expr> = {
    speed: gt(item({ op: 'speed', ref: '$item' })),
    distanceToRegion: gt(item({ op: 'distanceToRegion', ref: '$item', region: 'rb' })),
    inRegion: gt(cnt({ op: 'inRegion', ref: '$item', region: 'rb' })),
    touchingMachine: gt(cnt({ op: 'touching', a: '$item', b: 'machine' })),
    contactForceTag: gt(item({ op: 'contactForce', a: '$item', b: 'tag:t' })),
    measureMinX: gt(item({ op: 'measure', name: 'minX' })),
    fractionMachine: gt(item({ op: 'fractionInRegion', ref: 'machine', region: 'rb' })),
    boundsMachine: gt(item({ op: 'bounds', ref: 'machine', side: 'width' })),
    brokenTag: gt(cnt({ op: 'broken', ref: 'tag:t' })),
    arithmetic: gt(item({ op: 'add', args: [{ op: 'mul', args: [2, 3] }, { op: 'sub', args: [1, 2] }] })),
    trackingLissajous: gt({ op: 'trackingError', ref: 'object:o3', path: { type: 'lissajous', center: { x: 0, y: 0 }, ax: 1, ay: 1, a: 4, b: 3 } }),
    pathCoverage: gt({ op: 'pathCoverage', ref: 'machine', tolerance: 0.01, bins: 256, path: { type: 'circle', center: { x: 0, y: 0 }, radius: 1 } }),
  };
  /** 40-part machine (the global part limit) so machine-iterating queries see their worst case. */
  const machine: Genome = {
    formatVersion: 1, id: 'm', gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'manual' },
    parts: Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, kind: 'plate' as const, x: (i % 10) * 0.13 - 0.6, y: Math.floor(i / 10) * 0.13 - 0.3, angle: 0, width: 0.12, height: 0.12, density: 100, friction: 0.8, restitution: 0, layer: 0 })),
    joints: Array.from({ length: 39 }, (_, i) => ({ id: `w${i}`, kind: 'weld' as const, a: { part: `p${i}` }, b: { part: `p${i + 1}` }, anchorA: { x: 0.065, y: 0 }, anchorB: { x: -0.065, y: 0 } })),
  };

  it(`stays ≈ 0.2 ms per step at the ${LIMIT}-unit limit for every expensive operator`, () => {
    const rows: string[] = [];
    let worst = 0;
    for (const [name, rule] of Object.entries(TEMPLATES)) {
      const spec = base();
      while (spec.disqualify.length < 16) {
        spec.disqualify.push({ id: `d${spec.disqualify.length}`, label: 'd', when: clone(rule) });
        if (challengeExprCost(spec).total > LIMIT) { spec.disqualify.pop(); break; }
      }
      const v = validateChallenge(spec);
      expect(v.ok).toBe(true);
      // one more rule of the same kind must be refused (when the 16-rule cap is not what stopped us)
      if (spec.disqualify.length < 16) {
        const over = clone(spec);
        over.disqualify.push({ id: 'over', label: 'over', when: clone(rule) });
        expect(validateChallenge(over).ok).toBe(false);
      }
      const sim = createSimulation(v.spec!, machine, { seed: 1 });
      const tracker = createObjectiveTracker(v.spec!);
      for (let i = 0; i < 15; i++) { sim.step(); tracker.onStep(sim.probe); }
      let best = Infinity;
      for (let rep = 0; rep < 5; rep++) {
        let t = 0;
        for (let i = 0; i < 15; i++) { sim.step(); const t0 = performance.now(); tracker.onStep(sim.probe); t += performance.now() - t0; }
        best = Math.min(best, t / 15);
      }
      sim.dispose();
      worst = Math.max(worst, best);
      rows.push(`${name} ${spec.disqualify.length}×=${challengeExprCost(v.spec!).total}u ${(best * 1000).toFixed(0)}µs`);
    }
    // eslint-disable-next-line no-console
    console.info(`[cost] worst accepted per-step expression time ${(worst * 1000).toFixed(0)} µs — ${rows.join(', ')}`);
    // ≈ 0.1–0.2 ms on an idle core; generous gate for the shared, loaded CI VM (a D1-style program costs seconds).
    expect(worst).toBeLessThan(0.6);
  }, 60_000);
});
