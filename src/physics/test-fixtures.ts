/** Small inline fixtures for the physics tests (not exported from the barrel). */
import type { ChallengeSpec, Genome, PartGene, JointGene, ControllerGene, SensorGene, GearCoupling } from '../core';

export function challenge(over: Partial<ChallengeSpec> = {}, limits: Partial<ChallengeSpec['build']['limits']> = {}): ChallengeSpec {
  const base: ChallengeSpec = {
    formatVersion: 1, id: 'test', title: 'test', summary: '', description: '', category: 'experimental', tags: [], difficulty: 1,
    visual: { description: '' },
    world: { bounds: { min: { x: -50, y: -20 }, max: { x: 50, y: 50 } }, gravity: { x: 0, y: -9.81 } },
    materials: {
      ground: { friction: 0.9, restitution: 0, density: 100 },
      ice: { friction: 0, restitution: 0, density: 100 },
      box: { friction: 0.6, restitution: 0, density: 50 },
    },
    terrain: [{ id: 'floor', shape: { type: 'box', width: 100, height: 1 }, pose: { x: 0, y: -0.5, angle: 0 }, material: 'ground' }],
    objects: [], joints: [], regions: [], mounts: [],
    build: {
      spawn: { x: 0, y: 0, angle: 0 },
      envelope: { min: { x: -20, y: -1 }, max: { x: 20, y: 20 } },
      allowedParts: ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'],
      allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
      allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'],
      allowMotors: true, allowSensors: true, allowGears: true,
      limits: { maxParts: 40, maxJoints: 80, maxMass: 10000, maxMotors: 10, maxMotorTorque: 5000, maxMotorSpeed: 40, ...limits },
    },
    simulation: { duration: 5, timestep: 1 / 120, settleTime: 0 },
    events: [], variations: { count: 0, params: [] }, metrics: {}, objectives: [], success: true, penalties: [], disqualify: [],
  };
  return { ...base, ...over };
}

export function genome(parts: PartGene[], joints: JointGene[] = [], extra: { controllers?: ControllerGene[]; sensors?: SensorGene[]; gears?: GearCoupling[] } = {}): Genome {
  return {
    formatVersion: 1, id: 'g', parts, joints, gears: extra.gears ?? [], sensors: extra.sensors ?? [], controllers: extra.controllers ?? [],
    lineage: { parents: [], generation: 0, operator: 'manual' },
  };
}

const base = { angle: 0, density: 100, friction: 0.8, restitution: 0, layer: 0 };
export const plate = (id: string, x: number, y: number, width: number, height: number, o: Partial<PartGene> = {}): PartGene => ({ ...base, id, kind: 'plate', x, y, width, height, ...o } as PartGene);
export const beam = (id: string, x: number, y: number, length: number, thickness: number, o: Partial<PartGene> = {}): PartGene => ({ ...base, id, kind: 'beam', x, y, length, thickness, ...o } as PartGene);
export const wheel = (id: string, x: number, y: number, radius: number, o: Partial<PartGene> = {}): PartGene => ({ ...base, id, kind: 'wheel', x, y, radius, ...o } as PartGene);
export const weight = (id: string, x: number, y: number, radius: number, o: Partial<PartGene> = {}): PartGene => ({ ...base, id, kind: 'weight', x, y, radius, ...o } as PartGene);

export const revolute = (id: string, a: string, b: string, ax: number, ay: number, bx: number, by: number, o: Partial<JointGene> = {}): JointGene =>
  ({ id, kind: 'revolute', a: a.startsWith('mount:') ? { mount: a.slice(6) } : { part: a }, b: { part: b }, anchorA: { x: ax, y: ay }, anchorB: { x: bx, y: by }, ...o } as JointGene);

/** A 6-part motorised car: chassis plate, 2 wheels, 2 struts, 1 ballast weight. */
export function carGenome(speed = 1, torque = 60): Genome {
  const parts: PartGene[] = [
    plate('chassis', 0, 0.55, 1.6, 0.2),
    wheel('wl', -0.6, 0.3, 0.3),
    wheel('wr', 0.6, 0.3, 0.3),
    beam('strut1', -0.3, 0.75, 0.5, 0.06, { layer: 1 }),
    beam('strut2', 0.3, 0.75, 0.5, 0.06, { layer: 1 }),
    weight('ballast', 0, 0.75, 0.1, { density: 2000, layer: 2 }),
  ];
  const motor = { mode: 'velocity' as const, maxTorque: torque, maxSpeed: 10, controller: 'c' };
  const joints: JointGene[] = [
    revolute('j1', 'chassis', 'wl', -0.6, -0.25, 0, 0, { motor } as Partial<JointGene>),
    revolute('j2', 'chassis', 'wr', 0.6, -0.25, 0, 0, { motor } as Partial<JointGene>),
    { id: 'w1', kind: 'weld', a: { part: 'chassis' }, b: { part: 'strut1' }, anchorA: { x: -0.3, y: 0.2 }, anchorB: { x: 0, y: 0 } },
    { id: 'w2', kind: 'weld', a: { part: 'chassis' }, b: { part: 'strut2' }, anchorA: { x: 0.3, y: 0.2 }, anchorB: { x: 0, y: 0 } },
    { id: 'w3', kind: 'weld', a: { part: 'chassis' }, b: { part: 'ballast' }, anchorA: { x: 0, y: 0.2 }, anchorB: { x: 0, y: 0 } },
  ];
  return genome(parts, joints, { controllers: [{ id: 'c', kind: 'constant', value: speed }] });
}

export function run(sim: { step(): boolean; done: boolean }, maxSteps = 1e7): number {
  let n = 0;
  while (!sim.done && n < maxSteps) { sim.step(); n++; }
  return n;
}
