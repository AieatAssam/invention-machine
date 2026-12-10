import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, createSimulation } from './index';
import type { PhysicsSimulation } from './simulation';
import { Rng, type Genome, type JointGene, type PartGene, type ChallengeSpec } from '../core';
import { challenge, genome, plate, beam, wheel, weight, revolute, carGenome, run } from './test-fixtures';

beforeAll(async () => { await initPhysics(); });

const flagsOf = (spec: ChallengeSpec, g: Genome | null, steps = 2000) => {
  const sim = createSimulation(spec, g, { seed: 1 });
  run(sim, steps);
  const out = { flags: [...sim.integrity], sim };
  sim.dispose();
  return out;
};
type Internals = { bodies: { rb: { setLinvel(v: { x: number; y: number }, w: boolean): void; setTranslation(v: { x: number; y: number }, w: boolean): void } }[] };

describe('integrity monitor — crafted exploits', () => {
  it('invalid-genome: outside envelope, deep terrain overlap, bad references, NaN, limits (never throws)', () => {
    const cases: [string, Genome][] = [
      ['envelope', genome([plate('p', 0, 30, 0.5, 0.5)])],
      ['terrain', genome([plate('p', 0, 0, 1, 1)])],
      ['ref', genome([plate('p', 0, 2, 1, 1)], [revolute('j', 'p', 'ghost', 0, 0, 0, 0)])],
      ['nan', genome([plate('p', Number.NaN, 2, 1, 1)])],
      ['dim', genome([plate('p', 0, 2, -1, 1)])],
      ['mount', genome([plate('p', 0, 2, 1, 1)], [revolute('j', 'mount:nope', 'p', 0, 0, 0, 0)])],
      ['mass', genome([plate('p', 0, 2, 5, 5, { density: 8000 })])],
      ['self', genome([plate('p', 0, 2, 1, 1)], [revolute('j', 'p', 'p', 0, 0, 0, 0)])],
      ['polygon', genome([{ id: 'q', kind: 'polygon', x: 0, y: 2, angle: 0, density: 100, friction: 0.5, restitution: 0, layer: 0, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }] }])],
      ['gear', genome([wheel('a', 0, 2, 0.3), wheel('b', 1, 2, 0.3)], [], { gears: [{ id: 'g', jointA: 'x', jointB: 'y', ratio: 2 }] })],
    ];
    for (const [name, g] of cases) {
      const sim = createSimulation(challenge(), g, { seed: 1 }) as PhysicsSimulation;
      expect(sim.integrity, name).toEqual(['invalid-genome']);
      expect(sim.done, name).toBe(true);
      expect(sim.invalidReason, name).toBeTruthy();
      expect(sim.step()).toBe(false);
      expect(sim.behavior().length).toBe(8);
      sim.frame(); sim.physicalSummary(); sim.signals();
      sim.dispose();
    }
  });

  it('penetration: parts spawned inside each other', () => {
    const { flags, sim } = flagsOf(challenge(), genome([plate('a', 0, 1, 1, 1), plate('b', 0.1, 1.1, 1, 1)]));
    expect(flags).toContain('penetration');
    expect(sim.probe.measure('maxPenetration')).toBeGreaterThan(0.5);
  });

  it('parts on different layers may overlap freely', () => {
    const { flags } = flagsOf(challenge(), genome([plate('a', 0, 1, 1, 1), plate('b', 0.1, 1.1, 1, 1, { layer: 1 })]), 240);
    expect(flags).toEqual([]);
  });

  it('penetration: a part crushed by a kinematic press', () => {
    const spec = challenge({ objects: [{ id: 'press', body: 'kinematic', shapes: [{ type: 'box', width: 3, height: 0.5 }], pose: { x: 0, y: 2, angle: 0 }, material: 'box', motion: { type: 'linear', velocity: { x: 0, y: -1 } } }] });
    expect(flagsOf(spec, genome([plate('a', 0, 0.25, 1, 0.5)])).flags).toContain('penetration');
  });

  it('joint-violation: a beam pinned to the ground and to a mount that drives away', () => {
    const spec = challenge({
      mounts: [{ id: 'g', on: 'ground', position: { x: 0, y: 3 } }, { id: 'k', on: 'mover', position: { x: 0, y: 0 } }],
      objects: [{ id: 'mover', body: 'kinematic', shapes: [{ type: 'circle', radius: 0.1 }], pose: { x: 1, y: 3, angle: 0 }, material: 'box', collidesWithMachine: false, motion: { type: 'linear', velocity: { x: 2, y: 0 } } }],
    });
    const g = genome([beam('b', 0.5, 3, 1, 0.1)], [revolute('j1', 'mount:g', 'b', 0, 0, -0.5, 0), revolute('j2', 'mount:k', 'b', 0, 0, 0.5, 0)]);
    expect(flagsOf(spec, g).flags).toContain('joint-violation');
  });

  it('overspeed / explosion: a part welded to a kinematic object that wraps back', () => {
    const spec = challenge({
      mounts: [{ id: 'k', on: 'mover', position: { x: 0, y: 0 } }],
      objects: [{ id: 'mover', body: 'kinematic', shapes: [{ type: 'circle', radius: 0.1 }], pose: { x: 0, y: 3, angle: 0 }, material: 'box', collidesWithMachine: false, motion: { type: 'linear', velocity: { x: 3, y: 0 }, wrapDistance: 5 } }],
    });
    const g = genome([plate('p', 0, 3, 0.5, 0.5)], [{ id: 'w', kind: 'weld', a: { mount: 'k' }, b: { part: 'p' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 } }]);
    const { flags } = flagsOf(spec, g);
    expect(flags).toContain('overspeed');
    expect(flags).toContain('explosion');
  });

  it('overspeed: absurd event impulse', () => {
    const spec = challenge({ events: [{ at: 0.1, type: 'impulse', target: 'machine', impulse: { x: 1e6, y: 0 } }] });
    expect(flagsOf(spec, genome([plate('p', 0, 3, 0.5, 0.5)])).flags).toContain('overspeed');
  });

  it('out-of-bounds: machine falls out of the world', () => {
    expect(flagsOf(challenge({ terrain: [] }), genome([plate('p', 0, 3, 0.5, 0.5)])).flags).toEqual(['out-of-bounds']);
  });

  const zeroG = () => challenge({ world: { bounds: { min: { x: -50, y: -50 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: 0 } }, terrain: [] });

  it('energy-gain: velocity injected from outside the accounted actuators', () => {
    const sim = createSimulation(zeroG(), genome([plate('p', 0, 2, 1, 1, { density: 500 })]), { seed: 1 });
    run(sim, 10);
    (sim as unknown as Internals).bodies[0].rb.setLinvel({ x: 20, y: 0 }, true); // 100 kJ from nowhere, below the explosion threshold
    run(sim, 30);
    expect(sim.integrity).toContain('energy-gain');
    expect(sim.integrity).not.toContain('explosion');
    sim.dispose();
  });

  it('teleport: position jump inconsistent with velocity', () => {
    const sim = createSimulation(zeroG(), genome([plate('p', 0, 2, 1, 1)]), { seed: 1 });
    run(sim, 10);
    (sim as unknown as Internals).bodies[0].rb.setTranslation({ x: 10, y: 2 }, true);
    run(sim, 5);
    expect(sim.integrity).toContain('teleport');
    sim.dispose();
  });

  it('nan: non-finite state ends the simulation', () => {
    const sim = createSimulation(zeroG(), genome([plate('p', 0, 2, 1, 1)]), { seed: 1 });
    run(sim, 10);
    // Rapier sanitises non-finite velocities itself, but not positions.
    (sim as unknown as Internals).bodies[0].rb.setTranslation({ x: Number.NaN, y: 2 }, true);
    run(sim, 5);
    expect(sim.integrity).toContain('nan');
    expect(sim.done).toBe(true);
    expect(sim.step()).toBe(false);
    for (const v of sim.behavior()) expect(Number.isFinite(v)).toBe(true);
    sim.dispose();
  });
});

describe('speculative contacts cover the per-step motion (no transient wall penetration)', () => {
  // Rapier only creates contacts between colliders closer than its prediction distance at the start of a step
  // (fixed 0.02 m by default). A body whose surface moves further than that in one step entered static walls
  // before the solver saw the contact: a 0.69 × 0.51 m plate (too thick for CCD) swung at 3 m/s + 9 rad/s by a
  // motor ended 6.5 cm inside the wall of the adversarial sealed box. The distance now follows the step's sweep.
  // A 0.7 × 0.5 m box (thicker than the CCD threshold) thrown and spun at a wall face (x = 2), zero gravity, from a
  // grid of start offsets (the result depends on where the step boundaries fall). With the fixed 0.02 m distance
  // these reached x = 2.023 (3 m/s, 9 rad/s), 2.045 (10 m/s, 40 rad/s, dt 1/240) and 2.050 (6 m/s, no spin).
  const cases: [number, number, number][] = [[3, -9, 1 / 60], [3, 9, 1 / 60], [6, 0, 1 / 60], [5, -20, 1 / 60], [10, -40, 1 / 240]];
  for (const [v, w, dt] of cases) {
    it(`box at ${v} m/s, ${w} rad/s (dt 1/${Math.round(1 / dt)}) never enters the wall by more than 2 mm`, () => {
      let worst = -Infinity;
      for (let y0 = 1.5; y0 <= 2.501; y0 += 0.1) for (const x0 of [0.9, 1.0, 1.1]) {
        const spec = challenge({
          world: { bounds: { min: { x: -10, y: -10 }, max: { x: 10, y: 10 } }, gravity: { x: 0, y: 0 } },
          terrain: [{ id: 'wall', shape: { type: 'box', width: 1, height: 6 }, pose: { x: 2.5, y: 2, angle: 0 }, material: 'ground' }],
          objects: [{ id: 'p', body: 'dynamic', material: 'box', shapes: [{ type: 'box', width: 0.7, height: 0.5 }], pose: { x: x0, y: y0, angle: 0 }, velocity: { x: v, y: 0, angular: w } }],
          simulation: { duration: 0.6, timestep: dt, settleTime: 0 },
        });
        const sim = createSimulation(spec, null, { seed: 1 });
        while (!sim.done) { if (!sim.step()) break; const b = sim.probe.bounds('object:p'); if (b) worst = Math.max(worst, b[2]); }
        expect(sim.integrity).toEqual([]);
        sim.dispose();
      }
      expect(worst).toBeGreaterThan(1.99); // it reached the wall
      expect(worst).toBeLessThan(2.002);
    });
  }
});

describe('integrity monitor — no false positives on legitimate scenes', () => {
  const legit: [string, () => [ChallengeSpec, Genome | null]][] = [
    ['car 10 s', () => { const s = challenge(); s.simulation.duration = 10; return [s, carGenome(-1, 200)]; }],
    ['bouncy ball', () => [challenge(), genome([wheel('b', 0, 6, 0.3, { restitution: 0.9 })])]],
    ['small fast pebble', () => [challenge(), genome([weight('b', 0, 15, 0.03, { density: 8000 })])]],
    ['pendulum chain', () => {
      const s = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 6 } }] });
      const parts = [beam('l1', 0.5, 6, 1, 0.08), beam('l2', 1.5, 6, 1, 0.08), beam('l3', 2.5, 6, 1, 0.08, { density: 1000 })];
      return [s, genome(parts, [revolute('j1', 'mount:m', 'l1', 0, 0, -0.5, 0), revolute('j2', 'l1', 'l2', 0.5, 0, -0.5, 0), revolute('j3', 'l2', 'l3', 0.5, 0, -0.5, 0)])];
    }],
    ['kinematic lift carrying a car and boxes', () => {
      const s = challenge({ objects: [
        { id: 'lift', body: 'kinematic', shapes: [{ type: 'box', width: 6, height: 0.2 }], pose: { x: 0, y: -0.1, angle: 0 }, material: 'ground', motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 1, frequency: 0.3 } },
        { id: 'box', body: 'dynamic', shapes: [{ type: 'box', width: 0.4, height: 0.4 }], pose: { x: 2, y: 0.25, angle: 0 }, material: 'box' },
      ] });
      s.terrain = [];
      s.simulation.duration = 8;
      return [s, carGenome(0)];
    }],
    ['conveyor (wrapping linear kinematic) pushing boxes', () => {
      const s = challenge({ objects: [
        { id: 'pusher', body: 'kinematic', shapes: [{ type: 'box', width: 0.2, height: 1 }], pose: { x: -4, y: 0.5, angle: 0 }, material: 'box', motion: { type: 'linear', velocity: { x: 2, y: 0 }, wrapDistance: 8 } },
        { id: 'b1', body: 'dynamic', shapes: [{ type: 'box', width: 0.4, height: 0.4 }], pose: { x: -2, y: 0.2, angle: 0 }, material: 'box' },
      ] });
      s.simulation.duration = 8;
      return [s, null];
    }],
    ['spring-damper suspension', () => {
      const s = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 4 } }] });
      return [s, genome([weight('w', 0, 3, 0.2, { density: 1000 })], [{ id: 's', kind: 'spring', a: { mount: 'm' }, b: { part: 'w' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, restLength: 1, stiffness: 20000, damping: 50 }])];
    }],
    ['world drive rotor smashing boxes + wind + drag', () => {
      const s = challenge({
        world: { bounds: { min: { x: -50, y: -20 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: -9.81 }, wind: { x: 8, y: 0 }, airDrag: 0.2 },
        objects: [
          { id: 'rotor', body: 'dynamic', shapes: [{ type: 'box', width: 2, height: 0.2 }], pose: { x: 3, y: 1.2, angle: 0 }, material: 'box' },
          { id: 'b1', body: 'dynamic', shapes: [{ type: 'box', width: 0.3, height: 0.3 }], pose: { x: 3, y: 0.15, angle: 0 }, material: 'box' },
          { id: 'b2', body: 'dynamic', shapes: [{ type: 'circle', radius: 0.15 }], pose: { x: -3, y: 0.15, angle: 0 }, material: 'box' },
        ],
        joints: [{ id: 'shaft', kind: 'revolute', a: 'ground', b: 'rotor', anchorA: { x: 3, y: 1.2 }, anchorB: { x: 0, y: 0 }, drive: { speed: 6, maxTorque: 300, onTime: 1, offTime: 0.5 }, load: { viscous: 1, coulomb: 2 } }],
      });
      s.simulation.duration = 6;
      return [s, carGenome(-0.5)];
    }],
    ['geared motor train with position-controlled arm', () => {
      const s = challenge({ mounts: [{ id: 'a', on: 'ground', position: { x: 0, y: 3 } }, { id: 'b', on: 'ground', position: { x: 1, y: 3 } }] });
      const g = genome([wheel('ga', 0, 3, 0.3, { layer: 1 }), wheel('gb', 1, 3, 0.15, { layer: 2 }), beam('arm', 1.5, 3, 1, 0.1, { layer: 3 })], [
        revolute('ja', 'mount:a', 'ga', 0, 0, 0, 0, { motor: { mode: 'velocity', maxTorque: 300, maxSpeed: 4, controller: 'osc' } } as Partial<JointGene>),
        revolute('jb', 'mount:b', 'gb', 0, 0, 0, 0),
        { id: 'w', kind: 'weld', a: { part: 'gb' }, b: { part: 'arm' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.5, y: 0 } },
      ], { controllers: [{ id: 'osc', kind: 'oscillator', waveform: 'square', amplitude: 1, frequency: 0.5, phase: 0, offset: 0 }], gears: [{ id: 'g', jointA: 'ja', jointB: 'jb', ratio: -2 }] });
      return [s, g];
    }],
    ['heightfield and polyline terrain', () => {
      const s = challenge({ terrain: [
        { id: 'hills', shape: { type: 'heightfield', heights: Array.from({ length: 40 }, (_, i) => 0.3 * Math.sin(i / 3)), spacing: 0.5 }, pose: { x: -2, y: 0, angle: 0 }, material: 'ground' },
        { id: 'ramp', shape: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 5, y: 1 }, { x: 8, y: 0 }] }, pose: { x: 20, y: 0, angle: 0 }, material: 'ground' },
        { id: 'floor', shape: { type: 'box', width: 100, height: 1 }, pose: { x: 0, y: -1.5, angle: 0 }, material: 'ground' },
      ] });
      s.build.spawn = { x: 0, y: 1, angle: 0 };
      s.simulation.duration = 8;
      return [s, carGenome(-1, 150)];
    }],
  ];
  for (const [name, mk] of legit) {
    it(name, () => {
      const [spec, g] = mk();
      const { flags } = flagsOf(spec, g, 1e6);
      expect(flags).toEqual([]);
    });
  }

  it('random motorised linkages (tree topologies, oscillating motors) stay clean', () => {
    const rng = new Rng(1234);
    let flagged = 0, total = 0;
    const counts: Record<string, number> = {};
    for (let n = 0; n < 30; n++) {
      const parts: PartGene[] = [plate('body', 0, 1.2, rng.range(0.6, 1.5), rng.range(0.1, 0.4))];
      const joints: JointGene[] = [];
      const ctrls = [];
      const limbs = rng.int(1, 4);
      for (let k = 0; k < limbs; k++) {
        const side = k % 2 ? 1 : -1, len = rng.range(0.3, 0.9);
        const ax = side * rng.range(0.1, 0.3);
        parts.push(beam(`leg${k}`, ax, 1.2 - len / 2, len, rng.range(0.04, 0.12), { angle: -Math.PI / 2, layer: 1 + (k % 3), density: rng.range(50, 800) }));
        ctrls.push({ id: `o${k}`, kind: 'oscillator' as const, waveform: rng.pick(['sine', 'square', 'triangle'] as const), amplitude: 1, frequency: rng.range(0.3, 2), phase: rng.range(0, 6), offset: 0 });
        joints.push(revolute(`j${k}`, 'body', `leg${k}`, ax, 0, len / 2, 0, {
          limits: [-1, 1], motor: { mode: rng.bool() ? 'position' : 'velocity', maxTorque: rng.range(20, 400), maxSpeed: rng.range(2, 15), controller: `o${k}` },
        } as Partial<JointGene>));
      }
      const spec = challenge();
      spec.simulation.duration = 6;
      const { flags } = flagsOf(spec, genome(parts, joints, { controllers: ctrls }), 1e6);
      total++;
      if (flags.length) { flagged++; for (const f of flags) counts[f] = (counts[f] ?? 0) + 1; }
    }
    expect(flagged, JSON.stringify(counts)).toBe(0);
  });
});

describe('robustness', () => {
  it('never throws on weird-but-JSON-valid genomes', () => {
    const rng = new Rng(99);
    const junk = (): unknown => rng.pick([0, -1, 1e9, -1e9, 0.5, 'x', null, true, [], {}, 1e-12, 3]);
    const kinds = ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon', 'blob'];
    for (let n = 0; n < 200; n++) {
      const parts = Array.from({ length: rng.int(0, 6) }, (_, i) => ({
        id: rng.bool(0.9) ? `p${i}` : junk(), kind: rng.pick(kinds), x: rng.bool(0.8) ? rng.range(-3, 3) : junk(), y: rng.bool(0.8) ? rng.range(0, 5) : junk(), angle: rng.range(-4, 4),
        density: junk(), friction: junk(), restitution: junk(), layer: junk(), length: rng.bool() ? rng.range(0, 2) : junk(), thickness: junk(), width: rng.range(-1, 2), height: junk(),
        radius: rng.bool() ? rng.range(-0.5, 1) : junk(), teeth: junk(), baseRadius: junk(), lobeRadius: rng.range(0, 1), eccentricity: junk(),
        vertices: rng.bool() ? [{ x: 0, y: 0 }, { x: rng.range(-1, 1), y: 0 }, { x: 0, y: rng.range(-1, 1) }] : junk(),
      }));
      const ref = () => (rng.bool(0.8) ? { part: `p${rng.int(0, 6)}` } : rng.bool() ? { mount: 'm' } : junk());
      const joints = Array.from({ length: rng.int(0, 6) }, (_, i) => ({
        id: `j${i}`, kind: rng.pick(['revolute', 'prismatic', 'weld', 'spring', 'distance', 'glue']), a: ref(), b: ref(), anchorA: rng.bool() ? { x: 0, y: 0 } : junk(), anchorB: { x: rng.range(-1, 1), y: 0 },
        limits: rng.bool() ? [junk(), junk()] : junk(), motor: rng.bool() ? { mode: rng.pick(['velocity', 'position', 'x']), maxTorque: junk(), maxSpeed: junk(), controller: rng.pick(['c0', 'c1', 'zz']) } : junk(),
        axis: rng.bool() ? { x: 0, y: 0 } : { x: 1, y: 1 }, restLength: junk(), stiffness: junk(), damping: junk(), length: junk(), rope: junk(), breakForce: junk(),
      }));
      const g = {
        formatVersion: 1, id: `g${n}`, parts, joints, gears: rng.bool() ? [{ id: 'g', jointA: 'j0', jointB: 'j1', ratio: junk() }] : [],
        sensors: [{ id: 's0', kind: rng.pick(['contact', 'distance', 'jointAngle', 'tilt', 'speed', 'zz']), part: 'p0', joint: 'j0', origin: junk(), direction: junk(), range: junk() }],
        controllers: [
          { id: 'c0', kind: rng.pick(['constant', 'oscillator', 'neuron', 'threshold', 'sequence', 'zz']), value: junk(), waveform: 'sine', amplitude: junk(), frequency: junk(), phase: junk(), offset: junk(), inputs: [{ sensor: 's0', weight: junk() }, { sensor: 'c1', weight: 1 }], bias: junk(), tau: junk(), sensor: 's0', threshold: junk(), hysteresis: junk(), low: junk(), high: junk(), steps: [{ duration: junk(), value: junk() }], loop: junk() },
          { id: 'c1', kind: 'neuron', inputs: [{ sensor: 'c0', weight: 2 }], bias: 0.1, tau: 0.1 },
        ],
        lineage: { parents: [], generation: 0, operator: 'fuzz' },
      } as unknown as Genome;
      const spec = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 2 } }] });
      let sim: ReturnType<typeof createSimulation> | null = null;
      expect(() => { sim = createSimulation(spec, g, { seed: n }); run(sim, 30); sim.frame(); sim.behavior(); sim.physicalSummary(); sim.signals(); }, `genome ${n}`).not.toThrow();
      for (const v of sim!.behavior()) expect(v >= 0 && v <= 1).toBe(true);
      sim!.dispose();
    }
  });
});
