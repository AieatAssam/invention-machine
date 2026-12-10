import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, inRegion, machineOutside, not, obj, outside, pick, slow, touching } from './shared';

const PI = { op: 'const', name: 'pi' };
/** Angular distance from standing on end (π/2 modulo π), in [0, π/2]. */
const err: Expr = { op: 'abs', args: [{ op: 'sub', args: [{ op: 'mod', args: [{ op: 'angle', ref: obj('beam') }, PI] }, { op: 'div', args: [PI, 2] }] }] };
/** Error, but the worst value whenever the beam has left the target area. */
const scoredErr: Expr = { op: 'if', args: [inRegion('beam', 'area'), err, { op: 'div', args: [PI, 2] }] };
const upright: Expr = and({ op: 'lt', args: [err, 0.1] }, inRegion('beam', 'area'), slow('beam', 0.05), not(touching(obj('beam'), 'machine')));

/**
 * Re-orient an object: tip a long timber from lying flat to standing on end
 * (either end) inside the marked area and leave it standing on its own.
 * Scoring is the FINAL orientation error, counted only inside the area.
 */
export const rotateObject: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-rotate-object',
  title: 'Stand It Up',
  summary: 'Tip a long timber lying on the floor up onto its end and leave it standing free inside the marked area.',
  description:
    'A 3 kg timber (0.8 × 0.22 m) lies flat on the floor. Rotate it a quarter turn so that it stands on either end, ' +
    'inside the marked area, still and untouched by the machine. The machine may anchor to the floor mount. Scored on ' +
    'the final angular error from upright (weight 2; counted as the worst value if the timber left the area), the time ' +
    'it stands upright on its own (error < 0.1 rad, weight 3) and a shaping term for the best orientation reached ' +
    '(weight 0.5). Throwing the timber out of the cell disqualifies. Solved when it stands upright, released, for 2 ' +
    'continuous seconds.',
  category: 'dexterity',
  tags: ['orientation', 'rotation', 'tipping', 'anchored'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A long timber lies flat on a concrete floor inside a painted rectangle; a floor anchor plate sits beside it.',
    camera: { center: { x: 0.7, y: 0.7 }, width: 4.5 },
    accent: '#b0814f',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 5, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'wood']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 9, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'beam', label: 'Timber (3 kg)', body: 'dynamic', material: 'wood', mass: 3, shapes: [{ type: 'box', width: 0.8, height: 0.22 }], pose: { x: 1.15, y: 0.11, angle: 0 }, tags: ['cargo'] },
  ],
  joints: [],
  regions: [
    { id: 'area', label: 'Target area', role: 'target', shape: { type: 'box', width: 1.4, height: 1.2 }, pose: { x: 1.3, y: 0.6, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Floor mount', on: 'ground', position: { x: 0.3, y: 0.03 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: -0.2, y: 0.7, angle: 0 },
    envelope: { min: { x: -1.2, y: 0 }, max: { x: 0.68, y: 1.8 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 50, maxMotors: 3, maxMotorTorque: 150, maxMotorSpeed: 5, maxPower: 500 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[beam].pose.x', distribution: { type: 'uniform', min: 0, max: 0.15 }, relative: true },
      { path: 'objects[beam].mass', distribution: { type: 'uniform', min: 2, max: 4.5 } },
      { path: 'materials.wood.friction', distribution: { type: 'uniform', min: 0.4, max: 0.9 } },
    ],
  },
  metrics: {
    error: { label: 'Final error from upright', unit: 'rad', expr: err },
    best: { label: 'Best orientation reached', unit: 'rad', expr: { op: 'minOver', args: [err] } },
    standTime: { label: 'Time standing on its own', unit: 's', expr: { op: 'timeWhere', args: [upright] } },
  },
  objectives: [
    { id: 'error', label: 'Final orientation error', unit: 'rad', goal: 'minimize', weight: 2, expr: scoredErr, normalize: { worst: 1.5708, best: 0 } },
    { id: 'stand', label: 'Time standing on its own', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [upright] }, normalize: { worst: 0, best: 7 } },
    { id: 'best', label: 'Best orientation (shaping)', unit: 'rad', goal: 'minimize', weight: 0.5, expr: { op: 'minOver', args: [err] }, normalize: { worst: 1.5708, best: 0 } },
  ],
  success: { op: 'heldFor', seconds: 2, args: [upright] },
  penalties: [],
  disqualify: [
    { id: 'beam-lost', label: 'Timber thrown out of the cell', when: outside('beam', -3.5, 4.5, -1, 4) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.8, 4.8, -1, 4.8) },
  ],
  difficultyLevels: [
    { id: 'slender', label: 'Narrow-based timber (slippery floor)', patch: { materials: { concrete: { friction: 0.35 } } } },
  ],
  reference: {
    baselineFitness: 0.001,
    targetFitness: 0.661,
    notes: 'GA 20 gen × 32: a motorised wheel-and-beam linkage (three motors) pries under one end and tips the timber onto its end, then withdraws; it stands free for 2.65 s (solved on the nominal condition).',
  },
};
