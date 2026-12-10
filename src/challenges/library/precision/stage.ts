import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, abs, heldFor, jointPos, lt, machineOutside, min, sub, timeWhere, maxOver,
} from '../automation/kit';

const TARGET = 0.85;
const ERR: Expr = abs(sub(jointPos('stage-rail'), TARGET));

/**
 * Precision positioning. A friction-held carriage on a linear rail must be
 * moved exactly 0.85 m and left there. Coarse and fine error terms give a
 * gradient from metres down to a millimetre; the hold term (time within
 * ±5 mm) rewards settling early and staying put. Variations change the
 * carriage mass and rail friction so a tuned open-loop shove does not
 * generalise; a distance sensor allows closed-loop positioning.
 */
export const stage: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-stage-position',
  title: 'Positioning Stage',
  summary: 'Move a friction-held carriage exactly 0.85 m along its rail and hold it there to within ±5 mm.',
  description:
    'A 3 kg carriage rides on a horizontal linear rail with stiff friction (about 15 N of Coulomb friction: it stays where it is left). ' +
    'Build a machine that moves the carriage from its home position exactly 0.85 m to the right and holds it there. Overshoot is costly: ' +
    'you can only correct it if your machine can also pull. Scoring: final position error (coarse, up to 0.85 m), final fine error ' +
    '(below 5 cm), and the time the carriage spends within ±5 mm of the target. Distance sensors are allowed for closed-loop control. ' +
    'Solved when the carriage stays within ±5 mm for 3 continuous seconds and ends there.',
  category: 'precision',
  tags: ['positioning', 'linear-stage', 'error', 'closed-loop'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A polished steel rail with a blue carriage and a red target mark 0.85 m to the right of it.',
    camera: { center: { x: 1.0, y: 0.8 }, width: 5.5 },
    accent: '#2e6db4',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 5, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: MAT.steel, carriage: { friction: 0.6, restitution: 0.05, density: 1000, color: '#2e6db4' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 8, height: 1 }, pose: { x: 1, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'rail', shape: { type: 'box', width: 2.6, height: 0.06 }, pose: { x: 1.9, y: 0.47, angle: 0 }, material: 'steel', label: 'Rail' },
  ],
  objects: [
    { id: 'carriage', label: 'Carriage (3 kg)', body: 'dynamic', material: 'carriage', mass: 3, shapes: [{ type: 'box', width: 0.3, height: 0.24 }], pose: { x: 1.0, y: 0.62, angle: 0 } },
  ],
  joints: [
    {
      id: 'stage-rail', kind: 'prismatic', a: 'ground', b: 'carriage', anchorA: { x: 1.0, y: 0.62 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 },
      limits: [-0.3, 1.9], load: { coulomb: 15, viscous: 4 },
    },
  ],
  regions: [
    { id: 'target', label: 'Target position', role: 'target', shape: { type: 'box', width: 0.01, height: 0.3 }, pose: { x: 1.0 + TARGET, y: 0.62, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Machine base', on: 'ground', position: { x: 0.3, y: 0.3 }, capacity: 2 },
    { id: 'column', label: 'Column pivot', on: 'ground', position: { x: 0.5, y: 1.3 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 0.3, y: 0.8, angle: 0 },
    envelope: { min: { x: -0.8, y: 0.05 }, max: { x: 0.83, y: 2.0 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 30, maxMotors: 2, maxMotorTorque: 120, maxMotorSpeed: 4, maxPower: 200, maxSprings: 4 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'joints[stage-rail].load.coulomb', distribution: { type: 'uniform', min: 10, max: 22 } },
      { path: 'objects[carriage].mass', distribution: { type: 'uniform', min: 2, max: 4.5 } },
      { path: 'joints[stage-rail].load.viscous', distribution: { type: 'uniform', min: 2, max: 8 } },
    ],
  },
  metrics: {
    position: { label: 'Carriage travel', unit: 'm', expr: jointPos('stage-rail') },
    error: { label: 'Final error', unit: 'm', expr: ERR },
    within5mm: { label: 'Time within ±5 mm', unit: 's', expr: timeWhere(lt(ERR, 0.005)) },
    overshoot: { label: 'Max travel', unit: 'm', expr: maxOver(jointPos('stage-rail')) },
  },
  objectives: [
    { id: 'coarse', label: 'Final error (coarse)', unit: 'm', goal: 'minimize', weight: 1, expr: min(ERR, 0.85), normalize: { worst: 0.84, best: 0 } },
    { id: 'fine', label: 'Final error (fine, below 5 cm)', unit: 'm', goal: 'minimize', weight: 2, expr: min(ERR, 0.05), normalize: { worst: 0.05, best: 0.001 } },
    { id: 'hold', label: 'Time within ±5 mm', unit: 's', goal: 'maximize', weight: 2, expr: timeWhere(lt(ERR, 0.005)), normalize: { worst: 0, best: 9 } },
  ],
  success: { op: 'and', args: [heldFor(3, lt(ERR, 0.005)), lt(ERR, 0.005)] },
  penalties: [],
  disqualify: [{ id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1, 4.5, 4.5) }],
  difficultyLevels: [
    { id: 'micron', label: 'Tight tolerance (±1 mm)', patch: { success: { op: 'and', args: [heldFor(3, lt(ERR, 0.001)), lt(ERR, 0.001)] } } },
    { id: 'slippery', label: 'Low-friction rail (4 N)', patch: { joints: [{ id: 'stage-rail', kind: 'prismatic', a: 'ground', b: 'carriage', anchorA: { x: 1.0, y: 0.62 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 }, limits: [-0.3, 1.9], load: { coulomb: 4, viscous: 4 } }] } },
  ],
  reference: {
    baselineFitness: 0.0,
    targetFitness: 0.995,
    notes:
      'Lab (GA pop 32, seed 1, 20 gens): 0.000 -> 0.995, solved (6 % of the population at gen 20) by a motorised lever with a sprung slider that parks the carriage within 2 mm. Hand-built reference (reference.test.ts): a position-mode prismatic ram on a welded column, solved on all variations.',
  },
};
