/**
 * Small expression / spec builders shared by the dexterity challenges.
 * Pure data helpers: every function returns plain JSON.
 */
import type { BuildSpec, Expr, MaterialSpec } from '../../../core';

export const MATS: Record<string, MaterialSpec> = {
  ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
  concrete: { friction: 0.8, restitution: 0.05, density: 2400, color: '#9a9a96' },
  wood: { friction: 0.6, restitution: 0.15, density: 600, color: '#b0814f' },
  steel: { friction: 0.4, restitution: 0.1, density: 7800, color: '#8d99a6' },
  cargo: { friction: 0.6, restitution: 0.1, density: 300, color: '#d9a441' },
  rubber: { friction: 1.1, restitution: 0.3, density: 900, color: '#2f2f33' },
};

export const pick = (names: string[]): Record<string, MaterialSpec> =>
  Object.fromEntries(names.map((n) => [n, MATS[n]]));

export const ALL_PARTS: BuildSpec['allowedParts'] = ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'];
export const ALL_JOINTS: BuildSpec['allowedJoints'] = ['revolute', 'prismatic', 'weld', 'spring', 'distance'];
export const ALL_CONTROLLERS: BuildSpec['allowedControllers'] = ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'];

export const obj = (id: string): string => `object:${id}`;
export const posX = (id: string): Expr => ({ op: 'posX', ref: obj(id) });
export const posY = (id: string): Expr => ({ op: 'posY', ref: obj(id) });
export const speed = (id: string): Expr => ({ op: 'speed', ref: obj(id) });
export const inRegion = (id: string, region: string): Expr => ({ op: 'inRegion', ref: obj(id), region });
export const distTo = (id: string, region: string): Expr => ({ op: 'distanceToRegion', ref: obj(id), region });
export const slow = (id: string, v: number): Expr => ({ op: 'lt', args: [speed(id), v] });
export const and = (...args: Expr[]): Expr => ({ op: 'and', args });
export const or = (...args: Expr[]): Expr => ({ op: 'or', args });
export const not = (a: Expr): Expr => ({ op: 'not', args: [a] });
export const num = (a: Expr): Expr => ({ op: 'num', args: [a] });
export const touching = (a: string, b: string): Expr => ({ op: 'touching', a, b });
export const broken = (id: string): Expr => ({ op: 'broken', ref: obj(id) });

/** True when the object's centre has left the box [x0,x1]×[y0,y1]. */
export const outside = (id: string, x0: number, x1: number, y0: number, y1: number): Expr => or(
  { op: 'not', args: [{ op: 'between', args: [posX(id), x0, x1] }] },
  { op: 'not', args: [{ op: 'between', args: [posY(id), y0, y1] }] },
);

/** True when any machine part left the box (uses machine bounds). */
export const machineOutside = (x0: number, x1: number, y0: number, y1: number): Expr => or(
  { op: 'lt', args: [{ op: 'measure', name: 'minX' }, x0] },
  { op: 'gt', args: [{ op: 'measure', name: 'maxX' }, x1] },
  { op: 'lt', args: [{ op: 'measure', name: 'minY' }, y0] },
  { op: 'gt', args: [{ op: 'measure', name: 'maxY' }, y1] },
);
