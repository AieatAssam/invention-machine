import { describe, expect, it } from 'vitest';
import { CONTROLLER_KINDS, JOINT_KINDS, PART_KINDS, Rng } from '../core';
import type { Genome, PartGene } from '../core';
import {
  COMPONENT_LIBRARY, MODULE_KINDS, attachmentPoints, canonicalize, createEmptyGenome, genomeBounds, genomeComplexity,
  genomeMass, genomeMaterialArea, genomeOps, partAABB, partArea, partInertia, partMass, partOutline, pointPartDistance,
  polygonSignedArea, validate,
} from './index';
import { openContext } from './testkit';

const base = { x: 1, y: 2, angle: 0.3, density: 100, friction: 0.5, restitution: 0.1, layer: 0 };
const samples: PartGene[] = [
  { ...base, id: 'b', kind: 'beam', length: 2, thickness: 0.1 },
  { ...base, id: 'p', kind: 'plate', width: 1, height: 0.5 },
  { ...base, id: 'w', kind: 'wheel', radius: 0.5 },
  { ...base, id: 'g', kind: 'gear', radius: 0.4, teeth: 30 },
  { ...base, id: 'c', kind: 'cam', baseRadius: 0.3, lobeRadius: 0.15, eccentricity: 0.25 },
  { ...base, id: 'k', kind: 'weight', radius: 0.2 },
  { ...base, id: 'y', kind: 'polygon', vertices: [{ x: -0.5, y: -0.5 }, { x: 0.5, y: -0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: 0.5 }] },
];

describe('geometry helpers', () => {
  it('areas, masses and inertias are correct and positive', () => {
    expect(partArea(samples[0])).toBeCloseTo(0.2);
    expect(partArea(samples[1])).toBeCloseTo(0.5);
    expect(partArea(samples[2])).toBeCloseTo(Math.PI * 0.25);
    expect(partArea(samples[6])).toBeCloseTo(1);
    expect(partMass(samples[1])).toBeCloseTo(50);
    expect(partInertia(samples[2])).toBeCloseTo((100 * Math.PI * 0.25 * 0.25) / 2);
    expect(partInertia(samples[6])).toBeCloseTo((100 * (1 + 1)) / 12);
    const cam = samples[4];
    expect(partArea(cam)).toBeGreaterThan(Math.PI * 0.09);
    expect(partArea(cam)).toBeLessThan(Math.PI * (0.09 + 0.0225));
    for (const p of samples) { expect(partArea(p)).toBeGreaterThan(0); expect(partInertia(p)).toBeGreaterThan(0); }
  });

  it('outlines are CCW and attachment points lie inside the outline', () => {
    for (const p of samples) {
      const o = partOutline(p);
      expect(o.length).toBeGreaterThanOrEqual(3);
      expect(polygonSignedArea(o)).toBeGreaterThan(0);
      const aps = attachmentPoints(p);
      expect(aps.length).toBeGreaterThanOrEqual(3);
      expect(new Set(aps.map((a) => a.name)).size).toBe(aps.length);
      for (const a of aps) expect(pointPartDistance(p, a)).toBeLessThanOrEqual(1e-9);
    }
  });

  it('AABBs include the pose and genome totals add up', () => {
    const g: Genome = { ...createEmptyGenome('t'), parts: samples };
    const bb = genomeBounds(g);
    for (const p of samples) {
      const b = partAABB(p);
      expect(b.min.x).toBeGreaterThanOrEqual(bb.min.x); expect(b.max.y).toBeLessThanOrEqual(bb.max.y);
      expect(b.min.x).toBeLessThan(p.x); expect(b.max.x).toBeGreaterThan(p.x);
    }
    expect(genomeMass(g)).toBeCloseTo(samples.reduce((s, p) => s + partMass(p), 0));
    expect(genomeMaterialArea(g)).toBeCloseTo(samples.reduce((s, p) => s + partArea(p), 0));
    expect(genomeComplexity(g)).toBe(samples.length);
  });

  it('component library covers every kind with sane parameter definitions', () => {
    for (const k of PART_KINDS) expect(COMPONENT_LIBRARY.parts[k].label).toBeTruthy();
    for (const k of JOINT_KINDS) expect(COMPONENT_LIBRARY.joints[k].label).toBeTruthy();
    for (const k of CONTROLLER_KINDS) expect(COMPONENT_LIBRARY.controllers[k].label).toBeTruthy();
    for (const k of ['contact', 'distance', 'jointAngle', 'tilt', 'speed'] as const) expect(COMPONENT_LIBRARY.sensors[k].fidelity).toBe('idealised');
    for (const k of MODULE_KINDS) expect(COMPONENT_LIBRARY.modules[k].requires).toBeTruthy();
    expect(COMPONENT_LIBRARY.parts.gear.fidelity).toBe('idealised');
    expect(COMPONENT_LIBRARY.joints.revolute.fidelity).toBe('physical');
    const all = [...Object.values(COMPONENT_LIBRARY.parts), ...Object.values(COMPONENT_LIBRARY.joints), ...Object.values(COMPONENT_LIBRARY.controllers),
      ...Object.values(COMPONENT_LIBRARY.sensors), ...Object.values(COMPONENT_LIBRARY.modules)];
    for (const c of all) for (const p of c.params) {
      expect(p.min).toBeLessThanOrEqual(p.default);
      expect(p.default).toBeLessThanOrEqual(p.max);
      expect(p.step).toBeGreaterThan(0);
    }
  });

  it('canonicalize is independent of array order', () => {
    const ctx = openContext();
    const g = genomeOps.random(ctx, new Rng(3));
    const h = { ...g, parts: [...g.parts].reverse(), joints: [...g.joints].reverse() };
    expect(JSON.stringify(canonicalize(g))).toBe(JSON.stringify(canonicalize(h)));
  });
});

describe('validate detects specific violations', () => {
  const ctx = openContext({}, [{ id: 'm0', on: 'ground', position: { x: 0, y: 1 }, capacity: 1, allowedJoints: ['revolute'] }]);
  const beam = (id: string, x: number, y: number, extra: Partial<PartGene> = {}): PartGene =>
    ({ id, kind: 'beam', x, y, angle: 0, density: 100, friction: 0.5, restitution: 0, layer: 0, length: 1, thickness: 0.05, ...extra } as PartGene);
  const mk = (parts: PartGene[], joints: Genome['joints'] = []): Genome => ({ ...createEmptyGenome('v'), parts, joints });
  const codes = (g: Genome) => validate(g, ctx).filter((i) => i.severity === 'error').map((i) => i.code);

  it('accepts a correct two-beam hinge and rejects broken variants', () => {
    const ok = mk([beam('a', 0, 0), beam('b', 1, 0)], [{ id: 'j', kind: 'revolute', a: { part: 'a' }, b: { part: 'b' }, anchorA: { x: 0.5, y: 0 }, anchorB: { x: -0.5, y: 0 } }]);
    expect(codes(ok)).toEqual([]);
    expect(codes(mk([beam('a', 0, 0), beam('b', 1.2, 0)], ok.joints))).toContain('joint-mismatch');
    expect(codes(mk([beam('a', 0, 0), beam('b', 1, 0)]))).toContain('disconnected');
    expect(codes(mk([beam('a', 0, 0), beam('b', 100, 0)], ok.joints))).toContain('envelope');
    expect(codes(mk([beam('a', 0, 0), beam('a', 1, 0)]))).toContain('duplicate-id');
    expect(codes(mk([beam('a', 0, 0, { length: NaN } as Partial<PartGene>)]))).toContain('not-finite');
    expect(codes(mk([beam('a', 0, 0), beam('b', 1, 0)], [{ ...ok.joints[0], anchorA: { x: 3, y: 0 } }]))).toContain('anchor-outside');
    expect(codes(mk([{ id: 'p', kind: 'polygon', x: 0, y: 0, angle: 0, density: 100, friction: 0.5, restitution: 0, layer: 0, vertices: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }] }]))).toContain('polygon-convex');
  });

  it('checks mounts, gear couplings and controller references', () => {
    // mount m0 is at world (0,1) = build (0,0) because spawn is (0,1)
    const pin = { id: 'j1', kind: 'revolute' as const, a: { mount: 'm0' }, b: { part: 'a' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.5, y: 0 } };
    expect(codes(mk([beam('a', 0.5, 0)], [pin]))).toEqual([]);
    expect(codes(mk([beam('a', 0.5, 0)], [{ ...pin, kind: 'weld' } as Genome['joints'][number]]))).toContain('mount-joint');
    expect(codes(mk([beam('a', 0.5, 0), beam('b', 0.5, 0.1)], [pin, { ...pin, id: 'j2', b: { part: 'b' } }]))).toContain('mount-capacity');
    expect(codes(mk([beam('a', 0.5, 0)], [{ ...pin, a: { mount: 'nope' } }]))).toContain('mount-missing');
    const weld = { id: 'w', kind: 'weld' as const, a: { part: 'a' }, b: { part: 'b' }, anchorA: { x: 0.5, y: 0 }, anchorB: { x: -0.5, y: 0 } };
    const g = mk([beam('a', 0, 0), beam('b', 1, 0)], [weld]);
    g.gears = [{ id: 'gc', jointA: 'w', jointB: 'w', ratio: 2 }];
    expect(codes(g)).toContain('gear-ref');
    const m = mk([beam('a', 0, 0), beam('b', 1, 0)], [{ ...weld, kind: 'revolute', motor: { mode: 'velocity', maxTorque: 10, maxSpeed: 2, controller: 'missing' } } as Genome['joints'][number]]);
    expect(codes(m)).toContain('ref');
  });
});
