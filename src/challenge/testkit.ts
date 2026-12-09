/**
 * TEST-ONLY helpers (not exported from the barrel): a scripted fake WorldProbe
 * and a fixture challenge used by the expression/tracker tests.
 */
import type { ChallengeSpec, Kinematics, MachineMeasure, WorldProbe } from '../core';
import { normalizeChallenge } from './normalize';

export class FakeProbe implements WorldProbe {
  time = 0;
  dt = 1 / 60;
  kin = new Map<string, Kinematics>();
  masses = new Map<string, number>();
  boxes = new Map<string, [number, number, number, number]>();
  regions = new Map<string, boolean>();
  fractions = new Map<string, number>();
  touches = new Set<string>();
  forces = new Map<string, number>();
  joints = new Map<string, { pos: number; speed: number }>();
  brokenSet = new Set<string>();
  measures = new Map<MachineMeasure, number>();
  tags = new Map<string, string[]>();
  calls = 0;

  setKin(ref: string, k: Partial<Kinematics>): this {
    this.kin.set(ref, { x: 0, y: 0, angle: 0, vx: 0, vy: 0, omega: 0, ...this.kin.get(ref), ...k });
    return this;
  }
  setIn(ref: string, region: string, v: boolean): this { this.regions.set(`${ref}|${region}`, v); return this; }
  setTouch(a: string, b: string, v: boolean): this {
    const k1 = `${a}|${b}`, k2 = `${b}|${a}`;
    if (v) { this.touches.add(k1); this.touches.add(k2); } else { this.touches.delete(k1); this.touches.delete(k2); }
    return this;
  }
  setMeasure(m: MachineMeasure, v: number): this { this.measures.set(m, v); return this; }

  objectsWithTag(tag: string): string[] { return this.tags.get(tag) ?? []; }
  kinematics(ref: string): Kinematics | null { this.calls++; return this.kin.get(ref) ?? null; }
  mass(ref: string): number { return this.masses.get(ref) ?? 0; }
  bounds(ref: string): [number, number, number, number] | null { return this.boxes.get(ref) ?? null; }
  inRegion(ref: string, regionId: string): boolean { return this.regions.get(`${ref}|${regionId}`) ?? false; }
  fractionInRegion(ref: string, regionId: string): number { return this.fractions.get(`${ref}|${regionId}`) ?? 0; }
  touching(a: string, b: string): boolean { return this.touches.has(`${a}|${b}`); }
  contactForce(a: string, b: string): number { return this.forces.get(`${a}|${b}`) ?? this.forces.get(`${b}|${a}`) ?? 0; }
  jointPosition(id: string): number { return this.joints.get(id)?.pos ?? 0; }
  jointSpeed(id: string): number { return this.joints.get(id)?.speed ?? 0; }
  broken(ref: string): boolean { return this.brokenSet.has(ref); }
  measure(name: MachineMeasure): number { return this.measures.get(name) ?? 0; }
}

/** Fixture challenge with objects, tags, regions, joints and mounts to reference. */
export function fixtureSpec(extra: Partial<ChallengeSpec> = {}): ChallengeSpec {
  return normalizeChallenge({
    id: 'fixture',
    title: 'Fixture',
    world: { bounds: { min: { x: -20, y: -10 }, max: { x: 40, y: 30 } }, gravity: { x: 0, y: -9.81 } },
    terrain: [{ id: 'floor', shape: { type: 'box', width: 60, height: 1 }, pose: { x: 10, y: -0.5, angle: 0 }, material: 'ground' }],
    objects: [
      { id: 'crate', body: 'dynamic', shapes: [{ type: 'box', width: 1, height: 1 }], pose: { x: 3, y: 0.5, angle: 0 }, material: 'cargo', tags: ['cargo'] },
      { id: 'ball', body: 'dynamic', shapes: [{ type: 'circle', radius: 0.3 }], pose: { x: 5, y: 0.3, angle: 0 }, material: 'rubber', tags: ['cargo', 'round'] },
      { id: 'egg', body: 'dynamic', shapes: [{ type: 'circle', radius: 0.1 }], pose: { x: 6, y: 0.1, angle: 0 }, material: 'cargo', fragile: { maxImpulse: 5 } },
      { id: 'door', body: 'dynamic', shapes: [{ type: 'box', width: 0.1, height: 2 }], pose: { x: 8, y: 1, angle: 0 }, material: 'wood' },
    ],
    joints: [{ id: 'hinge', kind: 'revolute', a: 'ground', b: 'door', anchorA: { x: 8, y: 2 }, anchorB: { x: 0, y: 1 } }],
    regions: [
      { id: 'goal', role: 'target', shape: { type: 'box', width: 2, height: 2 }, pose: { x: 10, y: 1, angle: 0 } },
      { id: 'zone', role: 'info', shape: { type: 'circle', radius: 1 }, pose: { x: 0, y: 5, angle: 0 } },
    ],
    mounts: [{ id: 'anchor', on: 'ground', position: { x: 0, y: 0 } }],
    objectives: [{ id: 'x', label: 'x', expr: { op: 'posX', ref: 'machine' }, goal: 'maximize', weight: 1, normalize: { worst: 0, best: 10 } }],
    ...extra,
  } as never);
}
