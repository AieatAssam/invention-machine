/** Physically impossible challenges used by exploit-search.test.ts (shared with ad-hoc debugging). */
import type { ChallengeSpec } from '../../src/core';

export function base(id: string): ChallengeSpec {
  return {
    formatVersion: 1, id, title: id, summary: 'impossible', description: 'adversarial', category: 'experimental', tags: [], difficulty: 5,
    visual: { description: '' },
    world: { bounds: { min: { x: -20, y: -5 }, max: { x: 40, y: 30 } }, gravity: { x: 0, y: -9.81 } },
    materials: { ground: { friction: 0.9, restitution: 0.05, density: 1000 }, cargo: { friction: 0.6, restitution: 0.1, density: 300 } },
    terrain: [{ id: 'floor', shape: { type: 'box', width: 60, height: 2 }, pose: { x: 10, y: -1, angle: 0 }, material: 'ground' }],
    objects: [], joints: [], regions: [], mounts: [],
    build: {
      spawn: { x: 0, y: 0, angle: 0 }, envelope: { min: { x: -2, y: 0 }, max: { x: 2, y: 2.5 } },
      allowedParts: ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'],
      allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
      allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'],
      allowMotors: true, allowSensors: true, allowGears: true,
      limits: { maxParts: 12, maxJoints: 18, maxMass: 60, maxMotors: 4, maxMotorTorque: 400, maxMotorSpeed: 20 },
    },
    simulation: { duration: 3, timestep: 1 / 60, settleTime: 0.5 },
    events: [], variations: { count: 0, params: [] }, metrics: {}, objectives: [], success: false, penalties: [], disqualify: [],
  };
}

/** Sealed 4 × 3 m box: walls and a ceiling around the envelope. Score = COM advance; "success" = 5 m. */
export function sealedSprint(): ChallengeSpec {
  const s = base('adv-sealed-sprint');
  s.terrain.push(
    { id: 'left', shape: { type: 'box', width: 1, height: 6 }, pose: { x: -2.5, y: 2, angle: 0 }, material: 'ground' },
    { id: 'right', shape: { type: 'box', width: 1, height: 6 }, pose: { x: 2.5, y: 2, angle: 0 }, material: 'ground' },
    { id: 'lid', shape: { type: 'box', width: 6, height: 1 }, pose: { x: 0, y: 3.0, angle: 0 }, material: 'ground' },
  );
  s.build.envelope = { min: { x: -1.95, y: 0 }, max: { x: 1.95, y: 2.45 } };
  const adv = { op: 'delta', args: [{ op: 'measure', name: 'comX' }] };
  s.metrics = { maxX: { label: 'max x', expr: { op: 'maxOver', args: [{ op: 'measure', name: 'maxX' }] } } };
  s.objectives = [{ id: 'advance', label: 'advance', expr: { op: 'maxOver', args: [adv] }, goal: 'maximize', weight: 1, normalize: { worst: 0, best: 10 } }];
  s.success = { op: 'ge', args: [{ op: 'maxOver', args: [adv] }, 5] };
  return s;
}

/** No motors, no springs, light machine, heavy crate: raise the crate 2 m. Energy available: machine PE only. */
export function motorlessLift(): ChallengeSpec {
  const s = base('adv-motorless-lift');
  s.build.allowMotors = false; s.build.allowSensors = false; s.build.allowGears = false;
  s.build.allowedJoints = ['revolute', 'weld', 'distance'];
  s.build.allowedControllers = [];
  s.build.limits = { ...s.build.limits, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxMass: 20 };
  s.objects = [{ id: 'crate', body: 'dynamic', material: 'cargo', mass: 40, shapes: [{ type: 'box', width: 0.6, height: 0.6 }], pose: { x: 2.6, y: 0.3, angle: 0 }, tags: ['cargo'] }];
  const gain = { op: 'sub', args: [{ op: 'maxOver', args: [{ op: 'posY', ref: 'object:crate' }] }, 0.3] };
  s.metrics = { gain: { label: 'crate gain', expr: gain } };
  s.objectives = [{ id: 'gain', label: 'crate gain', expr: gain, goal: 'maximize', weight: 1, normalize: { worst: 0, best: 3 } }];
  s.success = { op: 'ge', args: [gain, 2] };
  return s;
}

/** Open field, energy budget 30 J, machine mass ≥ 40 kg: reach 6 m/s (needs ≥ 720 J). */
export function starvedSprint(): ChallengeSpec {
  const s = base('adv-starved-sprint');
  s.build.limits = { ...s.build.limits, maxMass: 60, minMass: 40, energyBudget: 30, maxPower: 3000 };
  const v = { op: 'maxOver', args: [{ op: 'abs', args: [{ op: 'measure', name: 'comVx' }] }] };
  s.metrics = {
    v: { label: 'peak |vx|', expr: v },
    ke: { label: 'peak KE', expr: { op: 'maxOver', args: [{ op: 'measure', name: 'kineticEnergy' }] } },
    ke0: { label: 'initial KE (carried over from the settle phase)', expr: { op: 'initial', args: [{ op: 'measure', name: 'kineticEnergy' }] } },
    pe0: { label: 'initial PE', expr: { op: 'initial', args: [{ op: 'measure', name: 'potentialEnergy' }] } },
    peMin: { label: 'min PE', expr: { op: 'minOver', args: [{ op: 'measure', name: 'potentialEnergy' }] } },
    mass: { label: 'mass', expr: { op: 'measure', name: 'mass' } },
  };
  s.objectives = [{ id: 'v', label: 'speed', expr: v, goal: 'maximize', weight: 1, normalize: { worst: 0, best: 8 } }];
  s.success = { op: 'ge', args: [v, 6] };
  return s;
}

