import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, createSimulation } from './index';
import { compileControllers, evalControllers } from './control';
import type { JointGene, ControllerGene } from '../core';
import { challenge, genome, plate, beam, wheel, revolute, carGenome, run } from './test-fixtures';

beforeAll(async () => { await initPhysics(); });
const zeroG = (over = {}) => challenge({ world: { bounds: { min: { x: -50, y: -50 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: 0 } }, terrain: [], ...over });

describe('joint conventions', () => {
  it('revolute limits are relative to the built angle (even across ±π)', () => {
    const spec = zeroG({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 0 } }] });
    const g = genome([beam('b', 0, 0, 1, 0.1, { angle: 3.0 })], [revolute('j', 'mount:m', 'b', 0, 0, 0, 0, { limits: [-0.5, 0.5], motor: { mode: 'velocity', maxTorque: 50, maxSpeed: 3, controller: 'c' } } as Partial<JointGene>)],
      { controllers: [{ id: 'c', kind: 'constant', value: 1 }] });
    const sim = createSimulation(spec, g, { seed: 1 });
    expect(sim.probe.jointPosition('j')).toBe(0);
    run(sim, 240);
    expect(sim.probe.jointPosition('j')).toBeCloseTo(0.5, 1);
    expect(sim.probe.kinematics('part:b')!.angle).toBeCloseTo(3.5 - 2 * Math.PI, 1);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('prismatic joints between rotated parts keep the built relative angle and slide along A’s axis', () => {
    const spec = zeroG();
    const g = genome([plate('a', 0, 0, 1, 0.2, { angle: 0.5 }), plate('b', 0, 0, 0.4, 0.4, { angle: 1.2, layer: 1 })], [{
      id: 'p', kind: 'prismatic', a: { part: 'a' }, b: { part: 'b' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 }, limits: [-0.3, 0.3],
      motor: { mode: 'position', maxTorque: 200, maxSpeed: 1, controller: 'c' },
    } as JointGene], { controllers: [{ id: 'c', kind: 'constant', value: 1 }] });
    const sim = createSimulation(spec, g, { seed: 1 });
    run(sim, 240);
    const a = sim.probe.kinematics('part:a')!, b = sim.probe.kinematics('part:b')!;
    expect(b.angle - a.angle).toBeCloseTo(0.7, 3);
    expect(sim.probe.jointPosition('p')).toBeCloseTo(0.3, 2);
    const dx = b.x - a.x, dy = b.y - a.y;
    expect(Math.abs(dx * Math.sin(a.angle) - dy * Math.cos(a.angle))).toBeLessThan(1e-3); // on A's axis
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('weld keeps parts rigid; rigid distance keeps its length; rope only limits the maximum', () => {
    const spec = challenge({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 5 } }, { id: 'n', on: 'ground', position: { x: 4, y: 5 } }] });
    const g = genome([wheel('w1', 1, 5, 0.1), wheel('w2', 4, 4.5, 0.1), plate('p', 1.5, 5, 0.6, 0.1, { layer: 1 })], [
      { id: 'rod', kind: 'distance', a: { mount: 'm' }, b: { part: 'w1' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, length: 1 },
      { id: 'weld', kind: 'weld', a: { part: 'w1' }, b: { part: 'p' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.5, y: 0 } },
      { id: 'rope', kind: 'distance', a: { mount: 'n' }, b: { part: 'w2' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, length: 2, rope: true },
    ]);
    const sim = createSimulation(spec, g, { seed: 1 });
    let maxRod = 0, minRod = 9, maxRope = 0;
    for (let i = 0; i < 360; i++) {
      sim.step();
      const k = sim.probe.kinematics('part:w1')!, r = sim.probe.kinematics('part:w2')!;
      const d = Math.hypot(k.x, k.y - 5); maxRod = Math.max(maxRod, d); minRod = Math.min(minRod, d);
      maxRope = Math.max(maxRope, Math.hypot(r.x - 4, r.y - 5));
    }
    expect(maxRod).toBeLessThan(1.03); expect(minRod).toBeGreaterThan(0.97); // Rapier limit constraints are slightly soft under large loads
    expect(maxRope).toBeLessThan(2.02); expect(maxRope).toBeGreaterThan(1.9);
    const w = sim.probe.kinematics('part:w1')!, p = sim.probe.kinematics('part:p')!;
    expect(Math.hypot(p.x - w.x, p.y - w.y)).toBeCloseTo(0.5, 2);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('torsional joint spring returns to rest', () => {
    const spec = zeroG({ mounts: [{ id: 'm', on: 'ground', position: { x: 0, y: 0 } }], events: [{ at: 0, type: 'impulse', target: 'part:b', impulse: { x: 0, y: 20 } }] });
    const g = genome([beam('b', 0.5, 0, 1, 0.1)], [revolute('j', 'mount:m', 'b', 0, 0, -0.5, 0, { stiffness: 200, damping: 20 } as Partial<JointGene>)]);
    const sim = createSimulation(spec, g, { seed: 1 });
    let peak = 0;
    while (sim.step()) peak = Math.max(peak, Math.abs(sim.probe.jointPosition('j')));
    expect(peak).toBeGreaterThan(0.05);
    expect(Math.abs(sim.probe.jointPosition('j'))).toBeLessThan(0.01);
    expect(sim.probe.measure('springCount')).toBe(1);
    sim.dispose();
  });
});

describe('sensors & controllers', () => {
  it('controllers produce bounded, documented signals', () => {
    const genes: ControllerGene[] = [
      { id: 'k', kind: 'constant', value: 7 },
      { id: 'sq', kind: 'oscillator', waveform: 'square', amplitude: 1, frequency: 1, phase: 0, offset: 0 },
      { id: 'tr', kind: 'oscillator', waveform: 'triangle', amplitude: 1, frequency: 1, phase: 0, offset: 0 },
      { id: 'seq', kind: 'sequence', steps: [{ duration: 1, value: 0.2 }, { duration: 1, value: -0.4 }], loop: true },
      { id: 'th', kind: 'threshold', sensor: 's', threshold: 0, hysteresis: 0.2, low: -1, high: 1 },
      { id: 'n', kind: 'neuron', inputs: [{ sensor: 's', weight: 2 }], bias: 0, tau: 0 },
      { id: 'lp', kind: 'neuron', inputs: [{ sensor: 's', weight: 100 }], bias: 0, tau: 1 },
    ];
    const { compiled } = compileControllers(genes, new Map([['s', 0]]));
    const out = new Float64Array(genes.length), latch = new Uint8Array(genes.length), sens = new Float64Array([0.1]);
    evalControllers(compiled, 0.25, 0.01, sens, out, latch);
    expect(out[0]).toBe(1);
    expect(out[1]).toBe(1);
    expect(out[2]).toBeCloseTo(1, 6);
    expect(out[3]).toBe(0.2);
    expect(out[4]).toBe(-1); // 0.1 < threshold + hysteresis
    expect(out[5]).toBeCloseTo(Math.tanh(0.2), 9);
    expect(out[6]).toBeCloseTo(1 - Math.exp(-0.01), 6);
    sens[0] = 0.3; evalControllers(compiled, 1.75, 0.01, sens, out, latch);
    expect(out[1]).toBe(-1);
    expect(out[3]).toBe(-0.4);
    expect(out[4]).toBe(1);
    sens[0] = -0.1; evalControllers(compiled, 3, 0.01, sens, out, latch);
    expect(out[4]).toBe(1); // hysteresis holds
    sens[0] = -0.3; evalControllers(compiled, 3, 0.01, sens, out, latch);
    expect(out[4]).toBe(-1);
  });

  it('contact, jointAngle, speed and tilt sensors read the world', () => {
    const g = carGenome(-1);
    g.sensors.push({ id: 'touch', kind: 'contact', part: 'wl' }, { id: 'air', kind: 'contact', part: 'chassis' }, { id: 'ang', kind: 'jointAngle', joint: 'j1' }, { id: 'v', kind: 'speed', part: 'chassis' }, { id: 't', kind: 'tilt', part: 'chassis' });
    const sim = createSimulation(challenge(), g, { seed: 1 });
    run(sim, 240);
    const s = sim.signals();
    expect(s.touch).toBe(1);
    expect(s.air).toBe(0);
    expect(Math.abs(s.ang)).toBeLessThanOrEqual(1);
    expect(s.v).toBeCloseTo(0.3, 1);
    expect(Math.abs(s.t)).toBeLessThan(0.05);
    sim.dispose();
  });
});
