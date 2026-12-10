/**
 * Authoring kit shared by the transmission / civil / energy challenge files:
 * terse builders for expression nodes and recurring scene pieces. Everything
 * here returns plain JSON data — challenges stay pure data.
 */
import type { ChallengeSpec, Expr, ExprNode, MaterialSpec, MountSpec, ObjectSpec, ShapeSpec, Vec2, WorldJointSpec } from '../../../core';
import { normalizeChallenge, type ChallengeDraft } from '../../../challenge';

// ───────────────────────── expressions ─────────────────────────

const n = (op: string, args?: Expr[], params?: Record<string, unknown>): ExprNode =>
  (args ? { op, args, ...params } : { op, ...params });

export const add = (...a: Expr[]): ExprNode => n('add', a);
export const sub = (a: Expr, b: Expr): ExprNode => n('sub', [a, b]);
export const mul = (...a: Expr[]): ExprNode => n('mul', a);
export const div = (a: Expr, b: Expr, ifZero = 0): ExprNode => n('div', [a, b], ifZero ? { ifZero } : undefined);
export const neg = (a: Expr): ExprNode => n('neg', [a]);
export const abs = (a: Expr): ExprNode => n('abs', [a]);
export const min = (...a: Expr[]): ExprNode => n('min', a);
export const max = (...a: Expr[]): ExprNode => n('max', a);
export const clamp = (x: Expr, lo: Expr, hi: Expr): ExprNode => n('clamp', [x, lo, hi]);
export const sqrt = (a: Expr): ExprNode => n('sqrt', [a]);
export const pow = (a: Expr, b: Expr): ExprNode => n('pow', [a, b]);
export const sign = (a: Expr): ExprNode => n('sign', [a]);
export const hypot = (a: Expr, b: Expr): ExprNode => n('hypot', [a, b]);
export const num = (b: Expr): ExprNode => n('num', [b]);

export const lt = (a: Expr, b: Expr): ExprNode => n('lt', [a, b]);
export const le = (a: Expr, b: Expr): ExprNode => n('le', [a, b]);
export const gt = (a: Expr, b: Expr): ExprNode => n('gt', [a, b]);
export const ge = (a: Expr, b: Expr): ExprNode => n('ge', [a, b]);
export const between = (x: Expr, lo: Expr, hi: Expr): ExprNode => n('between', [x, lo, hi]);
export const and = (...a: Expr[]): ExprNode => n('and', a);
export const or = (...a: Expr[]): ExprNode => n('or', a);
export const not = (a: Expr): ExprNode => n('not', [a]);
export const iff = (c: Expr, t: Expr, e: Expr): ExprNode => n('if', [c, t, e]);

export const time = (): ExprNode => n('time');
export const cnst = (name: string): ExprNode => n('const', undefined, { name });
export const posX = (ref: string): ExprNode => n('posX', undefined, { ref });
export const posY = (ref: string): ExprNode => n('posY', undefined, { ref });
export const angle = (ref: string): ExprNode => n('angle', undefined, { ref });
export const velX = (ref: string): ExprNode => n('velX', undefined, { ref });
export const velY = (ref: string): ExprNode => n('velY', undefined, { ref });
export const speed = (ref: string): ExprNode => n('speed', undefined, { ref });
export const omega = (ref: string): ExprNode => n('omega', undefined, { ref });
export const massOf = (ref: string): ExprNode => n('mass', undefined, { ref });
export const bounds = (ref: string, side: 'minX' | 'minY' | 'maxX' | 'maxY'): ExprNode => n('bounds', undefined, { ref, side });
export const inRegion = (ref: string, region: string): ExprNode => n('inRegion', undefined, { ref, region });
export const fractionInRegion = (ref: string, region: string): ExprNode => n('fractionInRegion', undefined, { ref, region });
export const distanceToRegion = (ref: string, region: string): ExprNode => n('distanceToRegion', undefined, { ref, region });
export const touching = (a: string, b: string): ExprNode => n('touching', undefined, { a, b });
export const contactForce = (a: string, b: string): ExprNode => n('contactForce', undefined, { a, b });
export const jp = (joint: string): ExprNode => n('jointPosition', undefined, { joint });
export const js = (joint: string): ExprNode => n('jointSpeed', undefined, { joint });
export const broken = (ref: string): ExprNode => n('broken', undefined, { ref });
export const m = (name: string): ExprNode => n('measure', undefined, { name });

export const final = (a: Expr): ExprNode => n('final', [a]);
export const initial = (a: Expr): ExprNode => n('initial', [a]);
export const delta = (a: Expr): ExprNode => n('delta', [a]);
export const maxOver = (a: Expr): ExprNode => n('maxOver', [a]);
export const minOver = (a: Expr): ExprNode => n('minOver', [a]);
export const meanOver = (a: Expr): ExprNode => n('meanOver', [a]);
export const integral = (a: Expr): ExprNode => n('integral', [a]);
export const rms = (a: Expr): ExprNode => n('rms', [a]);
export const variance = (a: Expr): ExprNode => n('variance', [a]);
export const std = (a: Expr): ExprNode => n('std', [a]);
export const valueAt = (t: number, a: Expr): ExprNode => n('valueAt', [a], { t });
export const timeWhere = (c: Expr): ExprNode => n('timeWhere', [c]);
export const fractionWhere = (c: Expr): ExprNode => n('fractionWhere', [c]);
export const firstTime = (c: Expr, never?: number): ExprNode => n('firstTime', [c], never !== undefined ? { never } : undefined);
export const lastTime = (c: Expr): ExprNode => n('lastTime', [c]);
export const heldFor = (seconds: number, c: Expr): ExprNode => n('heldFor', [c], { seconds });
export const longestStreak = (c: Expr): ExprNode => n('longestStreak', [c]);
export const eventCount = (c: Expr): ExprNode => n('eventCount', [c]);
export const ever = (c: Expr): ExprNode => n('ever', [c]);
export const always = (c: Expr): ExprNode => n('always', [c]);
export const sequence = (...c: Expr[]): ExprNode => n('sequence', c);
export const pathLength = (ref: string): ExprNode => n('pathLength', undefined, { ref });
export const tagCount = (tag: string, c?: Expr): ExprNode => n('tagCount', c ? [c] : [], { tag });
export const tagSum = (tag: string, a: Expr): ExprNode => n('tagSum', [a], { tag });
export const tagMean = (tag: string, a: Expr): ExprNode => n('tagMean', [a], { tag });
export const tagMin = (tag: string, a: Expr): ExprNode => n('tagMin', [a], { tag });
export const tagMax = (tag: string, a: Expr): ExprNode => n('tagMax', [a], { tag });
export const tagAll = (tag: string, c: Expr): ExprNode => n('tagAll', [c], { tag });
export const tagAny = (tag: string, c: Expr): ExprNode => n('tagAny', [c], { tag });

/** Machine extents leave the given box (world coordinates). */
export function machineOutside(minX: number, minY: number, maxX: number, maxY: number): ExprNode {
  return or(lt(m('minX'), minX), lt(m('minY'), minY), gt(m('maxX'), maxX), gt(m('maxY'), maxY));
}

// ───────────────────────── scene pieces ─────────────────────────

export const MATERIALS: Record<string, MaterialSpec> = {
  ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
  concrete: { friction: 0.8, restitution: 0.05, density: 2400, color: '#9a9a96' },
  steel: { friction: 0.4, restitution: 0.1, density: 7800, color: '#8d99a6' },
  brass: { friction: 0.3, restitution: 0.05, density: 8500, color: '#c9a24a' },
  wood: { friction: 0.6, restitution: 0.2, density: 600, color: '#b0814f' },
  rubber: { friction: 1.2, restitution: 0.3, density: 900, color: '#2f2f33' },
  cargo: { friction: 0.6, restitution: 0.1, density: 300, color: '#d9a441' },
  glass: { friction: 0.4, restitution: 0.1, density: 2500, color: '#a8d8e8' },
};

/** Pick named materials from the standard table. */
export function mats(...names: string[]): Record<string, MaterialSpec> {
  const out: Record<string, MaterialSpec> = {};
  for (const k of names) out[k] = { ...MATERIALS[k] };
  return out;
}

export const box = (width: number, height: number): ShapeSpec => ({ type: 'box', width, height });
export const circle = (radius: number): ShapeSpec => ({ type: 'circle', radius });
export const pose = (x: number, y: number, a = 0) => ({ x, y, angle: a });
export const v = (x: number, y: number): Vec2 => ({ x, y });

/** Every part kind / joint kind / controller kind. */
export const ALL_PARTS = ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'] as const;
export const STRUCT_PARTS = ['beam', 'plate', 'polygon'] as const;

/** Fill the common boilerplate and normalise a compact draft into a full spec. */
export function define(draft: ChallengeDraft): ChallengeSpec {
  return normalizeChallenge({ formatVersion: 1, author: 'Invention Machine', license: 'CC0-1.0', ...draft });
}

// ───────────────────────── transmission rigs ─────────────────────────


export interface ShaftOptions {
  /** Joint id; the disc object is `${id}-disc`, mounts `${id}-hub` (weld) and `${id}-pin` (revolute/distance). */
  id: string;
  x: number; y: number;
  radius?: number;
  mass?: number;
  /** Crank-pin radius (omit for no pin mount). */
  pin?: number;
  /** Crank-pin angle on the disc (rad, default 0 = +x). */
  pinAngle?: number;
  drive?: WorldJointSpec['drive'];
  load?: WorldJointSpec['load'];
  label?: string;
  /** Does the disc itself collide with machine parts? Default false (machines attach via the hub). */
  collides?: boolean;
  /** Extra collision shapes on the disc (spokes, star wheels). */
  extraShapes?: ObjectSpec['shapes'];
  hubCapacity?: number;
}

/** A disc on a ground revolute joint (an input or output shaft) with hub and pin mounts. */
export function shaft(o: ShaftOptions): { objects: ObjectSpec[]; joints: WorldJointSpec[]; mounts: MountSpec[] } {
  const disc = `${o.id}-disc`;
  const objects: ObjectSpec[] = [{
    id: disc, label: o.label ?? `${o.id} shaft`, body: 'dynamic', material: 'steel', mass: o.mass ?? 2,
    shapes: [{ type: 'circle', radius: o.radius ?? 0.12 }, ...(o.extraShapes ?? [])], pose: { x: o.x, y: o.y, angle: 0 },
    ...(o.collides ? {} : { collidesWithMachine: false, sensor: true }),
  }];
  const joints: WorldJointSpec[] = [{
    id: o.id, kind: 'revolute', a: 'ground', b: disc, anchorA: { x: o.x, y: o.y }, anchorB: { x: 0, y: 0 },
    ...(o.drive ? { drive: o.drive } : {}), ...(o.load ? { load: o.load } : {}),
  }];
  const mounts: MountSpec[] = [{ id: `${o.id}-hub`, label: `${o.label ?? o.id} hub`, on: disc, position: { x: 0, y: 0 }, allowedJoints: ['weld'], capacity: o.hubCapacity ?? 2 }];
  if (o.pin) mounts.push({ id: `${o.id}-pin`, label: `${o.label ?? o.id} crank pin`, on: disc, position: { x: +(o.pin * Math.cos(o.pinAngle ?? 0)).toFixed(4), y: +(o.pin * Math.sin(o.pinAngle ?? 0)).toFixed(4) }, allowedJoints: ['revolute', 'distance'], capacity: 2 });
  return { objects, joints, mounts };
}

/** Merge several rig pieces. */
export function rig(...parts: { objects?: ObjectSpec[]; joints?: WorldJointSpec[]; mounts?: MountSpec[] }[]) {
  return {
    objects: parts.flatMap((p) => p.objects ?? []),
    joints: parts.flatMap((p) => p.joints ?? []),
    mounts: parts.flatMap((p) => p.mounts ?? []),
  };
}

/** Build rules for passive transmissions: no motors, sensors, controllers. */
export function passiveBuild(b: {
  spawn: { x: number; y: number; angle: number }; envelope: { min: Vec2; max: Vec2 };
  parts?: string[]; joints?: string[]; gears?: boolean; maxParts?: number; maxJoints?: number; maxMass?: number;
  maxSprings?: number; maxSpringStiffness?: number; maxMaterialArea?: number;
}) {
  return {
    spawn: b.spawn, envelope: b.envelope,
    allowedParts: (b.parts ?? ['beam', 'plate', 'wheel', 'cam', 'polygon']) as never[],
    allowedJoints: (b.joints ?? ['revolute', 'weld', 'distance']) as never[],
    allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: !!b.gears,
    limits: {
      maxParts: b.maxParts ?? 10, maxJoints: b.maxJoints ?? 14, maxMass: b.maxMass ?? 30,
      maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0,
      ...(b.maxSprings !== undefined ? { maxSprings: b.maxSprings } : {}),
      ...(b.maxSpringStiffness !== undefined ? { maxSpringStiffness: b.maxSpringStiffness } : {}),
      ...(b.maxMaterialArea !== undefined ? { maxMaterialArea: b.maxMaterialArea } : {}),
    },
  };
}
