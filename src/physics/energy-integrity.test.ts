/**
 * Energy-consistency fixes of the physics module (see docs/ADVERSARIAL_REPORT.md D2, D5, D6, D7, D8, D11):
 * spring pre-load vs energyBudget, the windowed energy monitor, passive gear couplings, motors on
 * locked joints, power measured / capped at the actuator, the energy-budget cut-out.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, createSimulation } from './index';
import type { PhysicsSimulation } from './simulation';
import { Rng, type ChallengeSpec, type Genome, type JointGene, type PartGene } from '../core';
import { challenge, genome, plate, beam, wheel, revolute, run } from './test-fixtures';

beforeAll(async () => { await initPhysics(); });

const gear = (id: string, x: number, y: number, radius: number, o: Partial<PartGene> = {}): PartGene =>
  ({ id, kind: 'gear', x, y, radius, teeth: 20, angle: 0, density: 100, friction: 0.8, restitution: 0, layer: 0, ...o } as PartGene);
const motor = (maxTorque: number, maxSpeed: number) => ({ motor: { mode: 'velocity' as const, maxTorque, maxSpeed, controller: 'c' } } as Partial<JointGene>);
const on = { controllers: [{ id: 'c', kind: 'constant' as const, value: 1 }] };

/** Zero-g, terrain-free world (nothing dissipates except the machine itself). */
const space = (limits: Partial<ChallengeSpec['build']['limits']> = {}, duration = 4): ChallengeSpec =>
  challenge({ terrain: [], world: { bounds: { min: { x: -100, y: -100 }, max: { x: 100, y: 100 } }, gravity: { x: 0, y: 0 } }, simulation: { duration, timestep: 1 / 60, settleTime: 0 } }, limits);

/** Runs to the end; returns the flags and the largest (KE + elastic − actuator energy) seen. */
function freeEnergy(spec: ChallengeSpec, g: Genome, seed = 1) {
  const sim = createSimulation(spec, g, { seed }) as PhysicsSimulation;
  let maxFree = -Infinity, maxE = 0;
  while (!sim.done) {
    if (!sim.step()) break;
    const p = sim.probe;
    const e = p.measure('kineticEnergy') + p.measure('elasticEnergy');
    maxE = Math.max(maxE, e);
    maxFree = Math.max(maxFree, e - p.measure('energyUsed'));
  }
  const out = { flags: [...sim.integrity], maxFree, maxE, used: sim.probe.measure('energyUsed'), peak: sim.probe.measure('peakPower'), sim };
  sim.dispose();
  return out;
}

const preloaded = (restLength: number, extra: JointGene[] = []): Genome => genome([plate('a', -0.6, 2, 0.4, 0.4), plate('b', 0.6, 2, 0.4, 0.4)], [
  { id: 's', kind: 'spring', a: { part: 'a' }, b: { part: 'b' }, anchorA: { x: 0.2, y: 0 }, anchorB: { x: -0.2, y: 0 }, restLength, stiffness: 1000, damping: 0 } as JointGene,
  ...extra,
]);

describe('D2: spring pre-load is charged against energyBudget', () => {
  it('a machine whose pre-load alone exceeds the budget is rejected (125 J spring, 1 J budget)', () => {
    const spec = space({ energyBudget: 1, allowPreload: true });
    const sim = createSimulation(spec, preloaded(1.3), { seed: 1 }) as PhysicsSimulation;
    expect(sim.integrity).toEqual(['invalid-genome']);
    expect(sim.invalidReason).toMatch(/pre-load.*125\.000 J.*budget/);
    sim.dispose();
  });

  it('a pre-load within the budget is kept and the motors only get the rest', () => {
    // 0.5·1000·0.1² = 5 J of pre-load, 8 J budget → motors may add at most 3 J
    const spec = space({ energyBudget: 8, allowPreload: true });
    const g = preloaded(0.9, [revolute('m', 'a', 'b', 0, 0.2, -1.2, 0.2, motor(50, 20))]);
    g.controllers = on.controllers;
    const r = freeEnergy(spec, g);
    expect(r.flags).toEqual([]);
    expect(r.maxE).toBeGreaterThan(4.9);
    expect(r.used).toBeLessThanOrEqual(3 * 1.001 + 1e-6);
    expect(r.maxE).toBeLessThanOrEqual(8 * 1.02);
  });

  it('without allowPreload every spring starts at its built length / angle / position (zero stored energy)', () => {
    const spec = space({ energyBudget: 1 });
    const g = preloaded(1.3, [
      { id: 't', kind: 'revolute', a: { part: 'a' }, b: { part: 'b' }, anchorA: { x: 0, y: 0.2 }, anchorB: { x: -1.2, y: 0.2 }, stiffness: 500, restAngle: 1.5 } as JointGene,
    ]);
    g.parts.push(plate('c', 0, 3, 0.3, 0.3), plate('d', 0.6, 3, 0.3, 0.3));
    g.joints.push({ id: 'p', kind: 'prismatic', a: { part: 'c' }, b: { part: 'd' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.6, y: 0 }, axis: { x: 1, y: 0 }, stiffness: 500, restPosition: 0.5 } as JointGene);
    const sim = createSimulation(spec, g, { seed: 1 });
    expect(sim.integrity).toEqual([]);
    expect(sim.probe.measure('elasticEnergy')).toBeLessThan(1e-9);
    run(sim, 120);
    expect(sim.integrity).toEqual([]);
    expect(sim.probe.measure('kineticEnergy')).toBeLessThan(1e-6);
    sim.dispose();
  });
});

describe('D5: windowed energy monitor', () => {
  it('flags energy injected after earlier dissipation, even while E stays below the spawn energy', () => {
    // A 100 kg block dropped from 3 m dissipates ≈ 2.9 kJ on impact. Once it rests, ≈ 1 kJ of kinetic
    // energy is injected from outside (as a solver error would). The spawn-baseline check alone never
    // fires (E remains far below E0); the windowed check must.
    const spec = challenge({ simulation: { duration: 4, timestep: 1 / 120, settleTime: 0 } });
    const sim = createSimulation(spec, genome([plate('p', 0, 3.5, 1, 1)]), { seed: 1 });
    run(sim, 300);
    expect(sim.integrity).toEqual([]);
    const rb = (sim as unknown as { bodies: { rb: { setLinvel(v: { x: number; y: number }, w: boolean): void } }[] }).bodies[0].rb;
    for (let i = 0; i < 20 && !sim.done; i++) { rb.setLinvel({ x: 4.5, y: 0 }, true); sim.step(); }
    expect(sim.integrity).toContain('energy-gain');
    sim.dispose();
  });

  it('a slowly dissipating real scene (bouncing, sliding, tumbling) is never flagged', () => {
    const spec = challenge({ simulation: { duration: 8, timestep: 1 / 120, settleTime: 0 } });
    const g = genome([plate('a', 0, 4, 0.5, 0.5, { restitution: 0.9, angle: 0.4 }), wheel('w', 2, 6, 0.4, { restitution: 0.8 }), beam('b', -2, 5, 2, 0.1, { angle: 1 })]);
    const sim = createSimulation(spec, g, { seed: 1 });
    run(sim);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });
});

describe('D6: gear couplings are passive', () => {
  const carrierPair = (torque: number, ratio = -1): Genome => genome([
    beam('carrier', 0, 0, 1.0, 0.1, { density: 350 }),
    gear('g1', -0.5, 0, 0.45, { layer: 1, density: 800 }),
    gear('g2', 0.5, 0, 0.45, { layer: 2, density: 800 }),
  ], [
    revolute('j1', 'carrier', 'g1', -0.5, 0, 0, 0, motor(torque, 2)),
    revolute('j2', 'carrier', 'g2', 0.5, 0, 0, 0),
  ], { gears: [{ id: 'mesh', jointA: 'j1', jointB: 'j2', ratio }], ...on });

  it('a motorised pair on a free-floating light carrier never gains energy (20 … 1500 N·m)', () => {
    for (const torque of [20, 200, 1500]) {
      const r = freeEnergy(space(), carrierPair(torque));
      expect(r.flags, `τ=${torque}`).toEqual([]);
      expect(r.maxFree, `τ=${torque}`).toBeLessThan(0.05);
    }
  });

  it('still holds the ratio on a free carrier (ω₂ ≈ r·ω₁ relative to the carrier)', () => {
    for (const ratio of [-1, -3, 0.5]) {
      const sim = createSimulation(space(), carrierPair(50, ratio), { seed: 1 });
      run(sim, 180);
      const w1 = sim.probe.jointSpeed('j1'), w2 = sim.probe.jointSpeed('j2');
      expect(Math.abs(w1)).toBeGreaterThan(0.2);
      expect(Math.abs(w2 - ratio * w1)).toBeLessThan(0.05 * Math.abs(ratio * w1) + 1e-3);
      sim.dispose();
    }
  });

  it('kinematically inconsistent gear loops are reported and simply jam (no energy gain)', () => {
    const parts = [plate('base', 0, 2, 3, 2.2, { density: 200 }), gear('g1', -0.6, 2, 0.4, { layer: 1 }), gear('g2', 0.6, 2, 0.4, { layer: 2 }), gear('g3', 0, 2.8, 0.4, { layer: 3 })];
    const joints = [
      revolute('j1', 'base', 'g1', -0.6, 0, 0, 0, motor(50, 10)), revolute('j2', 'base', 'g2', 0.6, 0, 0, 0), revolute('j3', 'base', 'g3', 0, 0.8, 0, 0),
    ];
    const loop = (r3: number) => genome(parts, joints, { gears: [{ id: 'm1', jointA: 'j1', jointB: 'j2', ratio: -1 }, { id: 'm2', jointA: 'j2', jointB: 'j3', ratio: -2 }, { id: 'm3', jointA: 'j3', jointB: 'j1', ratio: r3 }], ...on });
    const bad = createSimulation(space(), loop(-2), { seed: 1 }) as PhysicsSimulation;
    expect(bad.warnings.some((w) => /gear m3 .*loop.*jammed/.test(w))).toBe(true);
    bad.dispose();
    const good = createSimulation(space(), loop(0.5), { seed: 1 }) as PhysicsSimulation; // ω2 = −ω1, ω3 = −2·ω2 = 2·ω1, ω1 = 0.5·ω3 ✓
    expect(good.warnings).toEqual([]);
    good.dispose();
    const r = freeEnergy(space(), loop(-2));
    expect(r.flags).toEqual([]);
    expect(r.maxFree).toBeLessThan(0.05);
  });

  it('random gear trains in zero-g never create energy', () => {
    const rng = new Rng(5);
    for (let i = 0; i < 12; i++) {
      const n = rng.int(2, 4);
      const parts = [beam('carrier', 0, 0, 2.4, 0.1, { density: rng.range(20, 400) })];
      const joints: JointGene[] = [];
      for (let k = 0; k < n; k++) {
        const x = -1 + (2 * k) / (n - 1);
        parts.push(gear(`g${k}`, x, 0, rng.range(0.1, 0.4), { layer: 1 + (k % 3), density: rng.range(50, 2000) }));
        joints.push(revolute(`j${k}`, 'carrier', `g${k}`, x, 0, 0, 0, k === 0 || rng.next() < 0.3 ? motor(rng.range(10, 800), rng.range(1, 20)) : {}));
      }
      const gears = Array.from({ length: n - 1 }, (_, k) => ({ id: `m${k}`, jointA: `j${k}`, jointB: `j${k + 1}`, ratio: (rng.next() < 0.5 ? -1 : 1) * rng.range(0.2, 5) }));
      const r = freeEnergy(space({}, 3), genome(parts, joints, { gears, ...on }), i);
      expect(r.flags, `train ${i}`).toEqual([]);
      expect(r.maxFree, `train ${i}`).toBeLessThan(0.05 + 1e-3 * r.used);
    }
  });
});

describe('D8: motors on joints locked by other joints', () => {
  // Two beams joined by a motorised pin AND a second pin (= a weld): the motor cannot move the joint.
  const doublePinned = (secondPin: boolean, breakEvent = false): { spec: ChallengeSpec; g: Genome } => {
    const g = genome([beam('a', 0, 0, 1, 0.1), beam('b', 0.8, 0, 1, 0.1, { layer: 1 })], [
      revolute('m', 'a', 'b', 0.4, 0, -0.4, 0, motor(1500, 6)),
      ...(secondPin ? [revolute('p', 'a', 'b', 0.1, 0, -0.7, 0)] : []),
      { id: 'r', kind: 'distance', a: { part: 'a' }, b: { part: 'b' }, anchorA: { x: 0.4, y: 0 }, anchorB: { x: 0.05, y: 0 }, length: 0.45 } as JointGene, // rod from the pin itself: redundant, not a lock
    ], on);
    const spec = space({ energyBudget: 2 }, 3);
    if (breakEvent) spec.events = [{ at: 1, type: 'breakJoint', joint: 1 }]; // sorted ids: m, p, r → 'p'
    return { spec, g };
  };

  it('a motor on a locked joint is inactive (reported) and the linkage gains no energy', () => {
    const { spec, g } = doublePinned(true);
    const sim = createSimulation(spec, g, { seed: 1 }) as PhysicsSimulation;
    expect(sim.warnings.some((w) => /motor on m cannot move/.test(w))).toBe(true);
    sim.dispose();
    const r = freeEnergy(spec, g);
    expect(r.flags).toEqual([]);
    expect(r.maxFree).toBeLessThan(0.01);
    expect(r.maxE).toBeLessThan(0.01);
  });

  it('a pin plus a rod through the pin is NOT a lock (motor works); breaking the second pin unlocks the motor', () => {
    const free = createSimulation(...(Object.values(doublePinned(false)) as [ChallengeSpec, Genome]), { seed: 1 }) as PhysicsSimulation;
    expect(free.warnings).toEqual([]);
    free.dispose();
    const { spec, g } = doublePinned(true, true);
    const sim = createSimulation(spec, g, { seed: 1 }) as PhysicsSimulation;
    run(sim, 55);
    expect(sim.probe.measure('energyUsed')).toBe(0);
    run(sim, 30); // t ≈ 1.4 s: the event broke 'p' at t = 1 s
    expect(sim.probe.measure('energyUsed')).toBeGreaterThan(0.1);
    expect(Math.abs(sim.probe.jointSpeed('m'))).toBeGreaterThan(0.1);
    run(sim);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });
});

describe('D7 / D11: power and energy measured at the actuators; caps hold', () => {
  const flat = (limits: Partial<ChallengeSpec['build']['limits']>, settleTime = 0.2) => challenge({ simulation: { duration: 3, timestep: 1 / 60, settleTime } }, limits);

  it('Σ power·dt equals energyUsed; peakPower is the largest step power', () => {
    const sim = createSimulation(flat({}), genome([plate('c', 0, 0.55, 1.6, 0.2), wheel('wl', -0.6, 0.3, 0.3), wheel('wr', 0.6, 0.3, 0.3)], [
      revolute('j1', 'c', 'wl', -0.6, -0.25, 0, 0, motor(60, 10)), revolute('j2', 'c', 'wr', 0.6, -0.25, 0, 0, motor(60, 10)),
    ], on), { seed: 1 });
    let sum = 0, peak = 0;
    while (!sim.done) { sim.step(); const p = sim.probe.measure('power'); sum += p * flat({}).simulation.timestep; peak = Math.max(peak, p); }
    expect(sum).toBeCloseTo(sim.probe.measure('energyUsed'), 6);
    expect(sim.probe.measure('peakPower')).toBeCloseTo(peak, 9);
    sim.dispose();
  });

  /** Three motors coupled by two gears on a light carrier; `world` = zero-g space or a flat floor. */
  const gearTrain = (rng: Rng, floor: boolean, settleTime = 0.2) => {
    const maxPower = rng.range(50, 600), energyBudget = rng.range(20, 400);
    const spec = floor ? flat({ maxPower, energyBudget }, settleTime) : space({ maxPower, energyBudget }, 3);
    const r1 = rng.range(0.25, 0.5), r2 = rng.range(0.25, 0.5), sg = rng.next() < 0.5 ? 1 : -1;
    const g = genome([
      plate('c', 0, 1.2, 2, 0.3, { density: rng.range(30, 300) }),
      wheel('wl', -0.8, 0.55, r1, { layer: 1, density: rng.range(50, 800) }), wheel('wr', 0.8, 0.55, r2, { layer: 2, density: rng.range(50, 800) }),
      gear('g', 0, 1.2, 0.2, { layer: 3 }),
    ], [
      revolute('j1', 'c', 'wl', -0.8, -0.65, 0, 0, motor(rng.range(50, 600), rng.range(3, 30))),
      revolute('j2', 'c', 'wr', 0.8, -0.65, 0, 0, motor(rng.range(50, 600), rng.range(3, 30))),
      revolute('j3', 'c', 'g', 0, 0, 0, 0, motor(rng.range(50, 600), rng.range(3, 30))),
    ], {
      gears: [{ id: 'm1', jointA: 'j1', jointB: 'j3', ratio: (sg * r1) / 0.2 }, { id: 'm2', jointA: 'j3', jointB: 'j2', ratio: -0.2 / r2 }],
      controllers: [{ id: 'c', kind: 'oscillator', waveform: 'sine', amplitude: 1, frequency: rng.range(0.3, 2), phase: 0, offset: 0 }],
    });
    return { spec, g, maxPower, energyBudget };
  };

  it('gear-coupled motors: torque transmitted through the gears is in the power prediction (≤ 5 % over maxPower, ≤ 2 % over energyBudget)', () => {
    // Was ×1.27–1.34 over maxPower in this set (D7: the prediction ignored the gear impulses).
    const rng = new Rng(5);
    let worstP = 0, worstE = 0, valid = 0;
    for (let i = 0; i < 16; i++) {
      const { spec, g, maxPower, energyBudget } = gearTrain(rng, false);
      const r = freeEnergy(spec, g, i);
      if (r.flags.length) continue;
      valid++;
      worstP = Math.max(worstP, r.peak / maxPower);
      worstE = Math.max(worstE, r.used / energyBudget);
    }
    expect(valid).toBe(16);
    expect(worstP).toBeLessThanOrEqual(1.05);
    expect(worstE).toBeLessThanOrEqual(1.02);
  });

  it('geared vehicles on the floor: energyBudget holds within 2 %; maxPower is exceeded by > 5 % only on rare contact-transient steps', () => {
    // Contact events (wheels landing, slipping) can change joint speeds within one step in ways no
    // pre-step prediction sees; the feedback then catches up. No systematic overshoot remains.
    const rng = new Rng(11);
    let over = 0, steps = 0, worstE = 0, valid = 0;
    for (let i = 0; i < 12; i++) {
      const { spec, g, maxPower, energyBudget } = gearTrain(rng, true);
      const sim = createSimulation(spec, g, { seed: i });
      while (!sim.done) {
        if (!sim.step()) break;
        if (sim.time > 0) { steps++; if (sim.probe.measure('power') > 1.05 * maxPower) over++; }
      }
      const ok = sim.integrity.length === 0, used = sim.probe.measure('energyUsed');
      sim.dispose();
      if (!ok) continue;
      valid++;
      worstE = Math.max(worstE, used / energyBudget);
    }
    expect(valid).toBeGreaterThan(9);
    expect(over / steps).toBeLessThan(0.005);
    expect(worstE).toBeLessThanOrEqual(1.02);
  });
  it('geared vehicles that have landed: every step within 15 % of maxPower; large overshoot needs a landing at actuation onset', () => {
    // The vehicles above start 0.05–0.3 m above the floor and fall for ≈ 0.25 s, i.e. past the 0.2 s settle phase: the
    // wheels land while the motors start. The landing friction impulse spins a wheel within that step, which no
    // pre-step prediction sees, and the measured step power τ·Δq/dt can then reach ≈ 2.2 × maxPower on that one step
    // (3.4 × with the old fixed 0.02 m speculative-contact distance). Settled for 1 s, the same 30 machines never
    // exceed 1.15 × on any step.
    const settledWorst = (settle: number) => {
      const rng = new Rng(12);
      let worst = 0, valid = 0;
      for (let i = 0; i < 30; i++) {
        const { spec, g, maxPower } = gearTrain(rng, true, settle);
        const sim = createSimulation(spec, g, { seed: i });
        let pk = 0;
        while (!sim.done) { if (!sim.step()) break; if (sim.time > 0) pk = Math.max(pk, sim.probe.measure('power')); }
        const ok = sim.integrity.length === 0;
        sim.dispose();
        if (!ok) continue;
        valid++;
        worst = Math.max(worst, pk / maxPower);
      }
      return { worst, valid };
    };
    const settled = settledWorst(1);
    expect(settled.valid).toBe(30);
    expect(settled.worst).toBeLessThan(1.15);
    const landing = settledWorst(0.2);
    expect(landing.worst).toBeGreaterThan(1.15); // the documented contact-onset limitation (not hidden by the test)
    expect(landing.worst).toBeLessThan(2.5);
  });
});
