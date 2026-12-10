import { describe, expect, it } from 'vitest';
import type { Genome } from '../core';
import { sceneFromGenome, partArea } from './sceneFromGenome';
import { localToWorld } from './frameMath';
import type { VizJoint } from './types';

const base = { density: 100, friction: 0.5, restitution: 0.1 };
const genome: Genome = {
  formatVersion: 1,
  id: 'g1',
  parts: [
    { ...base, id: 'chassis', kind: 'plate', x: 0, y: 0, angle: 0, layer: 1, width: 1, height: 0.2 },
    { ...base, id: 'w', kind: 'wheel', x: -0.4, y: -0.1, angle: 0, layer: 0, radius: 0.2 },
    { ...base, id: 'g', kind: 'gear', x: 0.2, y: 0.1, angle: 0.3, layer: 2, radius: 0.1, teeth: 16 },
    { ...base, id: 'b', kind: 'beam', x: 0.4, y: 0.3, angle: 1, layer: 3, length: 0.5, thickness: 0.04 },
    { ...base, id: 'c', kind: 'cam', x: -0.2, y: 0.2, angle: 0, layer: 2, baseRadius: 0.06, lobeRadius: 0.03, eccentricity: 0.04 },
    { ...base, id: 'm', kind: 'weight', x: 0, y: -0.5, angle: 0, layer: 1, radius: 0.05 },
    { ...base, id: 'p', kind: 'polygon', x: 0.6, y: 0, angle: 0, layer: 0, vertices: [{ x: -0.1, y: -0.1 }, { x: 0.1, y: -0.1 }, { x: 0, y: 0.1 }] },
  ],
  joints: [
    { id: 'j-w', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'w' }, anchorA: { x: -0.4, y: -0.1 }, anchorB: { x: 0, y: 0 }, motor: { mode: 'velocity', maxTorque: 10, maxSpeed: 5, controller: 'c1' } },
    { id: 'j-g', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'g' }, anchorA: { x: 0.2, y: 0.1 }, anchorB: { x: 0, y: 0 } },
    { id: 'j-p', kind: 'prismatic', a: { part: 'chassis' }, b: { part: 'p' }, anchorA: { x: 0.6, y: 0 }, anchorB: { x: 0, y: 0 }, axis: { x: 0, y: 1 }, limits: [-0.1, 0.1] },
    { id: 'j-s', kind: 'spring', a: { part: 'chassis' }, b: { part: 'm' }, anchorA: { x: 0, y: -0.1 }, anchorB: { x: 0, y: 0.05 }, restLength: 0.35, stiffness: 100, damping: 1 },
    { id: 'j-d', kind: 'distance', a: { part: 'b' }, b: { part: 'c' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, length: 0.6, rope: true },
    { id: 'j-wld', kind: 'weld', a: { part: 'chassis' }, b: { part: 'b' }, anchorA: { x: 0.4, y: 0.1 }, anchorB: { x: 0, y: 0 } },
    { id: 'j-mount', kind: 'revolute', a: { mount: 'M1' }, b: { part: 'chassis' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.5, y: 0 } },
    { id: 'j-bad', kind: 'weld', a: { part: 'nope' }, b: { part: 'w' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 } },
  ],
  gears: [{ id: 'gc', jointA: 'j-w', jointB: 'j-g', ratio: -2 }, { id: 'bad', jointA: 'j-w', jointB: 'missing', ratio: 1 }],
  sensors: [],
  controllers: [{ id: 'c1', kind: 'constant', value: 1 }],
  lineage: { parents: [], generation: 0, operator: 'manual' },
};

describe('sceneFromGenome', () => {
  it('maps parts to bodies with shapes, layers and masses', () => {
    const { scene, frame } = sceneFromGenome(genome);
    expect(scene.bodies.map((b) => b.id)).toEqual(genome.parts.map((p) => p.id));
    scene.bodies.forEach((b, i) => {
      expect(b.index).toBe(i);
      expect(b.source).toBe('machine');
      expect(b.partKind).toBe(genome.parts[i].kind);
      expect(b.mass).toBeCloseTo(genome.parts[i].density * partArea(genome.parts[i]), 6);
      expect(b.mass).toBeGreaterThan(0);
    });
    expect(scene.bodies[0].shapes[0]).toEqual({ type: 'box', width: 1, height: 0.2 });
    expect(scene.bodies[4].shapes.length).toBe(2);
    expect((scene.bodies[2] as { teeth?: number }).teeth).toBe(16);
    expect(frame.transforms.length).toBe(scene.bodies.length * 3);
    expect(frame.jointState.length).toBe(scene.joints.length * 4);
    expect(partArea(genome.parts[1])).toBeCloseTo(Math.PI * 0.04, 6);
  });

  it('applies the spawn pose (rotation + translation) to the build frame', () => {
    const spawn = { x: 2, y: 1, angle: Math.PI / 2 };
    const { frame } = sceneFromGenome(genome, spawn);
    // wheel at (-0.4, -0.1) rotated 90° → (0.1, -0.4) + (2, 1)
    expect(frame.transforms[3]).toBeCloseTo(2.1, 6);
    expect(frame.transforms[4]).toBeCloseTo(0.6, 6);
    expect(frame.transforms[5]).toBeCloseTo(Math.PI / 2, 6);
    // gear angle composes
    expect(frame.transforms[8]).toBeCloseTo(Math.PI / 2 + 0.3, 6);
  });

  it('maps joints, resolves mounts to ground, skips dangling refs and maps gear couplings', () => {
    const { scene, frame } = sceneFromGenome(genome, { x: 1, y: 0, angle: 0 }, { mounts: [{ id: 'M1', x: 0.5, y: 0 }] });
    expect(scene.joints.map((j) => j.id)).toEqual(['j-w', 'j-g', 'j-p', 'j-s', 'j-d', 'j-wld', 'j-mount']);
    const jw = scene.joints[0] as VizJoint;
    expect(jw.motorised).toBe(true);
    expect(jw.maxTorque).toBe(10);
    expect(scene.joints[3].idealised).toBe(true);
    expect((scene.joints[3] as VizJoint).restLength).toBe(0.35);
    expect((scene.joints[4] as VizJoint).rope).toBe(true);
    expect((scene.joints[2] as VizJoint).axis).toEqual({ x: 0, y: 1 });
    const jm = scene.joints[6];
    expect(jm.bodyA).toBe(-1);
    expect(jm.bodyB).toBe(0);
    expect(jm.anchorA).toEqual({ x: 0.5, y: 0 });
    expect(scene.mounts).toEqual([{ id: 'M1', x: 0.5, y: 0 }]);
    expect(scene.gears).toEqual([{ jointA: 0, jointB: 1, ratio: -2 }]);
    // build pose is assembled: both anchors of a part-part joint coincide in world space
    const a = { x: 0, y: 0 }, b = { x: 0, y: 0 };
    for (const j of scene.joints.slice(0, 2)) {
      localToWorld(frame.transforms, j.bodyA, j.anchorA.x, j.anchorA.y, a);
      localToWorld(frame.transforms, j.bodyB, j.anchorB.x, j.anchorB.y, b);
      expect(a.x).toBeCloseTo(b.x, 6); expect(a.y).toBeCloseTo(b.y, 6);
    }
  });

  it('falls back to the part-side anchor for unknown mounts and computes bounds', () => {
    const { scene } = sceneFromGenome(genome);
    const jm = scene.joints[6];
    expect(jm.anchorA.x).toBeCloseTo(-0.5, 6);
    expect(scene.mounts[0].id).toBe('M1');
    expect(scene.bounds.min.x).toBeLessThan(-0.6);
    expect(scene.bounds.max.x).toBeGreaterThan(0.6);
    expect(scene.bounds.min.y).toBeLessThan(-0.5);
  });

  it('handles an empty genome', () => {
    const { scene, frame } = sceneFromGenome({ ...genome, parts: [], joints: [], gears: [] }, { x: 3, y: 2, angle: 0 });
    expect(scene.bodies).toEqual([]);
    expect(frame.transforms.length).toBe(0);
    expect(scene.bounds.min.x).toBeLessThan(3);
  });
});
