import type { ChallengeSpec } from '../../core';

const crateOnDeck = {
  op: 'and',
  args: [
    { op: 'inRegion', ref: 'object:crate', region: 'deck' },
    { op: 'touching', a: 'object:crate', b: 'object:platform' },
    { op: 'lt', args: [{ op: 'speed', ref: 'object:crate' }, 0.3] },
  ],
};

/**
 * Lift a 40 kg crate onto a 1.5 m platform. Anti-exploit design:
 *  - "on the platform" requires the crate to be inside the deck region AND
 *    touching the platform AND nearly at rest, so holding it in the air or
 *    bouncing it through the region does not count;
 *  - progress is the FINAL distance to the deck (not the best ever), so
 *    tossing it past the target is not rewarded;
 *  - the crate is fragile: hard impacts break it (penalty), throwing it out of
 *    the world disqualifies.
 */
export const crateLift: ChallengeSpec = {
  formatVersion: 1,
  id: 'crate-lift',
  title: 'Crate Lift',
  summary: 'Lift a heavy 40 kg crate onto a 1.5 m high platform and leave it there.',
  description:
    'A 40 kg crate sits on the ground next to a 1.5 m high platform. Build a machine that lifts or pushes the crate up ' +
    'and sets it down on the platform deck. The crate counts as delivered only while it rests on the deck (inside the deck ' +
    'zone, touching the platform, nearly still). Scored on how close the crate ends up to the deck, how long it rests there, ' +
    'and how high it gets; dropping it hard breaks it (penalty). Solved when the crate rests on the deck for 2 continuous seconds.',
  category: 'handling',
  tags: ['lifting', 'cargo', 'starter'],
  difficulty: 2,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: { description: 'A wooden crate on the ground beside a concrete loading platform.', camera: { center: { x: 4, y: 1.5 }, width: 12 }, accent: '#d9a441' },
  world: { bounds: { min: { x: -4, y: -3 }, max: { x: 14, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
    concrete: { friction: 0.8, restitution: 0.05, density: 2400, color: '#9a9a96' },
    cargo: { friction: 0.6, restitution: 0.1, density: 300, color: '#d9a441' },
  },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 18, height: 1 }, pose: { x: 5, y: -0.5, angle: 0 }, material: 'ground' },
  ],
  objects: [
    {
      id: 'platform', label: 'Platform', body: 'static', material: 'concrete',
      shapes: [{ type: 'box', width: 2.4, height: 1.5 }], pose: { x: 7.2, y: 0.75, angle: 0 }, tags: ['structure'],
    },
    {
      id: 'crate', label: 'Crate (40 kg)', body: 'dynamic', material: 'cargo', mass: 40,
      shapes: [{ type: 'box', width: 0.6, height: 0.6 }], pose: { x: 4.4, y: 0.3, angle: 0 },
      tags: ['cargo'], fragile: { maxImpulse: 220 },
    },
  ],
  joints: [],
  regions: [
    { id: 'deck', label: 'Deck', role: 'target', shape: { type: 'box', width: 2.4, height: 0.8 }, pose: { x: 7.2, y: 1.9, angle: 0 } },
  ],
  mounts: [],
  build: {
    spawn: { x: 2, y: 0.8, angle: 0 },
    envelope: { min: { x: -0.5, y: 0 }, max: { x: 3.9, y: 3 } },
    allowedParts: ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'],
    allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'],
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 20, maxJoints: 28, maxMass: 150, maxMotors: 5, maxMotorTorque: 600, maxMotorSpeed: 8, maxPower: 2500 },
  },
  simulation: { duration: 25, timestep: 1 / 60, settleTime: 1 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[crate].mass', distribution: { type: 'uniform', min: 32, max: 48 } },
      { path: 'objects[crate].pose.x', distribution: { type: 'uniform', min: -0.2, max: 0.3 }, relative: true },
      { path: 'materials.cargo.friction', distribution: { type: 'uniform', min: 0.4, max: 0.8 } },
    ],
  },
  metrics: {
    crateHeight: { label: 'Final crate height', unit: 'm', expr: { op: 'posY', ref: 'object:crate' } },
    peakHeight: { label: 'Peak crate height', unit: 'm', expr: { op: 'maxOver', args: [{ op: 'posY', ref: 'object:crate' }] } },
    timeOnDeck: { label: 'Time resting on deck', unit: 's', expr: { op: 'timeWhere', args: [crateOnDeck] } },
    firstDelivery: { label: 'First delivered at', unit: 's', expr: { op: 'firstTime', args: [crateOnDeck] } },
  },
  objectives: [
    {
      id: 'proximity', label: 'Crate ends near the deck', unit: 'm', goal: 'minimize', weight: 2,
      expr: { op: 'distanceToRegion', ref: 'object:crate', region: 'deck' }, normalize: { worst: 4, best: 0 },
    },
    {
      id: 'resting', label: 'Time resting on the deck', unit: 's', goal: 'maximize', weight: 3,
      expr: { op: 'timeWhere', args: [crateOnDeck] }, normalize: { worst: 0, best: 15 },
    },
    {
      id: 'height', label: 'Final crate height', unit: 'm', goal: 'maximize', weight: 1,
      expr: { op: 'min', args: [{ op: 'posY', ref: 'object:crate' }, 1.8] }, normalize: { worst: 0.3, best: 1.8 },
    },
  ],
  success: { op: 'heldFor', seconds: 2, args: [crateOnDeck] },
  penalties: [
    { id: 'broken', label: 'Crate smashed', expr: { op: 'num', args: [{ op: 'broken', ref: 'object:crate' }] }, weight: 0.3 },
  ],
  disqualify: [
    {
      id: 'crate-lost', label: 'Crate thrown out of the world',
      when: {
        op: 'or', args: [
          { op: 'lt', args: [{ op: 'posY', ref: 'object:crate' }, -2] },
          { op: 'not', args: [{ op: 'between', args: [{ op: 'posX', ref: 'object:crate' }, -3.5, 13.5] }] },
          { op: 'gt', args: [{ op: 'posY', ref: 'object:crate' }, 10] },
        ],
      },
    },
    {
      id: 'machine-lost', label: 'Machine left the world',
      when: { op: 'or', args: [{ op: 'lt', args: [{ op: 'measure', name: 'minY' }, -2] }, { op: 'gt', args: [{ op: 'measure', name: 'minY' }, 10] }] },
    },
  ],
  difficultyLevels: [
    { id: 'weak-motors', label: 'Weak motors (300 N·m, 1 kW)', patch: { build: { limits: { maxMotorTorque: 300, maxPower: 1000 } } } },
    { id: 'high-gravity', label: 'Heavy world (g = 14 m/s²)', patch: { world: { gravity: { x: 0, y: -14 } } } },
  ],
  reference: { notes: 'Typical solutions: a motorised lever/catapult arm with a scoop, or a scissor lift that drives under the crate.' },
};
