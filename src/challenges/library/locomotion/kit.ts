/**
 * Small authoring kit shared by the locomotion / robotics / experimental
 * challenge files: expression builders, terrain builders and common scoring
 * pieces. Pure data helpers — everything returned is plain JSON.
 */
import type { ChallengeSpec, ExprNode, Expr, TerrainSpec, PartKind, JointKind, ControllerKind } from '../../../core';
import { normalizeChallenge, type ChallengeDraft } from '../../../challenge';

export type { Expr, ExprNode, TerrainSpec, ObjectSpec, WorldJointSpec, EventSpec } from '../../../core';

export const ALL_PARTS: PartKind[] = ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'];
/** No round parts at all: nothing that can act as a wheel. */
export const NO_WHEEL_PARTS: PartKind[] = ['beam', 'plate', 'polygon'];
export const ALL_JOINTS: JointKind[] = ['revolute', 'prismatic', 'weld', 'spring', 'distance'];
export const ALL_CONTROLLERS: ControllerKind[] = ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'];
export const OPEN_LOOP_CONTROLLERS: ControllerKind[] = ['constant', 'oscillator', 'sequence'];

// ───────────────────────────── expressions ─────────────────────────────
export const M = (name: string): ExprNode => ({ op: 'measure', name });
export const op = (o: string, ...args: Expr[]): ExprNode => ({ op: o, args });
export const add = (...a: Expr[]) => op('add', ...a);
export const sub = (a: Expr, b: Expr) => op('sub', a, b);
export const mul = (...a: Expr[]) => op('mul', ...a);
export const div = (a: Expr, b: Expr) => op('div', a, b);
export const min = (...a: Expr[]) => op('min', ...a);
export const max = (...a: Expr[]) => op('max', ...a);
export const clamp = (x: Expr, lo: Expr, hi: Expr) => op('clamp', x, lo, hi);
export const lt = (a: Expr, b: Expr) => op('lt', a, b);
export const le = (a: Expr, b: Expr) => op('le', a, b);
export const gt = (a: Expr, b: Expr) => op('gt', a, b);
export const ge = (a: Expr, b: Expr) => op('ge', a, b);
export const and = (...a: Expr[]) => op('and', ...a);
export const or = (...a: Expr[]) => op('or', ...a);
export const not = (a: Expr) => op('not', a);
export const iff = (c: Expr, a: Expr, b: Expr) => op('if', c, a, b);
export const num = (c: Expr) => op('num', c);
export const delta = (a: Expr) => op('delta', a);
export const initial = (a: Expr) => op('initial', a);
export const final = (a: Expr) => op('final', a);
export const maxOver = (a: Expr) => op('maxOver', a);
export const minOver = (a: Expr) => op('minOver', a);
export const meanOver = (a: Expr) => op('meanOver', a);
export const ever = (a: Expr) => op('ever', a);
export const always = (a: Expr) => op('always', a);
export const timeWhere = (a: Expr) => op('timeWhere', a);
export const fractionWhere = (a: Expr) => op('fractionWhere', a);
export const longestStreak = (a: Expr) => op('longestStreak', a);
export const heldFor = (seconds: number, a: Expr): ExprNode => ({ op: 'heldFor', seconds, args: [a] });
export const valueAt = (t: number, a: Expr): ExprNode => ({ op: 'valueAt', t, args: [a] });
export const time: ExprNode = { op: 'time' };
export const C = (name: string): ExprNode => ({ op: 'const', name });
export const posX = (ref: string): ExprNode => ({ op: 'posX', ref });
export const posY = (ref: string): ExprNode => ({ op: 'posY', ref });
export const inRegion = (ref: string, region: string): ExprNode => ({ op: 'inRegion', ref, region });
export const touching = (a: string, b: string): ExprNode => ({ op: 'touching', a, b });

/** Advance of the WHOLE machine: the smaller of rear-point and COM advance (anti-fling). */
export const progress: ExprNode = min(delta(M('minX')), delta(M('comX')));
/** Height gained by the whole machine: smaller of lowest-point and COM rise. */
export const climb: ExprNode = min(delta(M('minY')), delta(M('comY')));

/** Disqualify: machine left the world (with a margin) or fell below `floorY`. */
export function leftWorld(floorY?: number): { id: string; label: string; when: Expr } {
  return {
    id: 'out-of-bounds', label: 'Machine left the world',
    when: or(
      lt(M('minY'), floorY ?? add(C('boundsMinY'), 0.5)),
      lt(M('minX'), add(C('boundsMinX'), 0.5)),
      gt(M('maxX'), sub(C('boundsMaxX'), 0.5)),
      gt(M('maxY'), sub(C('boundsMaxY'), 0.5)),
    ),
  };
}
/** Disqualify: the whole machine is higher than `y` (launched itself). */
export function launched(y: number): { id: string; label: string; when: Expr } {
  return { id: 'launched', label: `Launched into the air (lowest point above ${y} m)`, when: gt(M('minY'), y) };
}

// ───────────────────────────── terrain ─────────────────────────────
/** Solid box whose top surface is at `top`, spanning x0..x1. */
export function slab(id: string, x0: number, x1: number, top = 0, depth = 1, material = 'ground'): TerrainSpec {
  return { id, shape: { type: 'box', width: x1 - x0, height: depth }, pose: { x: (x0 + x1) / 2, y: top - depth / 2, angle: 0 }, material };
}
/** Deterministic hash noise in [0,1) (no runtime randomness: data must be reproducible). */
export function hash01(i: number, seed = 0): number {
  const s = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
export const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Compact authoring: fill defaults and return a full ChallengeSpec. */
export function spec(draft: ChallengeDraft): ChallengeSpec {
  return normalizeChallenge({ author: 'Invention Machine', license: 'CC0-1.0', ...draft });
}

/**
 * Progress that stops counting once the machine drops below `floorY`
 * (fell into a pit): the smaller of the whole-machine progress and the best
 * rear-point advance achieved while still above the floor level.
 */
export function progressAbove(floorY: number): ExprNode {
  return min(progress, sub(maxOver(iff(gt(M('minY'), floorY), M('minX'), -1000)), initial(M('minX'))));
}

/** Tall wall that stops fast machines at the far end instead of letting them leave the world. */
export function endWall(x: number, base = 0, material = 'ground'): TerrainSpec {
  return { id: 'end-wall', label: 'End wall', shape: { type: 'box', width: 1, height: 8 }, pose: { x: x + 0.5, y: base + 4, angle: 0 }, material };
}
export const between = (x: Expr, lo: Expr, hi: Expr) => op('between', x, lo, hi);
/** Scale a 0..1 bonus by the fraction of `dist` metres covered, so standing still earns nothing. */
export const gated = (bonus: Expr, dist: number, prog: Expr = progress) => mul(bonus, clamp(div(prog, dist), 0, 1));
