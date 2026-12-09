/**
 * Micro-benchmark: steps/second of a representative scene (a 6-part
 * motorised car on flat ground). Usable from Node (vitest/tsx) and workers.
 */
import type { ChallengeSpec, Genome } from '../core';
import { initPhysics } from './rapier';
import { createSimulation } from './simulation';

export interface BenchResult { steps: number; ms: number; stepsPerSecond: number; buildMs: number; sims: number }

function benchChallenge(): ChallengeSpec {
  return {
    formatVersion: 1, id: 'bench-flat', title: 'bench', summary: '', description: '', category: 'locomotion', tags: [], difficulty: 1,
    visual: { description: 'flat ground' },
    world: { bounds: { min: { x: -200, y: -10 }, max: { x: 200, y: 50 } }, gravity: { x: 0, y: -9.81 } },
    materials: { ground: { friction: 0.9, restitution: 0, density: 100 } },
    terrain: [{ id: 'floor', shape: { type: 'box', width: 400, height: 1 }, pose: { x: 0, y: -0.5, angle: 0 }, material: 'ground' }],
    objects: [], joints: [], regions: [], mounts: [],
    build: {
      spawn: { x: 0, y: 0, angle: 0 }, envelope: { min: { x: -5, y: -1 }, max: { x: 5, y: 5 } },
      allowedParts: ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'], allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
      allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'], allowMotors: true, allowSensors: true, allowGears: true,
      limits: { maxParts: 40, maxJoints: 80, maxMass: 1000, maxMotors: 8, maxMotorTorque: 200, maxMotorSpeed: 30 },
    },
    simulation: { duration: 20, timestep: 1 / 120, settleTime: 0.5 },
    events: [], variations: { count: 0, params: [] }, metrics: {}, objectives: [], success: true, penalties: [], disqualify: [],
  };
}

export function benchCarGenome(): Genome {
  const p = { angle: 0, density: 100, friction: 0.8, restitution: 0, layer: 0 };
  const motor = { mode: 'velocity' as const, maxTorque: 60, maxSpeed: 10, controller: 'osc' };
  return {
    formatVersion: 1, id: 'bench-car', lineage: { parents: [], generation: 0, operator: 'manual' },
    parts: [
      { ...p, id: 'chassis', kind: 'plate', x: 0, y: 0.55, width: 1.6, height: 0.2 },
      { ...p, id: 'wl', kind: 'wheel', x: -0.6, y: 0.3, radius: 0.3 },
      { ...p, id: 'wr', kind: 'wheel', x: 0.6, y: 0.3, radius: 0.3 },
      { ...p, id: 's1', kind: 'beam', x: -0.3, y: 0.75, length: 0.5, thickness: 0.06, layer: 1 },
      { ...p, id: 's2', kind: 'beam', x: 0.3, y: 0.75, length: 0.5, thickness: 0.06, layer: 1 },
      { ...p, id: 'ballast', kind: 'weight', x: 0, y: 0.75, radius: 0.1, density: 2000, layer: 2 },
    ],
    joints: [
      { id: 'j1', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'wl' }, anchorA: { x: -0.6, y: -0.25 }, anchorB: { x: 0, y: 0 }, motor },
      { id: 'j2', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'wr' }, anchorA: { x: 0.6, y: -0.25 }, anchorB: { x: 0, y: 0 }, motor },
      { id: 'w1', kind: 'weld', a: { part: 'chassis' }, b: { part: 's1' }, anchorA: { x: -0.3, y: 0.2 }, anchorB: { x: 0, y: 0 } },
      { id: 'w2', kind: 'weld', a: { part: 'chassis' }, b: { part: 's2' }, anchorA: { x: 0.3, y: 0.2 }, anchorB: { x: 0, y: 0 } },
      { id: 'w3', kind: 'weld', a: { part: 'chassis' }, b: { part: 'ballast' }, anchorA: { x: 0, y: 0.2 }, anchorB: { x: 0, y: 0 } },
    ],
    gears: [], sensors: [{ id: 'tilt', kind: 'tilt', part: 'chassis' }],
    controllers: [{ id: 'osc', kind: 'oscillator', waveform: 'sine', amplitude: 0.3, frequency: 0.2, phase: 0, offset: -0.6 }],
  };
}

/** Run `sims` full simulations of the bench scene and report throughput. */
export async function benchmarkPhysics(sims = 5): Promise<BenchResult> {
  await initPhysics();
  const spec = benchChallenge(), g = benchCarGenome();
  let steps = 0, ms = 0, buildMs = 0;
  for (let i = 0; i < sims; i++) {
    const t0 = performance.now();
    const sim = createSimulation(spec, g, { seed: i });
    const t1 = performance.now();
    while (sim.step()) steps++;
    const t2 = performance.now();
    sim.dispose();
    buildMs += t1 - t0; ms += t2 - t1;
  }
  return { steps, ms, stepsPerSecond: (steps / ms) * 1000, buildMs: buildMs / sims, sims };
}
