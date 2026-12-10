/**
 * Rigid weld clusters: parts connected by part-to-part welds are simulated as ONE Rapier rigid body (compound body)
 * while every part is still reported individually; weld reactions are reconstructed; a weld break splits the body.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, createSimulation, type PhysicsSimulation } from './index';
import type { Genome, JointGene, Simulation } from '../core';
import { challenge, genome, plate, beam, wheel, weight, revolute, run } from './test-fixtures';

beforeAll(async () => { await initPhysics(); });

const ref = (s: string) => (s.startsWith('mount:') ? { mount: s.slice(6) } : { part: s });
const weld = (id: string, a: string, b: string, ax: number, ay: number, bx: number, by: number, o: Partial<JointGene> = {}): JointGene =>
  ({ id, kind: 'weld', a: ref(a), b: ref(b), anchorA: { x: ax, y: ay }, anchorB: { x: bx, y: by }, ...o } as JointGene);

interface Internals {
  members: (number[] | null)[];
  car: Int32Array;
  joints: { id: string; internal: boolean; reaction: number; broken: boolean; locked: boolean }[];
  world: { bodies: { len(): number } };
}
const internals = (s: Simulation) => s as unknown as Internals;
const kin = (s: Simulation, id: string) => s.probe.kinematics(`part:${id}`)!;

/** A rigid frame of 5 welded parts (one redundant weld closes a loop) with a wheel pinned to it. */
function frame(y0: number, angle = 0.3, withWheel = true): Genome {
  const o = { angle };
  const c = Math.cos(angle), s = Math.sin(angle);
  const at = (x: number, y: number) => ({ x: c * x - s * y, y: y0 + s * x + c * y });
  const P = (id: string, x: number, y: number, mk: (id: string, x: number, y: number) => ReturnType<typeof plate>) => { const p = at(x, y); return mk(id, p.x, p.y); };
  return genome([
    P('base', 0, 0, (id, x, y) => plate(id, x, y, 1.2, 0.1, o)),
    P('left', -0.55, 0.3, (id, x, y) => beam(id, x, y, 0.5, 0.06, { ...o, angle: angle + Math.PI / 2, layer: 1 })),
    P('right', 0.55, 0.3, (id, x, y) => beam(id, x, y, 0.5, 0.06, { ...o, angle: angle + Math.PI / 2, layer: 1 })),
    P('top', 0, 0.6, (id, x, y) => plate(id, x, y, 1.2, 0.08, { ...o, layer: 2 })),
    P('mass', 0, 0.3, (id, x, y) => weight(id, x, y, 0.12, { density: 3000, layer: 3 })),
    ...(withWheel ? [P('wheel', 0.6, -0.1, (id, x, y) => wheel(id, x, y, 0.15, { layer: 2 }))] : []),
  ], [
    weld('w1', 'base', 'left', -0.55, 0.05, -0.25, 0),
    weld('w2', 'base', 'right', 0.55, 0.05, -0.25, 0),
    weld('w3', 'left', 'top', 0.25, 0, -0.55, -0.04),
    weld('w4', 'right', 'top', 0.25, 0, 0.55, -0.04), // closes the loop: redundant
    weld('w5', 'top', 'mass', 0, -0.3, 0, 0),
    ...(withWheel ? [revolute('pin', 'base', 'wheel', 0.6, -0.1, 0, 0)] : []),
  ]);
}

describe('weld clusters', () => {
  it('welded parts are one rigid body: exact relative poses and velocities, per-part reporting, mass = Σ parts', () => {
    const sim = createSimulation(challenge({ simulation: { duration: 2.5, timestep: 1 / 120, settleTime: 0 } }), frame(1.5), { seed: 1 }) as PhysicsSimulation;
    const I = internals(sim);
    expect(I.members[0]).toEqual([0, 1, 2, 3, 4]);
    expect(I.members[5]).toBeNull();
    // Rapier bodies: the fixed anchor, the welded frame and the wheel
    expect(I.world.bodies.len()).toBe(3);
    expect(I.joints.filter((j) => j.internal).map((j) => j.id)).toEqual(['w1', 'w2', 'w3', 'w4', 'w5']);
    expect(sim.scene.bodies.filter((b) => b.source === 'machine')).toHaveLength(6);
    const massSum = sim.scene.bodies.filter((b) => b.source === 'machine').reduce((a, b) => a + b.mass, 0);
    expect(sim.probe.measure('mass')).toBeCloseTo(massSum, 9);
    const rel = (a: string, b: string) => {
      const A = kin(sim, a), B = kin(sim, b), c = Math.cos(A.angle), s = Math.sin(A.angle), dx = B.x - A.x, dy = B.y - A.y;
      return [c * dx + s * dy, -s * dx + c * dy, Math.atan2(Math.sin(B.angle - A.angle), Math.cos(B.angle - A.angle))];
    };
    const r0 = rel('base', 'top'), m0 = rel('left', 'mass');
    let maxErr = 0, maxVelErr = 0, tumbled = 0;
    while (!sim.done) {
      sim.step();
      const r = rel('base', 'top'), m = rel('left', 'mass');
      for (let k = 0; k < 3; k++) maxErr = Math.max(maxErr, Math.abs(r[k] - r0[k]), Math.abs(m[k] - m0[k]));
      // rigid velocity field: v_top − v_base = ω × (p_top − p_base)
      const A = kin(sim, 'base'), B = kin(sim, 'top');
      maxVelErr = Math.max(maxVelErr, Math.abs(B.vx - A.vx + A.omega * (B.y - A.y)), Math.abs(B.vy - A.vy - A.omega * (B.x - A.x)), Math.abs(B.omega - A.omega));
      tumbled = Math.max(tumbled, Math.abs(A.omega));
    }
    expect(tumbled).toBeGreaterThan(0.5); // it lands on a corner and tips over
    expect(maxErr).toBeLessThan(1e-9);
    expect(maxVelErr).toBeLessThan(1e-9);
    // replay frames report every part individually
    const f = sim.frame();
    const b = kin(sim, 'top');
    expect(f.transforms[3 * 3]).toBeCloseTo(b.x, 5);
    expect(f.transforms[3 * 3 + 1]).toBeCloseTo(b.y, 5);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('a welded structure landing hard gives none of the impact energy back (D5: welds cannot spring back)', () => {
    // With Rapier weld joints this frame (heavy mass on a loop of welds) deformed its welds on impact and returned
    // 0.4 … 1000 J on the step after the impact step in these drops (several flagged energy-gain).
    let rebound = -Infinity, impacts = 0;
    for (const [h, a] of [[1, 0.3], [2, -0.7], [1.5, 1.4], [0.6, 3], [1, 2], [2.5, 0.1]] as const) {
      const sim = createSimulation(challenge({ simulation: { duration: 2, timestep: 1 / 60, settleTime: 0 } }), frame(0.3 + h, a, false), { seed: 1 });
      let prev: number | null = null, prevD = 0;
      while (!sim.done) {
        if (!sim.step()) break;
        const p = sim.probe;
        const E = p.measure('kineticEnergy') + p.measure('potentialEnergy') + p.measure('elasticEnergy');
        if (prev !== null) {
          const d = E - prev;
          if (prevD < -20) { impacts++; rebound = Math.max(rebound, d); } // the step after an impact step
          prevD = d;
        }
        prev = E;
      }
      expect(sim.integrity).toEqual([]);
      sim.dispose();
    }
    expect(impacts).toBeGreaterThan(6);
    expect(rebound).toBeLessThan(0.5);
  });

  it('weld reactions are reconstructed per part: a weight welded below a hanging pinned arm reads m·g, the pin (M)·g', () => {
    const spec = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 3 } }], simulation: { duration: 1.5, timestep: 1 / 120, settleTime: 0 } });
    const g = genome([beam('arm', 0, 2.5, 1, 0.06, { angle: Math.PI / 2 }), weight('w', 0, 2, 0.1, { density: 3000, layer: 1 })], [
      revolute('pin', 'mount:m', 'arm', 0, 0, 0.5, 0, { damping: 50 } as Partial<JointGene>),
      weld('wd', 'arm', 'w', -0.5, 0, 0, 0),
    ]);
    const sim = createSimulation(spec, g, { seed: 1 }) as PhysicsSimulation;
    run(sim);
    expect(sim.integrity).toEqual([]);
    const I = internals(sim);
    const mw = sim.scene.bodies.find((b) => b.id === 'w')!.mass, M = sim.probe.measure('mass');
    const j = (id: string) => I.joints.find((x) => x.id === id)!;
    expect(j('wd').internal).toBe(true);
    expect(j('wd').reaction / (mw * 9.81)).toBeCloseTo(1, 3);
    expect(j('pin').reaction / (M * 9.81)).toBeCloseTo(1, 3);
    sim.dispose();
  });

  it('breakForce on a weld splits the body: the freed part flies off tangentially, momentum and energy continuous', () => {
    // zero-g: a beam with a heavy weight welded to its tip; an impulse on the weight spins the pair and overloads the weld
    const spec = challenge({
      terrain: [], world: { bounds: { min: { x: -100, y: -100 }, max: { x: 100, y: 100 } }, gravity: { x: 0, y: 0 } },
      events: [{ at: 0, type: 'impulse', target: 'part:#1', impulse: { x: 0, y: 300 } }], simulation: { duration: 1, timestep: 1 / 120, settleTime: 0 },
    });
    const g = genome([beam('arm', 0, 2, 2, 0.1, { density: 500 }), weight('w', 1, 2, 0.1, { density: 2000, layer: 1 })],
      [weld('wd', 'arm', 'w', 1, 0, 0, 0, { breakForce: 300 })]);
    const sim = createSimulation(spec, g, { seed: 1 }) as PhysicsSimulation;
    const I = internals(sim);
    expect(I.members[0]).toEqual([0, 1]);
    const parts = sim.scene.bodies.filter((b) => b.source === 'machine');
    const mom = () => {
      let px = 0, py = 0, ke = sim.probe.measure('kineticEnergy');
      for (const b of parts) { const k = kin(sim, b.id); px += b.mass * k.vx; py += b.mass * k.vy; } // (origin = COM for these parts)
      return [px, py, ke];
    };
    sim.step();
    const m1 = mom();
    let brokeAt = -1;
    while (!sim.done && brokeAt < 0) { sim.step(); if (sim.probe.measure('brokenJoints') === 1) brokeAt = sim.probe.time; }
    expect(brokeAt).toBeGreaterThan(0);
    expect(I.members[0]).toBeNull();
    expect(I.world.bodies.len()).toBe(3);
    const vw = kin(sim, 'w');
    run(sim);
    const m2 = mom();
    expect(Math.abs(m2[0] - m1[0])).toBeLessThan(1e-6 * Math.abs(m1[1])); expect(m2[1] / m1[1]).toBeCloseTo(1, 6);
    expect(m2[2] / m1[2]).toBeCloseTo(1, 6);
    // free flight after the break: the weight keeps the velocity it had at the break
    const vw2 = kin(sim, 'w');
    expect(Math.hypot(vw2.vx - vw.vx, vw2.vy - vw.vy)).toBeLessThan(1e-6); // (Rapier stores f32)
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('a breakJoint event on a structural weld: the separated parts keep their other joints', () => {
    const spec = challenge({ events: [{ at: 0.3, type: 'breakJoint', joint: 1 }], simulation: { duration: 1.5, timestep: 1 / 120, settleTime: 0 } });
    // a tilted strut welded on top of a chassis resting on the floor, a wheel pinned to the strut's upper end
    const a = Math.PI / 2 - 0.3, dx = Math.cos(a), dy = Math.sin(a);
    const g = genome([
      plate('chassis', 0, 0.1, 1, 0.2), beam('strut', 0.4 + 0.25 * dx, 0.2 + 0.25 * dy, 0.5, 0.06, { angle: a, layer: 1 }),
      wheel('wh', 0.4 + 0.5 * dx, 0.2 + 0.5 * dy, 0.12, { layer: 2 }),
    ], [
      revolute('pin', 'strut', 'wh', 0.25, 0, 0, 0),
      weld('weld', 'chassis', 'strut', 0.4, 0.1, -0.25, 0),
    ]);
    const sim = createSimulation(spec, g, { seed: 1 }) as PhysicsSimulation;
    const I = internals(sim);
    expect(I.members[0]).toEqual([0, 1]);
    let maxPinGap = 0;
    while (!sim.done) {
      sim.step();
      const s = kin(sim, 'strut'), w = kin(sim, 'wh');
      maxPinGap = Math.max(maxPinGap, Math.hypot(s.x + 0.25 * Math.cos(s.angle) - w.x, s.y + 0.25 * Math.sin(s.angle) - w.y));
    }
    expect(sim.probe.measure('brokenJoints')).toBe(1);
    expect(I.members[0]).toBeNull();
    expect(maxPinGap).toBeLessThan(0.01);
    // the strut toppled off the chassis (welded it stood at y ≈ 0.44, 73°)
    const c = kin(sim, 'chassis'), s = kin(sim, 'strut');
    expect(s.y).toBeLessThan(0.3);
    expect(Math.abs(s.angle - c.angle - a)).toBeGreaterThan(0.3);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('directly jointed parts do not collide; the other parts of a welded structure still do', () => {
    // A frame plate welded to a ground mount, with a stop welded below its right side (same layer as the arm). An arm
    // pinned to the frame overlaps the frame plate (directly jointed: no contact) and swings down onto the stop.
    const spec = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 2 } }], simulation: { duration: 2, timestep: 1 / 120, settleTime: 0 } });
    const g = genome([
      plate('frame', 0, 2, 0.4, 0.4), plate('stop', 0.9, 1.65, 0.1, 0.4), beam('arm', 0.6, 2.1, 1.2, 0.08),
    ], [
      weld('fix', 'mount:m', 'frame', 0, 0, 0, 0),
      weld('ws', 'frame', 'stop', 0.2, -0.35, -0.7, 0),
      revolute('hinge', 'frame', 'arm', 0, 0.1, -0.6, 0),
    ]);
    const sim = createSimulation(spec, g, { seed: 1 }) as PhysicsSimulation;
    expect(internals(sim).members[0]).toEqual([0, 1]);
    let minAngle = 0, touchedFrame = false;
    while (!sim.done) {
      sim.step();
      minAngle = Math.min(minAngle, kin(sim, 'arm').angle);
      if (sim.probe.touching('part:arm', 'part:frame')) touchedFrame = true;
    }
    expect(sim.integrity).toEqual([]);
    expect(touchedFrame).toBe(false);
    expect(minAngle).toBeGreaterThan(-0.45); // resting on the stop (≈ −0.33 rad), not hanging down (−π/2)
    expect(sim.probe.touching('part:arm', 'part:stop')).toBe(true);
    expect(sim.probe.contactForce('part:arm', 'part:stop')).toBeGreaterThan(1);
    sim.dispose();
  });

  it('a motor between two parts of one welded structure is inactive and reported; pins to two parts of it lock', () => {
    const spec = challenge({ simulation: { duration: 1, timestep: 1 / 120, settleTime: 0 } });
    const m = { motor: { mode: 'velocity', maxTorque: 500, maxSpeed: 10, controller: 'c' } } as Partial<JointGene>;
    const inner = genome([plate('a', 0, 1, 0.6, 0.1), plate('b', 0.6, 1, 0.6, 0.1, { layer: 1 }), plate('c', 1.2, 1, 0.6, 0.1)], [
      weld('w1', 'a', 'b', 0.3, 0, -0.3, 0), weld('w2', 'b', 'c', 0.3, 0, -0.3, 0), revolute('j', 'a', 'c', 0.3, 0, -0.3, 0, m),
    ], { controllers: [{ id: 'c', kind: 'constant', value: 1 }] });
    const s1 = createSimulation(spec, inner, { seed: 1 }) as PhysicsSimulation;
    expect(s1.warnings.join(' ')).toMatch(/welded \(rigid\) structure/);
    run(s1);
    expect(s1.probe.measure('energyUsed')).toBe(0);
    s1.dispose();
    // c is pinned to a at one point and to b at another: c is locked to the (a, b) body
    const locked = genome([plate('a', 0, 1, 0.6, 0.1), plate('b', 0.6, 1, 0.6, 0.1), beam('c', 0.3, 1.2, 0.8, 0.06, { layer: 1 })], [
      weld('w1', 'a', 'b', 0.3, 0, -0.3, 0), revolute('j1', 'a', 'c', 0, 0.2, -0.3, 0, m), revolute('j2', 'b', 'c', 0, 0.2, 0.3, 0),
    ], { controllers: [{ id: 'c', kind: 'constant', value: 1 }] });
    const s2 = createSimulation(spec, locked, { seed: 1 }) as PhysicsSimulation;
    expect(s2.warnings.join(' ')).toMatch(/lock the same two bodies/);
    run(s2);
    expect(s2.probe.measure('energyUsed')).toBe(0);
    expect(s2.integrity).toEqual([]);
    s2.dispose();
  });

  it('a broken weld between parts that overlap as built: they pass through each other (no penetration, no energy)', () => {
    // damage repro: two same-layer plates resting on the floor, overlapping by 5 cm, joined by one weld; the weld is
    // broken at t = 3 s. Welded, the overlap is inside one rigid body; after the split the two plates must not start
    // colliding deep inside each other (penetration flag → invalid, and the contact solver would push them apart).
    const g = genome([plate('a', 0, 0.04, 1, 0.08), plate('b', 0.95, 0.04, 1, 0.08)], [weld('w', 'a', 'b', 0.475, 0, -0.475, 0)]);
    const spec = challenge({ events: [{ at: 3, type: 'breakJoint', joint: 0 }], simulation: { duration: 5, timestep: 1 / 120, settleTime: 0 } });
    const sim = createSimulation(spec, g, { seed: 1 }) as PhysicsSimulation;
    const I = internals(sim);
    expect(I.members[0]).toEqual([0, 1]);
    let keBefore = -1, keAfterMax = 0, split = -1;
    while (!sim.done) {
      sim.step();
      if (sim.probe.measure('brokenJoints') === 0) keBefore = sim.probe.measure('kineticEnergy');
      else { if (split < 0) split = sim.probe.time; keAfterMax = Math.max(keAfterMax, sim.probe.measure('kineticEnergy')); }
    }
    expect(split).toBeGreaterThan(2.9);
    expect(I.members[0]).toBeNull();
    expect(sim.integrity).toEqual([]);
    expect(sim.probe.touching('part:a', 'part:b')).toBe(false);
    expect(sim.probe.measure('maxPenetration')).toBeLessThan(0.01);
    // resting before the break, still resting after it: the split did not push the plates apart
    expect(keBefore).toBeLessThan(1e-3);
    expect(keAfterMax).toBeLessThan(1e-3);
    const a = kin(sim, 'a'), b = kin(sim, 'b');
    expect(Math.abs(b.x - a.x - 0.95)).toBeLessThan(1e-3);
    sim.dispose();

    // zero-g, spinning: the weld between a plate and an overlapping same-layer plate overloads and breaks; the halves
    // separate on their rigid velocity field and the deep overlap creates no contact (energy constant to f32).
    const spin = challenge({
      terrain: [], world: { bounds: { min: { x: -100, y: -100 }, max: { x: 100, y: 100 } }, gravity: { x: 0, y: 0 } },
      events: [{ at: 0, type: 'impulse', target: 'part:#1', impulse: { x: 0, y: 200 } }], simulation: { duration: 1, timestep: 1 / 120, settleTime: 0 },
    });
    const g2 = genome([plate('a', 0, 2, 1, 0.2), plate('b', 0.9, 2, 1, 0.2, { density: 400 })], [weld('w', 'a', 'b', 0.45, 0, -0.45, 0, { breakForce: 150 })]);
    const s2 = createSimulation(spin, g2, { seed: 1 }) as PhysicsSimulation;
    s2.step();
    const ke0 = s2.probe.measure('kineticEnergy');
    let keMin = Infinity, keMax = 0, brokeAt = -1, touched = false;
    let va: ReturnType<typeof kin> | null = null, vb: ReturnType<typeof kin> | null = null;
    while (!s2.done) {
      s2.step();
      if (brokeAt < 0 && s2.probe.measure('brokenJoints') === 1) { brokeAt = s2.probe.time; va = { ...kin(s2, 'a') }; vb = { ...kin(s2, 'b') }; }
      const ke = s2.probe.measure('kineticEnergy');
      keMin = Math.min(keMin, ke); keMax = Math.max(keMax, ke);
      if (s2.probe.touching('part:a', 'part:b')) touched = true;
    }
    expect(brokeAt).toBeGreaterThan(0);
    expect(internals(s2).members[0]).toBeNull();
    expect(touched).toBe(false);
    expect(keMax / ke0).toBeCloseTo(1, 5);
    expect(keMin / ke0).toBeCloseTo(1, 5);
    // free flight after the split: neither half is pushed by the other (Rapier stores f32)
    for (const [id, v0] of [['a', va!], ['b', vb!]] as const) {
      const v = kin(s2, id);
      expect(Math.hypot(v.vx - v0.vx, v.vy - v0.vy) + Math.abs(v.omega - v0.omega)).toBeLessThan(1e-5);
    }
    expect(s2.integrity).toEqual([]);
    s2.dispose();
  });

  it('is bit-for-bit deterministic with clusters, contact hooks and a split', () => {
    const spec = challenge({ events: [{ at: 0.8, type: 'breakJoint', joint: 5 }], simulation: { duration: 2, timestep: 1 / 120, settleTime: 0 } });
    const once = () => {
      const sim = createSimulation(spec, frame(1.2), { seed: 3 });
      const out: number[] = [];
      while (!sim.done) { sim.step(); const f = sim.frame(); out.push(...f.transforms, ...f.jointState); }
      out.push(sim.probe.measure('peakJointForce'), sim.probe.measure('brokenJoints'));
      sim.dispose();
      return out;
    };
    const a = once(), b = once();
    expect(a.length).toBe(b.length);
    expect(a.every((v, i) => Object.is(v, b[i]))).toBe(true);
    expect(a[a.length - 1]).toBe(1);
  });
});
