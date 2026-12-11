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

// ── under-load penetration scenarios (penetration.test.ts, docs/PHYSICS.md §9) ──

const loadMaterials = {
  ground: { friction: 0.9, restitution: 0, density: 100 },
  box: { friction: 0.6, restitution: 0, density: 50 },
  heavy: { friction: 0.8, restitution: 0, density: 2000 },
};
const constant = (id: string, value: number): ControllerGene => ({ id, kind: 'constant', value });
const motor = (maxTorque: number, maxSpeed: number, controller: string) => ({ mode: 'velocity' as const, maxTorque, maxSpeed, controller });

export interface LoadCase { name: string; spec: ChallengeSpec; genome: Genome }

/** A 1 m beam (5 kg) pinned at its left end to a ground mount; a motor presses its free end down onto a static block. */
export function pressCase(torque: number): LoadCase {
  const spec = challenge({
    materials: loadMaterials,
    mounts: [{ id: 'g', on: 'ground', position: { x: 0, y: 1 } }],
    objects: [{ id: 'block', body: 'static', material: 'box', shapes: [{ type: 'box', width: 0.4, height: 0.6 }], pose: { x: 0.8, y: 0.675, angle: 0 } }],
    simulation: { duration: 3, timestep: 1 / 120, settleTime: 0 },
  });
  const g = genome([beam('arm', 0.5, 1, 1, 0.05)], [revolute('pin', 'mount:g', 'arm', 0, 0, -0.5, 0, { motor: motor(torque, 2, 'c') } as Partial<JointGene>)],
    { controllers: [constant('c', -1)] });
  return { name: `press ${torque} N·m`, spec, genome: g };
}

/** A light 2 m beam (8 kg) pinned to two ground mounts carries a heavy dynamic crate (mass kg) resting on it. */
export function objectOnPartCase(mass: number): LoadCase {
  const spec = challenge({
    materials: loadMaterials,
    mounts: [{ id: 'l', on: 'ground', position: { x: -1, y: 1 } }, { id: 'r', on: 'ground', position: { x: 1, y: 1 } }],
    objects: [{ id: 'crate', body: 'dynamic', material: 'heavy', mass, shapes: [{ type: 'box', width: 1, height: 0.5 }], pose: { x: 0, y: 1.27, angle: 0 } }],
    simulation: { duration: 3, timestep: 1 / 120, settleTime: 0 },
  });
  const g = genome([beam('deck', 0, 1, 2, 0.04)], [revolute('pl', 'mount:l', 'deck', 0, 0, -1, 0), revolute('pr', 'mount:r', 'deck', 0, 0, 1, 0)]);
  return { name: `object ${mass} kg on part`, spec, genome: g };
}

/**
 * Two jaws on motorised sliders (ground mounts), built touching a 60 kg crate, squeeze it and hold it off the floor
 * by friction (force N per jaw; the jaw/crate friction needs ≥ 590 N per jaw).
 */
export function gripCase(force: number): LoadCase {
  const spec = challenge({
    materials: loadMaterials,
    mounts: [{ id: 'l', on: 'ground', position: { x: -0.25, y: 1 } }, { id: 'r', on: 'ground', position: { x: 0.25, y: 1 } }],
    objects: [{ id: 'crate', body: 'dynamic', material: 'heavy', mass: 60, shapes: [{ type: 'box', width: 0.4, height: 0.3 }], pose: { x: 0, y: 1, angle: 0 } }],
    simulation: { duration: 3, timestep: 1 / 120, settleTime: 0 },
  });
  const pr = (id: string, mount: string, part: string, sign: number): JointGene => ({
    id, kind: 'prismatic', a: { mount }, b: { part }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, axis: { x: sign, y: 0 }, limits: [-0.1, 0.5],
    motor: motor(force, 0.5, 'c'),
  } as JointGene);
  const g = genome([plate('jl', -0.25, 1, 0.1, 0.4), plate('jr', 0.25, 1, 0.1, 0.4)], [pr('sl', 'l', 'jl', 1), pr('sr', 'r', 'jr', -1)],
    { controllers: [constant('c', 1)] });
  return { name: `grip ${force} N`, spec, genome: g };
}

/** A 400 kg chassis on the floor; a motorised 0.8 m leg pinned to it pushes its tip into the ground (a jack). */
export function terrainCase(torque: number): LoadCase {
  const spec = challenge({ materials: loadMaterials, simulation: { duration: 3, timestep: 1 / 120, settleTime: 0 } });
  const g = genome([plate('chassis', 0, 0.1, 1, 0.2, { density: 2000 }), beam('leg', 0.9, 0.225, 0.8, 0.05, { layer: 1 })],
    [revolute('hip', 'chassis', 'leg', 0.5, 0.125, -0.4, 0, { motor: motor(torque, 1, 'c') } as Partial<JointGene>)],
    { controllers: [constant('c', -1)] });
  return { name: `terrain jack ${torque} N·m`, spec, genome: g };
}

/** A 0.1 m thick beam pinned to a ground mount, built `depth` m inside a static block. */
export function initialOverlapCase(depth = 0.015): LoadCase {
  const spec = challenge({
    materials: loadMaterials,
    mounts: [{ id: 'g', on: 'ground', position: { x: 0, y: 1 } }],
    objects: [{ id: 'block', body: 'static', material: 'box', shapes: [{ type: 'box', width: 0.4, height: 0.6 }], pose: { x: 0.8, y: 0.65 + depth, angle: 0 } }],
    simulation: { duration: 3, timestep: 1 / 120, settleTime: 0 },
  });
  const g = genome([beam('arm', 0.5, 1, 1, 0.1)], [revolute('pin', 'mount:g', 'arm', 0, 0, -0.5, 0)]);
  return { name: `built ${depth * 1000} mm inside, pinned`, spec, genome: g };
}

/** As initialOverlapCase, but the beam is welded to the ground mount (it cannot be pushed out). */
export function initialOverlapWeldCase(depth = 0.015): LoadCase {
  const c = initialOverlapCase(depth);
  const g = genome([beam('arm', 0.5, 1, 1, 0.1)], [{ id: 'w', kind: 'weld', a: { mount: 'g' }, b: { part: 'arm' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.5, y: 0 } }]);
  return { name: `built ${depth * 1000} mm inside, welded`, spec: c.spec, genome: g };
}
