import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, createSimulation, PHYSICS_INFO, camProps, partGeometry } from './index';
import type { PhysicsSimulation } from './simulation';
import { BEHAVIOR_DIMS, type Genome, type JointGene } from '../core';
import { challenge, genome, plate, beam, wheel, weight, revolute, carGenome, run } from './test-fixtures';

beforeAll(async () => { await initPhysics(); await initPhysics(); /* idempotent */ });

const zeroG = (over = {}) => challenge({ world: { bounds: { min: { x: -50, y: -50 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: 0 } }, terrain: [], ...over });

describe('kinematics & dynamics', () => {
  it('free fall matches y(t) = y0 − g t²/2', () => {
    const spec = challenge({ terrain: [] });
    spec.build.envelope = { min: { x: -5, y: 0 }, max: { x: 5, y: 20 } };
    const sim = createSimulation(spec, genome([weight('w', 0, 15, 0.2)]), { seed: 1 });
    let maxErr = 0;
    for (let i = 0; i < 120; i++) {
      sim.step();
      const k = sim.probe.kinematics('part:w')!;
      const t = sim.time;
      maxErr = Math.max(maxErr, Math.abs(k.y - (15 - 0.5 * 9.81 * t * t)));
      expect(k.vy).toBeCloseTo(-9.81 * t, 3);
    }
    // semi-implicit Euler error is g·dt·t/2 ≈ 0.041 m at t = 1 s
    expect(maxErr).toBeLessThan(0.045);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('physical pendulum period matches 2π√(I/(m g d))', () => {
    const L = 1.2, t = 0.05, th0 = 0.1;
    const spec = challenge({ mounts: [{ id: 'pivot', on: 'ground', position: { x: 0, y: 5 } }] });
    spec.simulation.duration = 8;
    const cx = (L / 2) * Math.sin(th0), cy = 5 - (L / 2) * Math.cos(th0);
    const g = genome([beam('rod', cx, cy, L, t, { angle: th0 - Math.PI / 2 })], [revolute('pin', 'mount:pivot', 'rod', 0, 0, -L / 2, 0)]);
    const sim = createSimulation(spec, g, { seed: 1 });
    expect(sim.integrity).toEqual([]);
    const crossings: number[] = [];
    let prev = sim.probe.jointPosition('pin');
    while (sim.step()) {
      const q = sim.probe.jointPosition('pin');
      if (prev > -th0 / 2 && q <= -th0 / 2) crossings.push(sim.time);
      prev = q;
    }
    const T = (crossings[crossings.length - 1] - crossings[0]) / (crossings.length - 1);
    const Ipivot = (L * L + t * t) / 12 + (L / 2) ** 2; // per unit mass
    const Texp = 2 * Math.PI * Math.sqrt(Ipivot / (9.81 * (L / 2)));
    expect(crossings.length).toBeGreaterThan(3);
    expect(Math.abs(T - Texp) / Texp).toBeLessThan(0.01);
    sim.dispose();
  });

  it('computes mass and inertia from areal density', () => {
    const g = genome([
      plate('p', 0, 2, 2, 0.5, { density: 100 }),
      wheel('w', 3, 2, 0.5, { density: 200 }),
      { id: 'cam', kind: 'cam', x: -3, y: 2, angle: 0, density: 100, friction: 0.5, restitution: 0, layer: 1, baseRadius: 0.4, lobeRadius: 0.2, eccentricity: 0.3 },
      { id: 'poly', kind: 'polygon', x: 6, y: 2, angle: 0, density: 50, friction: 0.5, restitution: 0, layer: 2, vertices: [{ x: -0.5, y: -0.5 }, { x: 0.5, y: -0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: 0.5 }] },
    ]);
    const sim = createSimulation(zeroG(), g, { seed: 1 }) as PhysicsSimulation;
    const cam = camProps(0.4, 0.2, 0.3);
    // lens-free sanity of the cam integrator: union area ≤ sum of discs, ≥ base disc
    expect(cam.area).toBeLessThan(Math.PI * (0.16 + 0.04));
    expect(cam.area).toBeGreaterThan(Math.PI * 0.16);
    // a concentric cam (e = 0, lobe inside base) is just the base disc
    expect(camProps(0.4, 0.2, 0).area).toBeCloseTo(Math.PI * 0.16, 4);
    expect(camProps(0.4, 0.2, 0).j).toBeCloseTo((Math.PI * 0.4 ** 4) / 2, 5);
    const expected = { p: 100 * 1, w: 200 * Math.PI * 0.25, cam: 100 * cam.area, poly: 50 };
    expect(sim.probe.mass('part:p')).toBeCloseTo(expected.p, 3);
    expect(sim.probe.mass('part:w')).toBeCloseTo(expected.w, 3);
    expect(sim.probe.mass('part:cam')).toBeCloseTo(expected.cam, 3);
    expect(sim.probe.mass('part:poly')).toBeCloseTo(expected.poly, 3);
    expect(sim.probe.mass('machine')).toBeCloseTo(expected.p + expected.w + expected.cam + expected.poly, 2);
    expect(sim.probe.measure('materialArea')).toBeCloseTo(1 + Math.PI * 0.25 + cam.area + 1, 4);
    // inertia (white box): plate m(w²+h²)/12, disc m r²/2
    const s = sim as unknown as { I: Float64Array };
    expect(s.I[0]).toBeCloseTo((100 * (4 + 0.25)) / 12, 2);
    expect(s.I[1]).toBeCloseTo((expected.w * 0.25) / 2, 2);
    expect(s.I[2] / (100 * cam.j)).toBeCloseTo(1, 3);
    // geometry helper agrees
    expect(partGeometry(g.parts[0])!.mass.area).toBeCloseTo(1, 9);
    sim.dispose();
  });

  it('spring joint oscillates at √(k/m)/2π and reports elastic energy', () => {
    const spec = zeroG({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 0 } }] }) ;
    spec.build.limits.allowPreload = true;
    spec.simulation.duration = 12;
    const k = 400, mass = Math.PI * 0.2 * 0.2 * 1000; // weight r=0.2, ρ=1000
    const g = genome([weight('w', 1.2, 0, 0.2, { density: 1000 })], [{ id: 's', kind: 'spring', a: { mount: 'm' }, b: { part: 'w' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, restLength: 1, stiffness: k, damping: 0 }]);
    const sim = createSimulation(spec, g, { seed: 1 });
    expect(sim.probe.measure('elasticEnergy')).toBeCloseTo(0.5 * k * 0.04, 3);
    const ups: number[] = [];
    let prev = sim.probe.kinematics('part:w')!.x;
    while (sim.step()) {
      const x = sim.probe.kinematics('part:w')!.x;
      if (prev < 1 && x >= 1) ups.push(sim.time);
      prev = x;
    }
    const T = (ups[ups.length - 1] - ups[0]) / (ups.length - 1);
    const Texp = 2 * Math.PI * Math.sqrt(mass / k);
    expect(Math.abs(T - Texp) / Texp).toBeLessThan(0.02);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('spring preload is removed when the challenge forbids it', () => {
    const spec = zeroG({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 0 } }] });
    const g = genome([weight('w', 1.2, 0, 0.2)], [{ id: 's', kind: 'spring', a: { mount: 'm' }, b: { part: 'w' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, restLength: 0.2, stiffness: 1000, damping: 0 }]);
    const sim = createSimulation(spec, g, { seed: 1 });
    expect(sim.probe.measure('elasticEnergy')).toBe(0);
    run(sim, 120);
    expect(sim.probe.kinematics('part:w')!.x).toBeCloseTo(1.2, 3);
    sim.dispose();
  });
});

describe('actuators', () => {
  /** Vertical frictionless lift: a prismatic slider from a ground mount raising a weighted plate. */
  function lift(extra: Partial<Parameters<typeof challenge>[1]> = {}, ctrl = 0.5, duration = 2) {
    const spec = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 1 } }] }, extra);
    spec.simulation.duration = duration;
    spec.build.envelope = { min: { x: -5, y: 0 }, max: { x: 5, y: 10 } };
    const g = genome([plate('car', 0, 1, 0.5, 0.5, { density: 200 })], [{
      id: 'slide', kind: 'prismatic', a: { mount: 'm' }, b: { part: 'car' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 },
      axis: { x: 0, y: 1 }, limits: [-0.5, 5], motor: { mode: 'velocity', maxTorque: 2000, maxSpeed: 2, controller: 'c' },
    } as JointGene], { controllers: [{ id: 'c', kind: 'constant', value: ctrl }] });
    return createSimulation(spec, g, { seed: 1 });
  }

  it('motor work equals the mechanical energy gained (frictionless lift)', () => {
    const sim = lift();
    const e0 = sim.probe.measure('potentialEnergy') + sim.probe.measure('kineticEnergy');
    run(sim);
    const e1 = sim.probe.measure('potentialEnergy') + sim.probe.measure('kineticEnergy');
    const work = sim.probe.measure('workDone');
    expect(sim.integrity).toEqual([]);
    expect(sim.probe.kinematics('part:car')!.y).toBeGreaterThan(2.5); // ~1 m/s for 2 s
    expect(Math.abs(work - (e1 - e0)) / (e1 - e0)).toBeLessThan(0.02);
    expect(sim.probe.measure('energyUsed')).toBeGreaterThanOrEqual(work - 1e-9);
    expect(sim.probe.jointSpeed('slide')).toBeCloseTo(1, 1);
    sim.dispose();
  });

  it('power cap throttles the motors', () => {
    const sim = lift({ maxPower: 300 }, 1);
    run(sim);
    const m = sim.probe.mass('machine');
    expect(sim.probe.measure('peakPower')).toBeLessThan(300 * 1.03);
    expect(sim.probe.measure('energyUsed')).toBeLessThan(300 * 2 * 1.03);
    // steady climb speed ≈ P/(m g) (well below the 2 m/s commanded)
    expect(sim.probe.jointSpeed('slide')).toBeLessThan((300 / (m * 9.81)) * 1.1);
    expect(sim.probe.jointSpeed('slide')).toBeGreaterThan((300 / (m * 9.81)) * 0.8);
    sim.dispose();
  });

  it('energy budget cuts the motors out', () => {
    const sim = lift({ energyBudget: 500 }, 1, 4);
    run(sim);
    expect(sim.probe.measure('energyUsed')).toBeLessThanOrEqual(500 * 1.005);
    expect(sim.probe.measure('energyUsed')).toBeGreaterThan(450);
    expect(sim.probe.measure('activeMotors')).toBe(0);
    sim.dispose();
  });

  it('absurd motor values are clamped to the challenge and global limits', () => {
    const spec = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 3 } }] }, { maxMotorTorque: 50, maxMotorSpeed: 5 });
    const g = genome([wheel('w', 0, 3, 0.4)], [revolute('j', 'mount:m', 'w', 0, 0, 0, 0, { motor: { mode: 'velocity', maxTorque: 1e15, maxSpeed: 1e9, controller: 'c' } } as Partial<JointGene>)],
      { controllers: [{ id: 'c', kind: 'constant', value: 1 }] });
    const sim = createSimulation(spec, g, { seed: 1 });
    let maxTau = 0, maxW = 0;
    while (sim.step()) {
      maxTau = Math.max(maxTau, Math.abs(sim.frame().jointState[1]));
      maxW = Math.max(maxW, Math.abs(sim.probe.jointSpeed('j')));
    }
    expect(maxTau).toBeLessThanOrEqual(50 + 1e-3);
    expect(maxW).toBeLessThanOrEqual(5 * 1.01);
    expect(maxW).toBeGreaterThan(4.9);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('position-mode motor tracks the limit-mapped target', () => {
    const spec = zeroG({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 0 } }] });
    const g = genome([beam('arm', 0.5, 0, 1, 0.1)], [revolute('j', 'mount:m', 'arm', 0, 0, -0.5, 0, { limits: [-1, 1], motor: { mode: 'position', maxTorque: 200, maxSpeed: 5, controller: 'c' } } as Partial<JointGene>)],
      { controllers: [{ id: 'c', kind: 'constant', value: 0.5 }] });
    const sim = createSimulation(spec, g, { seed: 1 });
    run(sim);
    expect(sim.probe.jointPosition('j')).toBeCloseTo(0.5, 2);
    sim.dispose();
  });

  it('a motorised wheel car drives forward', () => {
    const sim = createSimulation(challenge(), carGenome(-1, 60), { seed: 3 });
    run(sim);
    expect(sim.integrity).toEqual([]);
    const s = sim.physicalSummary();
    expect(s.displacement.x).toBeGreaterThan(10); // 0.3 m × 10 rad/s ≈ 3 m/s
    expect(sim.probe.kinematics('machine')!.vx).toBeCloseTo(3, 0);
    expect(sim.probe.measure('groundContacts')).toBe(2);
    expect(sim.probe.touching('machine', 'terrain')).toBe(true);
    expect(sim.probe.touching('part:chassis', 'terrain')).toBe(false);
    expect(s.energyUsed).toBeGreaterThan(0);
    expect(sim.probe.measure('uprightness')).toBeGreaterThan(0.95);
    sim.dispose();
  });

  it('gear coupling holds the ratio between two revolute joints', () => {
    const spec = zeroG({ mounts: [{ id: 'a', on: 'ground', position: { x: 0, y: 0 } }, { id: 'b', on: 'ground', position: { x: 2, y: 0 } }] });
    const g = genome([wheel('ga', 0, 0, 0.5, { kind: 'gear', teeth: 20 } as never), wheel('gb', 2, 0, 0.25, { layer: 1, density: 400 })], [
      revolute('ja', 'mount:a', 'ga', 0, 0, 0, 0, { motor: { mode: 'velocity', maxTorque: 100, maxSpeed: 3, controller: 'c' } } as Partial<JointGene>),
      revolute('jb', 'mount:b', 'gb', 0, 0, 0, 0),
    ], { controllers: [{ id: 'c', kind: 'constant', value: 1 }], gears: [{ id: 'g1', jointA: 'ja', jointB: 'jb', ratio: -2 }] });
    const sim = createSimulation(spec, g, { seed: 1 });
    run(sim, 240);
    const wa = sim.probe.jointSpeed('ja'), wb = sim.probe.jointSpeed('jb');
    expect(wa).toBeCloseTo(3, 1);
    expect(wb / wa).toBeCloseTo(-2, 2);
    const qa = sim.probe.jointPosition('ja'), qb = sim.probe.jointPosition('jb');
    expect(qb / qa).toBeCloseTo(-2, 2);
    expect(sim.integrity).toEqual([]);
    expect(sim.scene.gears).toEqual([{ jointA: 0, jointB: 1, ratio: -2 }]);
    sim.dispose();
  });
});

describe('determinism', () => {
  const trace = (g: Genome, seed: number) => {
    const spec = challenge({ events: [{ at: 1, type: 'impulse', target: 'machine', impulse: { x: 50, y: 200 }, jitter: 0.5 }] });
    spec.simulation.duration = 3;
    const sim = createSimulation(spec, g, { seed });
    const out: number[] = [];
    while (sim.step()) { const f = sim.frame(); out.push(...f.transforms, ...f.energy); }
    sim.dispose();
    return out;
  };
  it('same inputs → bit-identical results; seed changes event jitter', () => {
    const a = trace(carGenome(-1), 7), b = trace(carGenome(-1), 7), c = trace(carGenome(-1), 8);
    expect(a.length).toBe(b.length);
    expect(a.every((v, i) => Object.is(v, b[i]))).toBe(true);
    expect(a.some((v, i) => v !== c[i])).toBe(true);
  });
});

describe('events', () => {
  const box = (id: string, x: number, y: number, extra = {}) => ({ id, body: 'dynamic' as const, shapes: [{ type: 'box' as const, width: 0.4, height: 0.4 }], pose: { x, y, angle: 0 }, material: 'box', tags: ['cargo'], ...extra });

  it('impulse, force, setGravity, setWind, remove, release and setMotion', () => {
    const spec = challenge({
      objects: [
        box('a', -5, 0.2), box('b', 5, 0.2),
        { id: 'shelf', body: 'static', shapes: [{ type: 'box', width: 0.4, height: 0.4 }], pose: { x: 0, y: 5, angle: 0 }, material: 'box' },
        { id: 'plat', body: 'kinematic', shapes: [{ type: 'box', width: 1, height: 0.2 }], pose: { x: 10, y: 3, angle: 0 }, material: 'box' },
        box('c', -10, 0.2, { tags: [] }),
      ],
      events: [
        { at: 0.5, type: 'impulse', target: 'object:a', impulse: { x: 0, y: 40 } },
        { at: 0.5, type: 'force', target: 'b', force: { x: 0, y: 200 }, duration: 0.5 },
        { at: 1, type: 'releaseObject', object: 'shelf' },
        { at: 1, type: 'removeObject', object: 'c' },
        { at: 1, type: 'setMotion', object: 'plat', motion: { type: 'linear', velocity: { x: 1, y: 0 } } },
        { at: 2, type: 'setGravity', gravity: { x: 0, y: 0 } },
        { at: 2, type: 'setWind', wind: { x: 5, y: 0 } },
      ],
    });
    spec.simulation.duration = 3;
    const sim = createSimulation(spec, null, { seed: 1 });
    let aMaxY = 0, bMaxY = 0;
    while (sim.step()) {
      aMaxY = Math.max(aMaxY, sim.probe.kinematics('object:a')!.y);
      bMaxY = Math.max(bMaxY, sim.probe.kinematics('object:b')!.y);
      if (Math.abs(sim.time - 0.9) < 1e-6) expect(sim.probe.kinematics('object:c')).not.toBeNull();
    }
    expect(aMaxY).toBeGreaterThan(1);    // 40 N·s on 8 kg → 5 m/s up
    expect(bMaxY).toBeGreaterThan(0.5);  // 200 N up on 8 kg box for 0.5 s
    expect(sim.probe.kinematics('object:c')).toBeNull();
    expect(sim.probe.kinematics('object:shelf')!.y).toBeLessThan(1);  // released and fell
    expect(sim.probe.kinematics('object:plat')!.x).toBeCloseTo(12, 1); // moved 1 m/s for 2 s
    expect(sim.probe.kinematics('object:a')!.vx).toBeGreaterThan(0.5); // wind in zero gravity
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('disableMotor and breakJoint (by sorted index and random)', () => {
    const spec = challenge({ events: [{ at: 0.5, type: 'disableMotor', motor: 0 }, { at: 1, type: 'breakJoint', joint: 'random' }] });
    const sim = createSimulation(spec, carGenome(-1), { seed: 1 });
    run(sim, 30);
    expect(sim.probe.measure('activeMotors')).toBe(2);
    run(sim, 60);
    expect(sim.probe.measure('activeMotors')).toBe(1);
    run(sim, 60);
    expect(sim.probe.measure('brokenJoints')).toBe(1);
    sim.dispose();
  });

  it('breakForce breaks an overloaded joint', () => {
    const spec = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 4 } }] });
    const g = genome([weight('w', 0, 3, 0.2, { density: 2000 })], [{ id: 'rope', kind: 'distance', a: { mount: 'm' }, b: { part: 'w' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, length: 1, breakForce: 5000 }]);
    const ok = createSimulation(spec, g, { seed: 1 });
    run(ok, 120);
    expect(ok.probe.measure('brokenJoints')).toBe(0);
    expect(ok.probe.measure('peakJointForce')).toBeCloseTo(2000 * Math.PI * 0.04 * 9.81, -1); // ≈ m g
    ok.dispose();
    (g.joints[0] as { breakForce: number }).breakForce = 1000; // m g ≈ 2465 N
    const br = createSimulation(spec, g, { seed: 1 });
    run(br, 120);
    expect(br.probe.measure('brokenJoints')).toBe(1);
    expect(br.probe.kinematics('part:w')!.y).toBeLessThan(1);
    br.dispose();
  });
});

describe('probe', () => {
  it('touching, regions, tags, contact force, fragile, world joint drive with unwrapped angle', () => {
    const spec = challenge({
      objects: [
        { id: 'egg', body: 'dynamic', shapes: [{ type: 'circle', radius: 0.2 }], pose: { x: -3, y: 2, angle: 0 }, material: 'box', tags: ['cargo', 'fragile'], fragile: { maxAcceleration: 200 } },
        { id: 'crate', body: 'dynamic', shapes: [{ type: 'box', width: 0.5, height: 0.5 }], pose: { x: 3, y: 0.25, angle: 0 }, material: 'box', tags: ['cargo'] },
        { id: 'rotor', body: 'dynamic', shapes: [{ type: 'box', width: 1, height: 0.1 }], pose: { x: 0, y: 6, angle: 0 }, material: 'box', collidesWithMachine: false },
        { id: 'zone', body: 'static', sensor: true, shapes: [{ type: 'box', width: 2, height: 2 }], pose: { x: 3, y: 1, angle: 0 }, material: 'box' },
      ],
      joints: [{ id: 'shaft', kind: 'revolute', a: 'ground', b: 'rotor', anchorA: { x: 0, y: 6 }, anchorB: { x: 0, y: 0 }, drive: { speed: 4, maxTorque: 50 } }],
      regions: [
        { id: 'goal', role: 'target', shape: { type: 'box', width: 2, height: 2 }, pose: { x: 3, y: 1, angle: 0 } },
        { id: 'onRotor', role: 'info', shape: { type: 'circle', radius: 0.3 }, pose: { x: 0.4, y: 0, angle: 0 }, attachedTo: 'rotor' },
      ],
    });
    spec.simulation.duration = 3;
    const sim = createSimulation(spec, null, { seed: 1 });
    expect(sim.probe.objectsWithTag('cargo')).toEqual(['egg', 'crate']);
    run(sim);
    const p = sim.probe;
    expect(p.touching('object:crate', 'terrain')).toBe(true);
    expect(p.touching('terrain', 'tag:cargo')).toBe(true);
    expect(p.contactForce('object:crate', 'terrain')).toBeCloseTo(p.mass('object:crate') * 9.81, 0);
    expect(p.touching('object:crate', 'object:zone')).toBe(true); // sensor overlap
    expect(p.touching('object:crate', 'object:egg')).toBe(false);
    expect(p.inRegion('object:crate', 'goal')).toBe(true);
    expect(p.inRegion('object:egg', 'goal')).toBe(false);
    expect(p.fractionInRegion('tag:cargo', 'goal')).toBe(0.5);
    expect(p.mass('tag:cargo')).toBeCloseTo(p.mass('object:egg') + p.mass('object:crate'), 6);
    expect(p.broken('object:egg')).toBe(true);   // dropped 1.8 m onto hard ground
    expect(p.broken('object:crate')).toBe(false);
    // drive spins the rotor ≈ 4 rad/s; angle is cumulative
    expect(p.jointSpeed('shaft')).toBeCloseTo(4, 1);
    expect(p.jointPosition('joint:shaft')).toBeGreaterThan(2 * Math.PI);
    const reg = p.kinematics('region:onRotor')!;
    expect(Math.hypot(reg.x - 0, reg.y - 6)).toBeCloseTo(0.4, 3);
    expect(Math.hypot(reg.vx, reg.vy)).toBeCloseTo(1.6, 1);
    const b = p.bounds('object:crate')!;
    expect(b[2] - b[0]).toBeCloseTo(0.5, 2);
    expect(p.kinematics('nope')).toBeNull();
    expect(p.mass('object:nope')).toBe(0);
    expect(p.inRegion('machine', 'goal')).toBe(false);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('settle phase: negative time, motors off', () => {
    const spec = challenge();
    spec.simulation.settleTime = 0.5;
    spec.simulation.duration = 1;
    const sim = createSimulation(spec, carGenome(-1), { seed: 1 });
    expect(sim.time).toBeCloseTo(-0.5, 9);
    run(sim, 59);
    expect(sim.time).toBeLessThan(0);
    expect(sim.probe.measure('energyUsed')).toBe(0);
    expect(Math.abs(sim.probe.kinematics('machine')!.vx)).toBeLessThan(0.05);
    const n = run(sim);
    expect(n).toBe(121);
    expect(sim.time).toBeCloseTo(1, 9);
    expect(sim.probe.measure('energyUsed')).toBeGreaterThan(0);
    sim.dispose();
  });

  it('frame, scene, signals and behaviour follow the contracts', () => {
    const g = carGenome(-1);
    g.sensors.push({ id: 'tilt', kind: 'tilt', part: 'chassis' }, { id: 'range', kind: 'distance', part: 'chassis', origin: { x: 0, y: -0.1 }, direction: -Math.PI / 2, range: 2 });
    const sim = createSimulation(challenge(), g, { seed: 1 });
    run(sim, 60);
    const f = sim.frame();
    const nb = sim.scene.bodies.length;
    expect(nb).toBe(6 + 1); // 6 parts + floor
    expect(f.transforms.length).toBe(nb * 3);
    expect(f.velocities.length).toBe(nb * 3);
    expect(f.jointState.length).toBe(sim.scene.joints.length * 4);
    expect(f.energy.length).toBe(5);
    expect(f.contacts.length % 5).toBe(0);
    expect(f.contacts.length).toBeGreaterThan(0);
    expect(f.transforms[nb * 3 - 2]).toBeCloseTo(-0.5, 6); // floor pose
    const sig = sim.signals();
    expect(Object.keys(sig)).toEqual(['tilt', 'range', 'c']);
    expect(sig.range).toBeGreaterThan(0.1); expect(sig.range).toBeLessThan(0.3); // ≈ 0.35 m / 2 m
    expect(sig.c).toBe(-1);
    const bh = sim.behavior();
    expect(bh.length).toBe(BEHAVIOR_DIMS);
    expect(bh.every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(sim.scene.joints.filter((j) => j.motorised).length).toBe(2);
    sim.dispose();
    expect(sim.step()).toBe(false);
  });

  it('challenge-only preview (genome = null)', () => {
    const sim = createSimulation(challenge(), null, { seed: 1 });
    expect(sim.scene.genomeId).toBeNull();
    expect(sim.probe.kinematics('machine')).toBeNull();
    expect(sim.probe.measure('mass')).toBe(0);
    run(sim, 10);
    expect(sim.behavior()).toEqual(new Array(BEHAVIOR_DIMS).fill(0));
    sim.dispose();
  });

  it('documents itself', () => {
    expect(PHYSICS_INFO.solverIterations).toBeGreaterThan(0);
    expect(PHYSICS_INFO.gears).toMatch(/velocity coupling/);
  });
});
