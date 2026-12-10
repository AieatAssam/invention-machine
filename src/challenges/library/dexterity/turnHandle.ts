import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, machineOutside, pick } from './shared';

const turned: Expr = { op: 'jointPosition', joint: 'crank-axle' };

/**
 * Turn a loaded crank handle counter-clockwise by contact only — there is no
 * mount on the crank, so the machine has to push, hook or roll against the
 * arm and knob. The score is the FINAL cumulative joint angle, so rocking
 * back and forth earns nothing.
 */
export const turnHandle: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-turn-handle',
  title: 'Crank the Handle',
  summary: 'Turn a stiff, loaded crank handle counter-clockwise as many times as possible by pushing on it.',
  description:
    'A balanced crank — a 0.5 m drum hub with a short arm and knob inside its rim, and a counterweight — turns on a fixed axle against friction (3 N·m) ' +
    'and viscous drag. The machine may anchor to the wall mount to its left but cannot attach to the crank: it must roll or push against the drum ' +
    'rim. Scored on the cumulative counter-clockwise angle of the crank at the end (weight 3; turning ' +
    'it back subtracts), its peak angle (weight 0.5, shaping) and its mean turning speed over the second half of the run ' +
    '(weight 1). The machine leaving the cell disqualifies. Solved when the crank has made two full turns ' +
    'counter-clockwise (≥ 4π rad) by the end of the run.',
  category: 'dexterity',
  tags: ['crank', 'rotation', 'contact', 'world-joint', 'anchored'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A cast-iron crank drum on a wall axle, its red knob inside the rim; a wall anchor plate sits to its left at axle height.',
    camera: { center: { x: 0.3, y: 0.8 }, width: 4.5 },
    accent: '#c04040',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 5, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'steel']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 9, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    {
      id: 'crank', label: 'Crank (3 kg)', body: 'dynamic', material: 'steel', mass: 3,
      shapes: [
        { type: 'circle', radius: 0.5 },
        { type: 'box', width: 0.4, height: 0.08, offset: { x: 0.2, y: 0, angle: 0 } },
        { type: 'circle', radius: 0.08, offset: { x: 0.4, y: 0 } },
        { type: 'circle', radius: 0.13, offset: { x: -0.35, y: 0 } },
      ],
      pose: { x: 0.85, y: 0.66, angle: -Math.PI / 2 }, color: '#5a5f66',
    },
  ],
  joints: [
    { id: 'crank-axle', kind: 'revolute', a: 'ground', b: 'crank', anchorA: { x: 0.85, y: 0.66 }, anchorB: { x: 0, y: 0 }, load: { viscous: 1, coulomb: 3 } },
  ],
  regions: [
    { id: 'sweep', label: 'Crank sweep', role: 'info', shape: { type: 'circle', radius: 0.6 }, pose: { x: 0.85, y: 0.66, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Wall mount', on: 'ground', position: { x: 0.05, y: 0.66 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: -0.1, y: 0.8, angle: 0 },
    envelope: { min: { x: -1.0, y: 0 }, max: { x: 0.68, y: 2.0 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 50, maxMotors: 3, maxMotorTorque: 150, maxMotorSpeed: 6, maxPower: 400 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'joints[crank-axle].load.coulomb', distribution: { type: 'uniform', min: 2, max: 5 } },
      { path: 'joints[crank-axle].load.viscous', distribution: { type: 'uniform', min: 0.5, max: 1.5 } },
      { path: 'objects[crank].mass', distribution: { type: 'uniform', min: 2, max: 4.5 } },
    ],
  },
  metrics: {
    turns: { label: 'Net turns (CCW)', unit: 'turns', expr: { op: 'div', args: [turned, { op: 'mul', args: [2, { op: 'const', name: 'pi' }] }] } },
    angle: { label: 'Net crank angle', unit: 'rad', expr: turned },
    peak: { label: 'Peak crank angle', unit: 'rad', expr: { op: 'maxOver', args: [turned] } },
    rate: { label: 'Mean speed, second half', unit: 'rad/s', expr: { op: 'div', args: [{ op: 'sub', args: [turned, { op: 'valueAt', t: 7.5, args: [turned] }] }, 7.5] } },
  },
  objectives: [
    { id: 'angle', label: 'Net CCW crank angle', unit: 'rad', goal: 'maximize', weight: 3, expr: turned, normalize: { worst: 0, best: 15 } },
    { id: 'peak', label: 'Peak crank angle (shaping)', unit: 'rad', goal: 'maximize', weight: 0.5, expr: { op: 'maxOver', args: [turned] }, normalize: { worst: 0, best: 6 } },
    {
      id: 'rate', label: 'Sustained speed (second half)', unit: 'rad/s', goal: 'maximize', weight: 1,
      expr: { op: 'div', args: [{ op: 'sub', args: [turned, { op: 'valueAt', t: 7.5, args: [turned] }] }, 7.5] }, normalize: { worst: 0, best: 2 },
    },
  ],
  success: { op: 'ge', args: [turned, 12.57] },
  penalties: [],
  disqualify: [
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.8, 4.8, -1, 4.8) },
  ],
  difficultyLevels: [
    { id: 'stiff', label: 'Stiff crank (12 N·m friction)', patch: { joints: [{ id: 'crank-axle', kind: 'revolute', a: 'ground', b: 'crank', anchorA: { x: 0.85, y: 0.66 }, anchorB: { x: 0, y: 0 }, load: { viscous: 3, coulomb: 12 } }] } },
    { id: 'one-motor', label: 'One motor', patch: { build: { limits: { maxMotors: 1 } } } },
  ],
  reference: {
    baselineFitness: 0.108,
    targetFitness: 0.246,
    notes: 'Redesigned 2026-12-10. The original 0.5 m knob arm on a floor mount could not keep contact through a turn (GA 20 gen × 32 best 0.21, a single arm moved the crank ~0.02–0.6 rad). The crank is now a 0.5 m drum with the arm inside its rim, and the mount sits 0.8 m left of the axle at hub height. A motor-driven wheel of radius 0.308 m (8 mm overlap) on that mount rolls on the drum, a continuous friction drive. Reference (reference.test.ts): wheel at −6 rad/s turns the crank 8.8 turns nominal, success.',
  },
};
