import type { ChallengeSpec, Expr } from '../../core';

/**
 * Gap Bridge (redesigned after adversarial report D3/D12).
 *
 * Rigid bodies never bend, so a challenge that a single part can span is
 * solved by any slab. Here the gap (7 m) is wider than any part this
 * challenge allows can reach: beams and plates only (≤ 6 m long; with the
 * 3 m² material budget a plate's diagonal is ≤ 6.02 m), no polygons, and only
 * PIN and STRUT/CABLE joints — no welds. A span therefore needs several parts
 * joined by pins, which is a mechanism unless it is triangulated (truss),
 * hung (chain / cable) or propped from the strut anchors. Anchors exist only
 * on the two abutments.
 *
 * Loads are released by events: a 60 kg wheel rolls down a ramp and must end
 * on the far side; then a 150 kg block is dropped on the span and must end at
 * rest on the deck. A load touching the floor of the gap disqualifies.
 * Scored on wheel progress, block height, deck sag under the wheel (only
 * counted once the wheel actually crossed — blocking it earns nothing), peak
 * joint force (only once crossed) and mass (only once crossed).
 */

const crossed: Expr = { op: 'ever', args: [{ op: 'inRegion', ref: 'object:roller', region: 'far-side' }] };

/** Furthest x the wheel reached while still near deck level (falling into the gap ends progress). */
const rollerProgress: Expr = {
  op: 'maxOver',
  args: [{ op: 'if', args: [{ op: 'gt', args: [{ op: 'posY', ref: 'object:roller' }, -0.5] }, { op: 'posX', ref: 'object:roller' }, -10] }],
};

/** Lowest wheel centre while it is over the gap (0.35 = no sag), counted only if the wheel made it across. */
const deckSag: Expr = {
  op: 'if',
  args: [
    crossed,
    { op: 'minOver', args: [{ op: 'if', args: [{ op: 'inRegion', ref: 'object:roller', region: 'span' }, { op: 'posY', ref: 'object:roller' }, 0.35] }] },
    -1,
  ],
};

const loadOnFloor: Expr = { op: 'touching', a: 'tag:load', b: 'object:gap-floor' };
const ALLOWABLE_JOINT_FORCE = 12000;

export const bridge: ChallengeSpec = {
  formatVersion: 1,
  id: 'gap-bridge',
  title: 'Gap Bridge',
  summary: 'Span a 7 m gap — wider than any single part — with a pinned structure that carries a rolling 60 kg wheel and a dropped 150 kg block.',
  description:
    'Two cliffs are separated by a 7 m gap, wider than any part you may use can reach. Build a bridge from beams and plates ' +
    'joined only by pins and struts/cables (no welds, no motors), anchored to the four mounts on the two cliff edges (deck ' +
    'level and 2 m lower on the cliff faces). A chain of pinned parts is a mechanism: triangulate it into a truss, prop it ' +
    'from the lower anchors, or hang it. At t = 0.3 s a 60 kg wheel is released down a ramp and must cross to the far ' +
    'side; at t = 6.5 s a 150 kg block is dropped onto the span and must come to rest on the deck. A load that touches ' +
    'the floor of the gap disqualifies the design. Scored on how far the wheel gets, how high the block ends, how little ' +
    'the deck sags under the wheel, the peak joint force and the bridge mass (the last three only count once the wheel ' +
    'has crossed). Solved when the wheel ends on the far side, the block rests on the deck, no load touched the gap floor ' +
    `and no joint carried more than ${ALLOWABLE_JOINT_FORCE / 1000} kN.`,
  category: 'civil',
  tags: ['bridge', 'structure', 'truss', 'passive', 'starter'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'Two rocky cliffs with a deep 7 m gap between them, a launch ramp on the left, steel anchor plates on both cliff edges and faces, a stop wall on the far side.',
    camera: { center: { x: 2.5, y: -1 }, width: 22 }, accent: '#5aa0d8',
  },
  world: { bounds: { min: { x: -16, y: -10 }, max: { x: 20, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
    rubber: { friction: 1.2, restitution: 0.2, density: 900, color: '#2f2f33' },
    steel: { friction: 0.5, restitution: 0.05, density: 7800, color: '#8d99a6' },
    buffer: { friction: 0.9, restitution: 0, density: 1000, color: '#7a6a58' },
  },
  terrain: [
    { id: 'left-cliff', shape: { type: 'box', width: 16, height: 8 }, pose: { x: -8, y: -4, angle: 0 }, material: 'ground' },
    { id: 'ramp', label: 'Launch ramp', shape: { type: 'polygon', vertices: [{ x: -8, y: 0 }, { x: -2.5, y: 0 }, { x: -8, y: 1.1 }] }, material: 'ground' },
    { id: 'right-cliff', shape: { type: 'box', width: 13, height: 7.5 }, pose: { x: 13.5, y: -4.25, angle: 0 }, material: 'ground' },
    {
      id: 'far-ground', label: 'Run-out', material: 'ground',
      shape: { type: 'polygon', vertices: [{ x: 7, y: -0.5 }, { x: 11, y: -0.5 }, { x: 11, y: -0.45 }, { x: 7.6, y: 0 }, { x: 7, y: 0 }] },
    },
    { id: 'stop-wall', shape: { type: 'box', width: 1, height: 2 }, pose: { x: 11.5, y: 0.5, angle: 0 }, material: 'buffer' },
  ],
  objects: [
    {
      id: 'roller', label: 'Test wheel (60 kg)', body: 'static', material: 'rubber', mass: 60,
      shapes: [{ type: 'circle', radius: 0.35 }], pose: { x: -7, y: 1.27, angle: 0 }, tags: ['load'],
    },
    {
      id: 'block', label: 'Drop block (150 kg)', body: 'static', material: 'steel', mass: 150,
      shapes: [{ type: 'box', width: 0.7, height: 0.5 }], pose: { x: 3.5, y: 1.6, angle: 0 }, tags: ['load'],
    },
    {
      id: 'gap-floor', label: 'Gap floor', body: 'static', material: 'ground',
      shapes: [{ type: 'box', width: 7, height: 0.5 }], pose: { x: 3.5, y: -6.25, angle: 0 },
    },
  ],
  joints: [],
  regions: [
    { id: 'far-side', label: 'Far side', role: 'target', shape: { type: 'box', width: 3.4, height: 1.8 }, pose: { x: 9.3, y: 0.3, angle: 0 } },
    { id: 'deck', label: 'Deck (block rests here)', role: 'target', shape: { type: 'box', width: 6.4, height: 1.8 }, pose: { x: 3.5, y: 0.3, angle: 0 } },
    { id: 'span', label: 'Span', role: 'info', shape: { type: 'box', width: 7, height: 3 }, pose: { x: 3.5, y: 0, angle: 0 } },
  ],
  mounts: [
    { id: 'left-top', label: 'Left deck anchor', on: 'ground', position: { x: 0, y: 0 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
    { id: 'right-top', label: 'Right deck anchor', on: 'ground', position: { x: 7, y: 0 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
    { id: 'left-low', label: 'Left strut anchor', on: 'ground', position: { x: 0, y: -2 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
    { id: 'right-low', label: 'Right strut anchor', on: 'ground', position: { x: 7, y: -2 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
  ],
  build: {
    spawn: { x: 3.5, y: 0, angle: 0 },
    envelope: { min: { x: -0.3, y: -2.6 }, max: { x: 7.3, y: 0.6 } },
    allowedParts: ['beam', 'plate'],
    allowedJoints: ['revolute', 'distance'],
    allowedControllers: [],
    allowMotors: false,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 24, maxJoints: 40, maxMass: 150, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxMaterialArea: 3 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 1.5 },
  events: [
    { at: 0.3, type: 'releaseObject', object: 'roller' },
    { at: 6.5, type: 'releaseObject', object: 'block' },
  ],
  variations: {
    count: 4,
    params: [
      { path: 'objects[roller].mass', distribution: { type: 'uniform', min: 50, max: 75 } },
      { path: 'objects[block].mass', distribution: { type: 'uniform', min: 120, max: 180 } },
      { path: 'objects[block].pose.x', distribution: { type: 'uniform', min: 2.5, max: 4.5 } },
    ],
  },
  metrics: {
    rollerX: { label: 'Wheel final x', unit: 'm', expr: { op: 'posX', ref: 'object:roller' } },
    sag: { label: 'Lowest wheel centre over the span', unit: 'm', expr: { op: 'minOver', args: [{ op: 'if', args: [{ op: 'inRegion', ref: 'object:roller', region: 'span' }, { op: 'posY', ref: 'object:roller' }, 0.35] }] } },
    blockY: { label: 'Block final height', unit: 'm', expr: { op: 'posY', ref: 'object:block' } },
    mass: { label: 'Bridge mass', unit: 'kg', expr: { op: 'measure', name: 'mass' } },
    peakForce: { label: 'Peak joint force', unit: 'N', expr: { op: 'measure', name: 'peakJointForce' } },
  },
  objectives: [
    { id: 'crossing', label: 'Wheel progress', unit: 'm', goal: 'maximize', weight: 3, expr: rollerProgress, normalize: { worst: 1.6, best: 9 } },
    {
      id: 'block-held', label: 'Block height at the end', unit: 'm', goal: 'maximize', weight: 2,
      expr: { op: 'posY', ref: 'object:block' }, normalize: { worst: -1.5, best: 0.2 },
    },
    { id: 'stiffness', label: 'Deck sag under the wheel', unit: 'm', goal: 'maximize', weight: 1, expr: deckSag, normalize: { worst: -0.5, best: 0.3 } },
    {
      id: 'strength', label: 'Peak joint force', unit: 'N', goal: 'minimize', weight: 1,
      expr: { op: 'if', args: [crossed, { op: 'measure', name: 'peakJointForce' }, 1e6] }, normalize: { worst: 30000, best: 3000 },
    },
    {
      id: 'economy', label: 'Bridge mass', unit: 'kg', goal: 'minimize', weight: 0.5,
      expr: { op: 'if', args: [crossed, { op: 'measure', name: 'mass' }, 150] }, normalize: { worst: 150, best: 15 },
    },
  ],
  success: {
    op: 'and',
    args: [
      { op: 'inRegion', ref: 'object:roller', region: 'far-side' },
      { op: 'inRegion', ref: 'object:block', region: 'deck' },
      { op: 'lt', args: [{ op: 'speed', ref: 'object:block' }, 0.2] },
      { op: 'not', args: [{ op: 'ever', args: [loadOnFloor] }] },
      { op: 'lt', args: [{ op: 'measure', name: 'peakJointForce' }, ALLOWABLE_JOINT_FORCE] },
    ],
  },
  penalties: [
    {
      id: 'overstress', label: `Joints overstressed (per ${ALLOWABLE_JOINT_FORCE / 1000} kN above ${ALLOWABLE_JOINT_FORCE / 1000} kN)`,
      expr: { op: 'div', args: [{ op: 'sub', args: [{ op: 'measure', name: 'peakJointForce' }, ALLOWABLE_JOINT_FORCE] }, ALLOWABLE_JOINT_FORCE] }, weight: 0.2,
    },
  ],
  disqualify: [
    { id: 'load-on-floor', label: 'A load fell to the floor of the gap', when: loadOnFloor },
    {
      id: 'out-of-bounds', label: 'Structure left the world',
      when: { op: 'or', args: [{ op: 'lt', args: [{ op: 'measure', name: 'minY' }, -9.5] }, { op: 'gt', args: [{ op: 'measure', name: 'maxY' }, 11] }] },
    },
  ],
  difficultyLevels: [
    { id: 'lean', label: 'Lean budget (60 kg, 1.5 m² of material)', patch: { build: { limits: { maxMass: 60, maxMaterialArea: 1.5 } } } },
    { id: 'few-parts', label: 'Few parts (12 parts, 20 joints)', patch: { build: { limits: { maxParts: 12, maxJoints: 20 } } } },
  ],
  reference: {
    notes:
      'No single part reaches across, and pins carry no moment, so a deck chain needs triangulation: a pinned Warren/Pratt ' +
      'truss between the deck anchors with diagonals down to the strut anchors, a king-post with struts from the lower ' +
      'anchors to mid-span, or a shallow hanging chain/cable. ~30–60 kg of beams.',
  },
};
