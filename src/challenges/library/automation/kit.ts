/**
 * Tiny authoring helpers shared by the automation and precision libraries.
 * Everything here returns plain JSON data (expressions, materials, build
 * fragments) — challenges stay pure, declarative specs.
 */
import type { BuildSpec, Expr, MaterialSpec } from '../../../core';

export const AUTHOR = { author: 'Invention Machine', license: 'CC0-1.0' } as const;

// ─── expression builders ───
type P = Record<string, unknown>;
/** Operator node with sub-expression args. */
export const op = (name: string, ...args: Expr[]): Expr => ({ op: name, args });
/** Operator node with params (and optional args). */
export const opp = (name: string, params: P, ...args: Expr[]): Expr => (args.length ? { op: name, ...params, args } : { op: name, ...params });

export const add = (...a: Expr[]) => op('add', ...a);
export const sub = (a: Expr, b: Expr) => op('sub', a, b);
export const mul = (...a: Expr[]) => op('mul', ...a);
export const div = (a: Expr, b: Expr) => op('div', a, b);
export const abs = (a: Expr) => op('abs', a);
export const min = (...a: Expr[]) => op('min', ...a);
export const max = (...a: Expr[]) => op('max', ...a);
export const clamp = (x: Expr, lo: Expr, hi: Expr) => op('clamp', x, lo, hi);
export const mod = (a: Expr, b: Expr) => op('mod', a, b);
export const sqrt = (a: Expr) => op('sqrt', a);
export const num = (b: Expr) => op('num', b);
export const iff = (c: Expr, a: Expr, b: Expr) => op('if', c, a, b);
export const lt = (a: Expr, b: Expr) => op('lt', a, b);
export const gt = (a: Expr, b: Expr) => op('gt', a, b);
export const ge = (a: Expr, b: Expr) => op('ge', a, b);
export const le = (a: Expr, b: Expr) => op('le', a, b);
export const and = (...a: Expr[]) => op('and', ...a);
export const or = (...a: Expr[]) => op('or', ...a);
export const not = (a: Expr) => op('not', a);
export const eq = (a: Expr, b: Expr, tol = 0.01) => opp('eq', { tol }, a, b);
export const between = (x: Expr, lo: Expr, hi: Expr) => op('between', x, lo, hi);

export const time: Expr = { op: 'time' };
export const PI: Expr = { op: 'const', name: 'pi' };
export const posX = (ref: string) => opp('posX', { ref });
export const posY = (ref: string) => opp('posY', { ref });
export const angle = (ref: string) => opp('angle', { ref });
export const velX = (ref: string) => opp('velX', { ref });
export const velY = (ref: string) => opp('velY', { ref });
export const speed = (ref: string) => opp('speed', { ref });
export const omega = (ref: string) => opp('omega', { ref });
export const measure = (name: string) => opp('measure', { name });
export const dist = (a: string, b: string) => opp('distance', { a, b });
export const inRegion = (ref: string, region: string) => opp('inRegion', { ref, region });
export const distToRegion = (ref: string, region: string) => opp('distanceToRegion', { ref, region });
export const touching = (a: string, b: string) => opp('touching', { a, b });
export const contactForce = (a: string, b: string) => opp('contactForce', { a, b });
export const jointPos = (joint: string) => opp('jointPosition', { joint });
export const jointSpeed = (joint: string) => opp('jointSpeed', { joint });
export const broken = (ref: string) => opp('broken', { ref });
export const tagCount = (tag: string, cond?: Expr) => (cond === undefined ? opp('tagCount', { tag }) : opp('tagCount', { tag }, cond));
export const tagAll = (tag: string, cond: Expr) => opp('tagAll', { tag }, cond);
export const tagAny = (tag: string, cond: Expr) => opp('tagAny', { tag }, cond);
export const tagMean = (tag: string, e: Expr) => opp('tagMean', { tag }, e);
export const tagMax = (tag: string, e: Expr) => opp('tagMax', { tag }, e);
export const tagMin = (tag: string, e: Expr) => opp('tagMin', { tag }, e);

// temporal
export const rms = (e: Expr) => op('rms', e);
export const meanOver = (e: Expr) => op('meanOver', e);
export const maxOver = (e: Expr) => op('maxOver', e);
export const minOver = (e: Expr) => op('minOver', e);
export const stdOver = (e: Expr) => op('std', e);
export const delta = (e: Expr) => op('delta', e);
export const integral = (e: Expr) => op('integral', e);
export const ever = (c: Expr) => op('ever', c);
export const always = (c: Expr) => op('always', c);
export const timeWhere = (c: Expr) => op('timeWhere', c);
export const fractionWhere = (c: Expr) => op('fractionWhere', c);
export const longestStreak = (c: Expr) => op('longestStreak', c);
export const eventCount = (c: Expr) => op('eventCount', c);
export const heldFor = (seconds: number, c: Expr) => opp('heldFor', { seconds }, c);
export const firstTime = (c: Expr, never?: number) => opp('firstTime', never === undefined ? {} : { never }, c);
export const pathLength = (ref: string) => opp('pathLength', { ref });

/** |wrap(a − target)| into [0, period/2]: angular error modulo a symmetry period (e.g. π for a bar, 2π for a wedge). */
export const angleErr = (a: Expr, target: number, period: number): Expr =>
  abs(sub(mod(add(sub(a, target), period / 2), period), period / 2));

/** Body leaves a box (disqualification helper). */
export const outside = (ref: string, minX: number, minY: number, maxX: number, maxY: number): Expr =>
  or(lt(posX(ref), minX), gt(posX(ref), maxX), lt(posY(ref), minY), gt(posY(ref), maxY));

/** Machine left a box (bounds of all its parts). */
export const machineOutside = (minX: number, minY: number, maxX: number, maxY: number): Expr =>
  or(lt(measure('minX'), minX), gt(measure('maxX'), maxX), lt(measure('minY'), minY), gt(measure('maxY'), maxY));

// ─── materials ───
export const MAT = {
  ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
  concrete: { friction: 0.8, restitution: 0.05, density: 2400, color: '#9a9a96' },
  steel: { friction: 0.4, restitution: 0.1, density: 7800, color: '#8d99a6' },
  wood: { friction: 0.5, restitution: 0.15, density: 600, color: '#b08a5a' },
  rubber: { friction: 1.0, restitution: 0.3, density: 900, color: '#2f2f33' },
  cargo: { friction: 0.6, restitution: 0.1, density: 300, color: '#d9a441' },
  belt: { friction: 1.2, restitution: 0.02, density: 1000, color: '#3b3f46' },
  plastic: { friction: 0.35, restitution: 0.2, density: 900, color: '#e0e4ea' },
} satisfies Record<string, MaterialSpec>;

export const ALL_PARTS: BuildSpec['allowedParts'] = ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'];
export const ALL_JOINTS: BuildSpec['allowedJoints'] = ['revolute', 'prismatic', 'weld', 'spring', 'distance'];
export const ALL_CONTROLLERS: BuildSpec['allowedControllers'] = ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'];
export const OPEN_LOOP: BuildSpec['allowedControllers'] = ['constant', 'oscillator', 'sequence'];
