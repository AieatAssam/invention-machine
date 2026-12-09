import type { ChallengeSpec } from '../../core';

/** Roller progress: its x position, but 0 once it has dropped into the gap. */
const rollerProgress = {
  op: 'if',
  args: [
    { op: 'gt', args: [{ op: 'posY', ref: 'object:roller' }, -0.6] },
    { op: 'posX', ref: 'object:roller' },
    0,
  ],
};

/**
 * Passive load-bearing bridge across a 4 m gap, anchored to four ground
 * mounts. No motors, so nothing can throw the test loads. A rolling 25 kg
 * test wheel must cross; at t = 6 s an 80 kg block is dropped on mid-span.
 * Material economy is a minor objective; deflection under the roller counts.
 */
export const bridge: ChallengeSpec = {
  formatVersion: 1,
  id: 'gap-bridge',
  title: 'Gap Bridge',
  summary: 'Span a 4 m gap with a passive structure that carries a rolling load and a dropped 80 kg block.',
  description:
    'Two cliffs are separated by a 4 m gap. Build a bridge from beams and plates, pinned or welded to the four anchor ' +
    'mounts on the cliff edges (no motors). A 25 kg test wheel rolls in from the left and must reach the far side; at ' +
    't = 6 s an 80 kg block is dropped onto the middle of the span and must be held up. Scored on how far the wheel gets ' +
    '(nothing if it falls into the gap), whether the block stays up, how little the deck sags under the wheel, and on ' +
    'using little material. Solved when the wheel reaches the far side and the block is still above the gap edge level.',
  category: 'civil',
  tags: ['bridge', 'structure', 'passive', 'starter'],
  difficulty: 2,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: { description: 'Two rocky cliffs with a deep gap between them; steel anchor plates on both edges.', camera: { center: { x: 2, y: -0.5 }, width: 16 }, accent: '#5aa0d8' },
  world: { bounds: { min: { x: -14, y: -10 }, max: { x: 18, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
    rubber: { friction: 1.2, restitution: 0.3, density: 900, color: '#2f2f33' },
    steel: { friction: 0.4, restitution: 0.1, density: 7800, color: '#8d99a6' },
  },
  terrain: [
    { id: 'left-cliff', shape: { type: 'box', width: 12, height: 8 }, pose: { x: -6, y: -4, angle: 0 }, material: 'ground' },
    { id: 'right-cliff', shape: { type: 'box', width: 12, height: 8 }, pose: { x: 10, y: -4, angle: 0 }, material: 'ground' },
    { id: 'pit-floor', shape: { type: 'box', width: 4, height: 1 }, pose: { x: 2, y: -8.5, angle: 0 }, material: 'ground' },
    { id: 'end-wall', shape: { type: 'box', width: 1, height: 3 }, pose: { x: 13.5, y: 1.5, angle: 0 }, material: 'ground' },
  ],
  objects: [
    {
      id: 'roller', label: 'Test wheel (25 kg)', body: 'dynamic', material: 'rubber', mass: 25,
      shapes: [{ type: 'circle', radius: 0.35 }], pose: { x: -9, y: 0.35, angle: 0 }, velocity: { x: 2.5, y: 0 },
      tags: ['load'],
    },
    {
      id: 'block', label: 'Drop block (80 kg)', body: 'static', material: 'steel', mass: 80,
      shapes: [{ type: 'box', width: 0.6, height: 0.6 }], pose: { x: 2, y: 3, angle: 0 }, tags: ['load'],
    },
  ],
  joints: [],
  regions: [
    { id: 'far-side', label: 'Far side', role: 'target', shape: { type: 'box', width: 8, height: 2 }, pose: { x: 9, y: 1, angle: 0 } },
    { id: 'span', label: 'Span', role: 'info', shape: { type: 'box', width: 4, height: 3 }, pose: { x: 2, y: 0, angle: 0 } },
  ],
  mounts: [
    { id: 'left-top', label: 'Left deck anchor', on: 'ground', position: { x: 0, y: 0 }, allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'right-top', label: 'Right deck anchor', on: 'ground', position: { x: 4, y: 0 }, allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'left-low', label: 'Left strut anchor', on: 'ground', position: { x: 0, y: -1.2 }, allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'right-low', label: 'Right strut anchor', on: 'ground', position: { x: 4, y: -1.2 }, allowedJoints: ['revolute', 'weld'], capacity: 2 },
  ],
  build: {
    spawn: { x: 2, y: 0, angle: 0 },
    envelope: { min: { x: -0.3, y: -2 }, max: { x: 4.3, y: 0.5 } },
    allowedParts: ['beam', 'plate', 'polygon'],
    allowedJoints: ['revolute', 'weld', 'distance'],
    allowedControllers: [],
    allowMotors: false,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 120, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxMaterialArea: 3 },
  },
  simulation: { duration: 20, timestep: 1 / 120, settleTime: 1.5 },
  events: [
    { at: 6, type: 'releaseObject', object: 'block' },
  ],
  variations: {
    count: 4,
    params: [
      { path: 'objects[roller].mass', distribution: { type: 'uniform', min: 20, max: 35 } },
      { path: 'objects[roller].velocity.x', distribution: { type: 'uniform', min: 2, max: 3.2 } },
      { path: 'objects[block].pose.x', distribution: { type: 'uniform', min: 1.2, max: 2.8 } },
    ],
  },
  metrics: {
    rollerX: { label: 'Wheel final x', unit: 'm', expr: { op: 'posX', ref: 'object:roller' } },
    sag: { label: 'Lowest wheel point over the span', unit: 'm', expr: { op: 'minOver', args: [{ op: 'if', args: [{ op: 'inRegion', ref: 'object:roller', region: 'span' }, { op: 'posY', ref: 'object:roller' }, 0.35] }] } },
    blockY: { label: 'Block final height', unit: 'm', expr: { op: 'posY', ref: 'object:block' } },
    mass: { label: 'Bridge mass', unit: 'kg', expr: { op: 'measure', name: 'mass' } },
    peakForce: { label: 'Peak joint force', unit: 'N', expr: { op: 'measure', name: 'peakJointForce' } },
  },
  objectives: [
    { id: 'crossing', label: 'Wheel progress', unit: 'm', goal: 'maximize', weight: 3, expr: rollerProgress, normalize: { worst: 0, best: 8 } },
    {
      id: 'block-held', label: 'Block held up', unit: 'm', goal: 'maximize', weight: 2,
      expr: { op: 'posY', ref: 'object:block' }, normalize: { worst: -7.5, best: 0.2 },
    },
    {
      id: 'stiffness', label: 'Deck sag under the wheel', unit: 'm', goal: 'maximize', weight: 1,
      expr: { op: 'minOver', args: [{ op: 'if', args: [{ op: 'inRegion', ref: 'object:roller', region: 'span' }, { op: 'posY', ref: 'object:roller' }, 0.35] }] },
      normalize: { worst: -1, best: 0.3 },
    },
    {
      id: 'economy', label: 'Bridge mass', unit: 'kg', goal: 'minimize', weight: 0.5,
      expr: { op: 'measure', name: 'mass' }, normalize: { worst: 120, best: 10 },
    },
  ],
  success: {
    op: 'and',
    args: [
      { op: 'inRegion', ref: 'object:roller', region: 'far-side' },
      { op: 'gt', args: [{ op: 'posY', ref: 'object:block' }, -0.6] },
    ],
  },
  penalties: [
    {
      id: 'overstress', label: 'Joints overstressed (per 30 kN above 30 kN)',
      expr: { op: 'div', args: [{ op: 'sub', args: [{ op: 'measure', name: 'peakJointForce' }, 30000] }, 30000] }, weight: 0.2,
    },
  ],
  disqualify: [
    {
      id: 'out-of-bounds', label: 'Structure left the world',
      when: { op: 'or', args: [{ op: 'lt', args: [{ op: 'measure', name: 'minY' }, -9.5] }, { op: 'gt', args: [{ op: 'measure', name: 'maxY' }, 11] }] },
    },
  ],
  difficultyLevels: [
    { id: 'lean', label: 'Lean budget (40 kg, 1.2 m² of material)', patch: { build: { limits: { maxMass: 40, maxMaterialArea: 1.2 } } } },
    { id: 'no-welds', label: 'Pins only (no welds)', patch: { build: { allowedJoints: ['revolute', 'distance'] } } },
  ],
  reference: { notes: 'A pinned Warren or Pratt truss using all four anchors carries both loads with ~20–30 kg of beams.' },
};
