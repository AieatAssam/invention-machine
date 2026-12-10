import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, createSimulation } from './index';
import type { ChallengeSpec } from '../core';
import { challenge } from './test-fixtures';

/**
 * Joint Coulomb load (`load.coulomb` on a challenge joint) must behave as stick-slip friction:
 * a constant effort below the Coulomb limit holds a joint that is at rest; above it the joint
 * accelerates with the net effort (F − F_c). The effort here is a saturated challenge drive
 * (target speed far out of reach → the servo applies exactly ±maxTorque every step).
 */
beforeAll(async () => { await initPhysics(); });

const DT = 1 / 120;

function slider(force: number, coulomb: number, extra: Record<string, unknown> = {}, mass = 2): ChallengeSpec {
  return challenge({
    world: { bounds: { min: { x: -50, y: -50 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: 0 } },
    terrain: [],
    objects: [{ id: 'bolt', body: 'dynamic', material: 'box', mass, shapes: [{ type: 'box', width: 0.3, height: 0.2 }], pose: { x: 0, y: 1, angle: 0 } }],
    joints: [{
      id: 'slide', kind: 'prismatic', a: 'ground', b: 'bolt', anchorA: { x: 0, y: 1 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 },
      drive: { speed: 1000, maxTorque: force }, load: { coulomb }, ...extra,
    }],
  } as Partial<ChallengeSpec>);
}

function hinge(torque: number, coulomb: number, extra: Record<string, unknown> = {}): ChallengeSpec {
  return challenge({
    world: { bounds: { min: { x: -50, y: -50 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: 0 } },
    terrain: [],
    objects: [{ id: 'rotor', body: 'dynamic', material: 'box', mass: 3, shapes: [{ type: 'circle', radius: 0.4 }], pose: { x: 0, y: 1, angle: 0 } }],
    joints: [{
      id: 'axle', kind: 'revolute', a: 'ground', b: 'rotor', anchorA: { x: 0, y: 1 }, anchorB: { x: 0, y: 0 },
      drive: { speed: 1000, maxTorque: torque }, load: { coulomb }, ...extra,
    }],
  } as Partial<ChallengeSpec>);
}

function runFor(spec: ChallengeSpec, joint: string, seconds: number) {
  spec.simulation = { ...spec.simulation, duration: seconds + 0.5, timestep: DT, settleTime: 0 };
  const sim = createSimulation(spec, null, { seed: 1 });
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) sim.step();
  const out = { q: sim.probe.jointPosition(joint), qd: sim.probe.jointSpeed(joint), integrity: sim.integrity };
  sim.dispose();
  return out;
}

describe('joint Coulomb load is stick-slip friction', () => {
  it('prismatic: a force below the Coulomb limit does not move a joint at rest', () => {
    for (const [F, Fc] of [[5, 9], [8.5, 9], [1, 9], [50, 60]]) {
      const r = runFor(slider(F, Fc), 'slide', 2);
      expect(Math.abs(r.q), `F=${F} Fc=${Fc}`).toBeLessThan(1e-3);
      expect(Math.abs(r.qd)).toBeLessThan(1e-3);
      expect(r.integrity).toEqual([]);
    }
  });

  it('prismatic: a force above the Coulomb limit slides with net force F − Fc', () => {
    const m = 2, T = 1;
    for (const [F, Fc] of [[13, 9], [20, 9], [80, 60]]) {
      const r = runFor(slider(F, Fc, {}, m), 'slide', T);
      const a = (F - Fc) / m;
      expect(r.qd, `F=${F} Fc=${Fc}`).toBeGreaterThan(0);
      expect(Math.abs(r.qd - a * T) / (a * T)).toBeLessThan(0.03);
      expect(Math.abs(r.q - 0.5 * a * T * T) / (0.5 * a * T * T)).toBeLessThan(0.05);
      expect(r.integrity).toEqual([]);
    }
  });

  it('revolute: a torque below the Coulomb limit does not turn a joint at rest', () => {
    for (const [T, Tc] of [[1, 2], [1.9, 2], [0.2, 2]]) {
      const r = runFor(hinge(T, Tc), 'axle', 2);
      expect(Math.abs(r.q), `T=${T} Tc=${Tc}`).toBeLessThan(1e-3);
      expect(Math.abs(r.qd)).toBeLessThan(1e-3);
      expect(r.integrity).toEqual([]);
    }
  });

  it('revolute: a torque above the Coulomb limit turns with net torque T − Tc', () => {
    const I = 0.5 * 3 * 0.4 * 0.4, S = 1;
    for (const [T, Tc] of [[3, 2], [5, 2]]) {
      const r = runFor(hinge(T, Tc), 'axle', S);
      const al = (T - Tc) / I;
      expect(r.qd, `T=${T} Tc=${Tc}`).toBeGreaterThan(0);
      expect(Math.abs(r.qd - al * S) / (al * S)).toBeLessThan(0.03);
      expect(Math.abs(r.q - 0.5 * al * S * S) / (0.5 * al * S * S)).toBeLessThan(0.05);
      expect(r.integrity).toEqual([]);
    }
  });

  it('composes with a spring-damper on the same joint: a weak return spring cannot move a stopped bolt', () => {
    // stiffness 100 N/m towards rest: |k·(q − rest)| below / above the 9 N Coulomb load
    const held = runFor(slider(0, 9, { stiffness: 100, damping: 4, rest: 0.05, drive: undefined }), 'slide', 2);
    expect(Math.abs(held.q)).toBeLessThan(1e-3);
    expect(held.integrity).toEqual([]);
    // damping-only joint (spring motor slot taken) + 5 N push vs 9 N Coulomb: holds
    const damped = runFor(slider(5, 9, { stiffness: 0, damping: 4 }), 'slide', 2);
    expect(Math.abs(damped.q)).toBeLessThan(1e-3);
    // a strong spring (20 N at the start) overcomes it and the bolt sticks again inside the friction band
    const spec = slider(0, 9, { stiffness: 100, damping: 4, rest: 0.2, drive: undefined });
    spec.simulation = { ...spec.simulation, duration: 4, timestep: DT, settleTime: 0 };
    const sim = createSimulation(spec, null, { seed: 1 });
    let qMax = 0;
    for (let i = 0; i < 360; i++) { sim.step(); qMax = Math.max(qMax, sim.probe.jointPosition('slide')); }
    const q3 = sim.probe.jointPosition('slide');
    for (let i = 0; i < 60; i++) sim.step();
    const q = sim.probe.jointPosition('slide');
    expect(qMax).toBeGreaterThan(0.1);
    expect(Math.abs(100 * (q - 0.2))).toBeLessThanOrEqual(9 + 0.5); // stuck where the spring force ≤ Fc
    expect(Math.abs(q - q3)).toBeLessThan(1e-3); // and stays stuck
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('composes with joint limits: a slider driven past F_c stops at its limit', () => {
    const r = runFor(slider(20, 9, { limits: [-0.1, 0.25] }), 'slide', 2);
    expect(r.q).toBeGreaterThan(0.24); expect(r.q).toBeLessThan(0.26);
    expect(Math.abs(r.qd)).toBeLessThan(1e-2);
    expect(r.integrity).toEqual([]);
  });

  it('kinetic friction only dissipates: a coasting joint decelerates at Fc/m, stops, and never reverses', () => {
    for (const kind of ['slide', 'axle'] as const) {
      // drive on for 0.5 s (saturated), then off: the joint coasts against Coulomb friction alone
      const spec = kind === 'slide' ? slider(30, 9, { drive: { speed: 1000, maxTorque: 30, onTime: 0.5, offTime: 20 } }) : hinge(5, 2, { drive: { speed: 1000, maxTorque: 5, onTime: 0.5, offTime: 20 } });
      const inertia = kind === 'slide' ? 2 : 0.5 * 3 * 0.4 * 0.4, fc = kind === 'slide' ? 9 : 2;
      spec.simulation = { ...spec.simulation, duration: 4, timestep: DT, settleTime: 0 };
      const sim = createSimulation(spec, null, { seed: 1 });
      for (let i = 0; i < 60; i++) sim.step();
      let prev = sim.probe.jointSpeed(kind), stopAt = -1, qStop = 0, minQd = 0, qMax = -Infinity, back = 0;
      const v0 = prev;
      expect(v0).toBeGreaterThan(0.5);
      for (let i = 60; i < 420; i++) {
        sim.step();
        const qd = sim.probe.jointSpeed(kind);
        const q = sim.probe.jointPosition(kind);
        minQd = Math.min(minQd, qd); qMax = Math.max(qMax, q); back = Math.max(back, qMax - q);
        expect(qd).toBeLessThanOrEqual(prev + 1e-9); // never speeds up (no energy injected)
        if (stopAt < 0 && qd < 1e-6) { stopAt = i; qStop = sim.probe.jointPosition(kind); }
        prev = qd;
      }
      expect(minQd).toBeGreaterThanOrEqual(-1e-6); // never reverses
      expect(back).toBeLessThan(1e-5);
      // deceleration Fc/inertia → stopping time v0·inertia/Fc
      const tStop = (stopAt - 60) * DT, tExp = (v0 * inertia) / fc;
      expect(Math.abs(tStop - tExp)).toBeLessThan(0.03 * tExp + 2 * DT);
      expect(Math.abs(sim.probe.jointPosition(kind) - qStop)).toBeLessThan(1e-4);
      expect(sim.integrity).toEqual([]);
      sim.dispose();
    }
  });

  it('holds a gravity-loaded arm below the limit and lets it fall above it', () => {
    const arm = (coulomb: number): ChallengeSpec => challenge({
      terrain: [],
      objects: [{ id: 'arm', body: 'dynamic', material: 'box', mass: 1, shapes: [{ type: 'box', width: 1, height: 0.05 }], pose: { x: 0.5, y: 2, angle: 0 } }],
      joints: [{ id: 'pin', kind: 'revolute', a: 'ground', b: 'arm', anchorA: { x: 0, y: 2 }, anchorB: { x: -0.5, y: 0 }, load: { coulomb, viscous: 0.1 } }],
    } as Partial<ChallengeSpec>);
    // gravity torque at horizontal = m·g·0.5 = 4.905 N·m
    expect(Math.abs(runFor(arm(5.5), 'pin', 2).q)).toBeLessThan(1e-3);
    expect(runFor(arm(4), 'pin', 1).q).toBeLessThan(-0.3);
  });

  it('is deterministic', () => {
    const trace = (): number[] => {
      const spec = slider(0, 9, { stiffness: 100, damping: 4, rest: 0.2, drive: undefined });
      spec.simulation = { ...spec.simulation, duration: 2, timestep: DT, settleTime: 0 };
      const sim = createSimulation(spec, null, { seed: 3 });
      const out: number[] = [];
      for (let i = 0; i < 240; i++) { sim.step(); out.push(sim.probe.jointPosition('slide'), sim.probe.jointSpeed('slide')); }
      sim.dispose();
      return out;
    };
    expect(trace()).toEqual(trace());
  });
});
