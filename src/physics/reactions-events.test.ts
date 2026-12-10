/**
 * Contact friction combine rule, joint-reaction reconstruction (peakJointForce) and `part:#k` event targets.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, createSimulation, PHYSICS_INFO } from './index';
import type { ChallengeSpec, JointGene } from '../core';
import { challenge, genome, plate, weight, beam, run } from './test-fixtures';

beforeAll(async () => { await initPhysics(); });

describe('friction: geometric mean of the two surfaces', () => {
  /** A 0.4 m block (friction muPart) pushed at 4 m/s over a floor of friction muFloor; returns the effective μ. */
  const slide = (muFloor: number, muPart: number): number => {
    const spec: ChallengeSpec = challenge({
      materials: { floor: { friction: muFloor, restitution: 0, density: 100 } },
      terrain: [{ id: 'floor', shape: { type: 'box', width: 100, height: 1 }, pose: { x: 0, y: -0.5, angle: 0 }, material: 'floor' }],
      events: [{ at: 0, type: 'impulse', target: 'machine', impulse: { x: 4 * 16, y: 0 } }], // 0.4² m² × 100 kg/m² = 16 kg
      simulation: { duration: 2, timestep: 1 / 120, settleTime: 0.3 },
    });
    const sim = createSimulation(spec, genome([plate('b', 0, 0.2, 0.4, 0.4, { friction: muPart })]), { seed: 1 });
    run(sim, Math.round(0.3 * 120) + 6); // settle + 6 steps: sliding
    const v0 = sim.probe.kinematics('part:b')!.vx, t0 = sim.time;
    run(sim, 30);
    const v1 = sim.probe.kinematics('part:b')!.vx, t1 = sim.time;
    expect(sim.integrity).toEqual([]);
    expect(v1).toBeGreaterThan(0.1); // still sliding
    sim.dispose();
    return (v0 - v1) / (9.81 * (t1 - t0));
  };

  it('a slippery floor stays slippery under a grippy part (0.04 vs 2 → √0.08 ≈ 0.28, not the average 1.02)', () => {
    expect(slide(0.04, 2)).toBeCloseTo(Math.sqrt(0.04 * 2), 1);
    expect(slide(0.04, 2)).toBeLessThan(0.35);
  });

  it('typical pairs are nearly unchanged (0.6 vs 0.9 → 0.73, average 0.75)', () => {
    expect(Math.abs(slide(0.6, 0.9) - Math.sqrt(0.6 * 0.9))).toBeLessThan(0.05);
  });

  it('is documented', () => { expect(PHYSICS_INFO.contacts).toMatch(/geometric mean/); });
});

describe('peakJointForce: true dynamic peak of the reconstructed joint reactions', () => {
  it('pendulum released horizontally: rope tension at the bottom of the swing is mg + mv²/L = 3 mg', () => {
    for (const dt of [1 / 60, 1 / 240]) {
      const spec = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 4 } }], simulation: { duration: 2, timestep: dt, settleTime: 0 } });
      const g = genome([weight('w', 1, 4, 0.1, { density: 2000 })], [{ id: 'rope', kind: 'distance', a: { mount: 'm' }, b: { part: 'w' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, length: 1 } as JointGene]);
      const sim = createSimulation(spec, g, { seed: 1 });
      const mg = sim.probe.measure('mass') * 9.81;
      run(sim);
      expect(sim.integrity).toEqual([]);
      expect(sim.probe.measure('peakJointForce') / mg).toBeGreaterThan(2.9);
      expect(sim.probe.measure('peakJointForce') / mg).toBeLessThan(3.05);
      sim.dispose();
    }
  });

  it('a weight dropped onto a welded bracket: impact peak ≫ static load; static load = total weight afterwards', () => {
    const peaks: number[] = [];
    for (const h of [0, 0.3]) {
      const spec = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 2 } }], simulation: { duration: 2, timestep: 1 / 120, settleTime: 0 } });
      const g = genome([plate('br', 0.5, 2, 1, 0.1), weight('w', 0.8, 2.15 + h, 0.1, { density: 2000 })],
        [{ id: 'wd', kind: 'weld', a: { mount: 'm' }, b: { part: 'br' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.5, y: 0 } } as JointGene]);
      const sim = createSimulation(spec, g, { seed: 1 });
      const W = sim.probe.measure('mass') * 9.81;
      run(sim);
      expect(sim.integrity).toEqual([]);
      expect((sim as unknown as { joints: { reaction: number }[] }).joints[0].reaction).toBeCloseTo(W, -1);
      peaks.push(sim.probe.measure('peakJointForce') / W);
      sim.dispose();
    }
    expect(peaks[0]).toBeLessThan(1.1); // set down gently: ≈ static
    expect(peaks[1]).toBeGreaterThan(5); // 0.3 m drop: impact
  });
});

describe('impulse / force events', () => {
  // zero-g: a 1 m beam with a heavy weight welded at one end
  const space = (target: string): ChallengeSpec => challenge({
    terrain: [], world: { bounds: { min: { x: -100, y: -100 }, max: { x: 100, y: 100 } }, gravity: { x: 0, y: 0 } },
    events: [{ at: 0, type: 'impulse', target, impulse: { x: 0, y: 10 } }], simulation: { duration: 0.5, timestep: 1 / 120, settleTime: 0 },
  });
  const g = genome([beam('arm', 0, 2, 1, 0.1), weight('w', -0.5, 2, 0.1, { density: 2000, layer: 1 })],
    [{ id: 'wd', kind: 'weld', a: { part: 'arm' }, b: { part: 'w' }, anchorA: { x: -0.5, y: 0 }, anchorB: { x: 0, y: 0 } } as JointGene]);

  it("'machine' translates the whole machine (impulse distributed by mass: no rotation)", () => {
    const sim = createSimulation(space('machine'), g, { seed: 1 });
    run(sim, 30);
    expect(Math.abs(sim.probe.kinematics('part:arm')!.omega)).toBeLessThan(1e-3);
    expect(sim.probe.kinematics('part:arm')!.vy).toBeGreaterThan(0.1);
    sim.dispose();
  });

  it("'part:#k' acts on the k-th genome part only, so an off-centre push spins the machine", () => {
    const sim = createSimulation(space('part:#0'), g, { seed: 1 });
    run(sim, 30);
    expect(sim.integrity).toEqual([]);
    expect(Math.abs(sim.probe.kinematics('part:arm')!.omega)).toBeGreaterThan(0.5);
    sim.dispose();
    const none = createSimulation(space('part:#7'), g, { seed: 1 }); // no such part: nothing happens
    run(none, 30);
    expect(none.probe.kinematics('part:arm')!.vy).toBe(0);
    none.dispose();
  });
});

describe('releaseObject', () => {
  const spec = (velocity?: { x: number; y: number; angular?: number }, at = 0.5): ChallengeSpec => challenge({
    objects: [{ id: 'box', body: 'static', material: 'box', mass: 10, shapes: [{ type: 'box', width: 0.4, height: 0.4 }], pose: { x: 5, y: 3, angle: 0 }, ...(velocity ? { velocity } : {}) }],
    events: [{ at, type: 'releaseObject', object: 'box' }],
    simulation: { duration: at + 0.2, timestep: 1 / 120, settleTime: 0 },
  });

  it("applies the object's spec'd initial velocity (linear + angular) at the moment of release", () => {
    for (const at of [0.3, 0.5]) {
      const sim = createSimulation(spec({ x: 2, y: 1, angular: 3 }, at), null, { seed: 1 });
      run(sim, Math.round(at * 120) - 2);
      expect(sim.probe.kinematics('object:box')!.vx).toBe(0); // static until released
      run(sim, 4); // released this step (+ a few steps of free flight)
      const k = sim.probe.kinematics('object:box')!;
      expect(k.vx).toBeCloseTo(2, 3);
      expect(k.vy).toBeCloseTo(1 - 9.81 * 2 / 120, 1);
      expect(k.omega).toBeCloseTo(3, 3);
      run(sim);
      expect(sim.integrity).toEqual([]);
      sim.dispose();
    }
  });

  it('a heavy object released over a light machine is not an energy gain (its energy scale joins the monitor)', () => {
    const s = challenge({
      objects: [{ id: 'load', body: 'static', material: 'box', mass: 80, shapes: [{ type: 'box', width: 0.6, height: 0.6 }], pose: { x: 0, y: 1.2, angle: 0 } }],
      events: [{ at: 0.2, type: 'releaseObject', object: 'load' }],
      simulation: { duration: 3, timestep: 1 / 120, settleTime: 0.2 },
    });
    const g = genome([plate('pad', 0, 0.05, 1.2, 0.1, { density: 10 })]);
    const sim = createSimulation(s, g, { seed: 1 });
    run(sim);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });
});

describe('challenge drive measures', () => {
  it('driveWork = net work of the drive servo (≈ the driven wheel\'s kinetic energy), drivePower → 0 at constant speed', () => {
    const s = challenge({
      objects: [{ id: 'fly', body: 'dynamic', material: 'box', mass: 20, shapes: [{ type: 'circle', radius: 0.5 }], pose: { x: 3, y: 2, angle: 0 } }],
      joints: [{ id: 'shaft', kind: 'revolute', a: 'ground', b: 'fly', anchorA: { x: 3, y: 2 }, anchorB: { x: 0, y: 0 }, drive: { speed: 4, maxTorque: 20 } }],
      simulation: { duration: 3, timestep: 1 / 120, settleTime: 0.1 },
    });
    const sim = createSimulation(s, null, { seed: 1 });
    run(sim, 30);
    expect(sim.probe.measure('drivePower')).toBeGreaterThan(1);
    run(sim);
    const w = sim.probe.kinematics('object:fly')!.omega, I = 0.5 * 20 * 0.25;
    expect(Math.abs(w)).toBeCloseTo(4, 1);
    expect(sim.probe.measure('driveWork')).toBeCloseTo(0.5 * I * w * w, 0);
    expect(Math.abs(sim.probe.measure('drivePower'))).toBeLessThan(0.5);
    sim.dispose();
  });
});

describe('fragile maxImpulse: true contact impulse', () => {
  const drop = (h: number, maxImpulse: number): boolean => {
    const spec = challenge({
      terrain: [{ id: 'hf', shape: { type: 'heightfield', heights: [0, 0.05, 0, 0.08, 0.02, 0.06, 0], spacing: 0.5 }, pose: { x: -1.5, y: 0, angle: 0 }, material: 'ground' }],
      objects: [{ id: 'egg', body: 'dynamic', material: 'box', mass: 1, shapes: [{ type: 'box', width: 0.2, height: 0.2 }], pose: { x: 0, y: 0.2 + h, angle: 0 }, fragile: { maxAcceleration: 1e9, maxImpulse } }],
      simulation: { duration: 1.5, timestep: 1 / 120, settleTime: 0 },
    });
    const sim = createSimulation(spec, null, { seed: 1 });
    run(sim);
    const broken = sim.probe.broken('object:egg');
    sim.dispose();
    return broken;
  };
  it('a 1 kg box landing on a heightfield at 4 m/s receives m·v ≈ 4.1 N·s; at 7 m/s ≈ 8 N·s', () => {
    expect(drop(0.8, 4.6)).toBe(false);
    expect(drop(0.8, 3.5)).toBe(true);
    expect(drop(2.5, 4.6)).toBe(true); // 7 m/s
  });
});

describe('rigid distance joints are two-sided (push and pull)', () => {
  it('a machine rod holding a weight ABOVE its mount (compression) keeps its length', () => {
    const spec = challenge({ terrain: [], mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 2 } }], simulation: { duration: 2, timestep: 1 / 120, settleTime: 0 } });
    const g = genome([weight('w', 0.01, 3, 0.1, { density: 2000 })], [{ id: 'rod', kind: 'distance', a: { mount: 'm' }, b: { part: 'w' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, length: 1 } as JointGene]);
    const sim = createSimulation(spec, g, { seed: 1 });
    let minD = Infinity;
    while (!sim.done) { sim.step(); const k = sim.probe.kinematics('part:w')!; minD = Math.min(minD, Math.hypot(k.x, k.y - 2)); }
    expect(sim.integrity).toEqual([]);
    expect(minD).toBeGreaterThan(0.98);
    sim.dispose();
  });

  it('a world rod propping a hinged deck from below holds it level under load', () => {
    const spec = challenge({
      terrain: [],
      objects: [
        { id: 'deck', body: 'dynamic', material: 'box', mass: 10, shapes: [{ type: 'box', width: 2, height: 0.1 }], pose: { x: 1, y: 1, angle: 0 } },
        { id: 'load', body: 'dynamic', material: 'box', mass: 5, shapes: [{ type: 'box', width: 0.2, height: 0.2 }], pose: { x: 1.7, y: 1.15, angle: 0 } },
      ],
      joints: [
        { id: 'hinge', kind: 'revolute', a: 'ground', b: 'deck', anchorA: { x: 0, y: 1 }, anchorB: { x: -1, y: 0 } },
        { id: 'prop', kind: 'distance', a: 'ground', b: 'deck', anchorA: { x: 1.8, y: 0 }, anchorB: { x: 0.8, y: 0 }, length: 1, rope: false },
      ],
      simulation: { duration: 2, timestep: 1 / 120, settleTime: 0 },
    });
    const sim = createSimulation(spec, null, { seed: 1 });
    let tilt = 0;
    while (!sim.done) { sim.step(); tilt = Math.max(tilt, Math.abs(sim.probe.kinematics('object:deck')!.angle)); }
    expect(sim.integrity).toEqual([]);
    expect(tilt).toBeLessThan(0.02);
    sim.dispose();
  });
});
