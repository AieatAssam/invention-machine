import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, machineOutside, not, obj, outside, pick, posY, slow, touching } from './shared';

/** |angle| wrapped to [0, π]: tilt away from level. */
const tilt: Expr = { op: 'abs', args: [{ op: 'sub', args: [{ op: 'mod', args: [{ op: 'add', args: [{ op: 'angle', ref: obj('bracket') }, { op: 'const', name: 'pi' }] }, { op: 'mul', args: [2, { op: 'const', name: 'pi' }] }] }, { op: 'const', name: 'pi' }] }] };

/** Lifted, level, steady, and actually held (not resting on the floor). */
const liftedLevel = and(
  { op: 'inRegion', ref: obj('bracket'), region: 'hold' },
  { op: 'lt', args: [tilt, 0.25] },
  slow('bracket', 0.15),
  not(touching(obj('bracket'), 'terrain')),
);

/**
 * Lift an awkward compound object: an L-shaped steel bracket with a heavy
 * knob on one end, so its centre of mass is far from its geometric middle.
 * It must be raised into a hold zone and kept LEVEL — a naive single-point
 * lift tips it. Anti-exploit: held = in zone, level, slow, not touching the
 * floor; height is the FINAL height; throwing it disqualifies.
 */
export const irregularLift: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-irregular-lift',
  title: 'Awkward Bracket Lift',
  summary: 'Lift an L-shaped bracket with an off-centre knob into the air and hold it level.',
  description:
    'A 10 kg L-shaped bracket lies on the floor: a 1.2 m bar with an upright tab at one end and a heavy round knob at the ' +
    'other, so its centre of mass sits well off its middle. Build a lifter (it may anchor to the pillar mount, may start beside or above the bracket and may pin or sling onto the ' +
    'two lifting eyes on top of the bar) that raises ' +
    'the bracket into the hold zone 1.1–1.7 m above the floor and keeps it level (tilt < 0.25 rad), steady (< 0.15 m/s) ' +
    'and off the floor. Scored on the final height of the bracket (weight 2), the time it spends lifted and level ' +
    '(weight 3), and small shaping terms for its peak height and for contact time with the machine. Throwing the bracket out of the cell or the machine ' +
    'leaving it disqualifies. Solved when the bracket is held lifted and level for 3 continuous seconds.',
  category: 'handling',
  tags: ['lifting', 'irregular', 'balance', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A steel L-bracket with a heavy round knob lies on a concrete floor beside a short concrete pillar with an anchor; a dashed hold zone floats above it.',
    camera: { center: { x: 0.6, y: 1 }, width: 6 },
    accent: '#8d99a6',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'steel']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 11, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'pillar', shape: { type: 'box', width: 0.3, height: 0.6 }, pose: { x: 0, y: 0.3, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    {
      id: 'bracket', label: 'L-bracket with knob (10 kg)', body: 'dynamic', material: 'steel', mass: 10,
      shapes: [
        { type: 'box', width: 1.2, height: 0.12 },
        { type: 'box', width: 0.12, height: 0.42, offset: { x: 0.54, y: 0.27, angle: 0 } },
        { type: 'circle', radius: 0.17, offset: { x: -0.48, y: 0.1 } },
      ],
      pose: { x: 1.45, y: 0.08, angle: 0 }, tags: ['cargo'],
    },
  ],
  joints: [],
  regions: [
    { id: 'hold', label: 'Hold zone', role: 'target', shape: { type: 'box', width: 1.8, height: 0.6 }, pose: { x: 1.3, y: 1.4, angle: 0 } },
  ],
  mounts: [
    { id: 'anchor', label: 'Pillar anchor', on: 'ground', position: { x: 0, y: 0.63 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
    // Two lifting eyes on top of the bar (pins / slings only, so a single eye still lets the bracket swing and tip;
    // a level lift needs both, e.g. a spreader or two hoist arms). Without any attachment point random lifters could
    // only wedge under the bracket from above (GA 12 x 32: 0.053 -> 0.065, flat).
    { id: 'eye-left', label: 'Lifting eye (left)', on: 'bracket', position: { x: -0.3, y: 0.06 }, allowedJoints: ['revolute', 'distance'], capacity: 1 },
    { id: 'eye-right', label: 'Lifting eye (right)', on: 'bracket', position: { x: 0.3, y: 0.06 }, allowedJoints: ['revolute', 'distance'], capacity: 1 },
  ],
  build: {
    spawn: { x: 0.6, y: 1.2, angle: 0 },
    envelope: { min: { x: -1.0, y: 0.03 }, max: { x: 2.3, y: 2.4 } }, // reaches the floor so the lifting eyes are usable
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 80, maxMotors: 4, maxMotorTorque: 500, maxMotorSpeed: 4, maxPower: 1200 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[bracket].mass', distribution: { type: 'uniform', min: 8, max: 13 } },
      { path: 'objects[bracket].pose.x', distribution: { type: 'uniform', min: -0.1, max: 0.2 }, relative: true },
      { path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.3, max: 0.6 } },
    ],
  },
  metrics: {
    height: { label: 'Final bracket height', unit: 'm', expr: posY('bracket') },
    tilt: { label: 'Final tilt', unit: 'rad', expr: tilt },
    peak: { label: 'Peak bracket height', unit: 'm', expr: { op: 'maxOver', args: [posY('bracket')] } },
    heldTime: { label: 'Time lifted & level', unit: 's', expr: { op: 'timeWhere', args: [liftedLevel] } },
  },
  objectives: [
    { id: 'height', label: 'Final height', unit: 'm', goal: 'maximize', weight: 2, expr: { op: 'min', args: [posY('bracket'), 1.4] }, normalize: { worst: 0.1, best: 1.4 } },
    { id: 'held', label: 'Time lifted & level', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [liftedLevel] }, normalize: { worst: 0, best: 8 } },
    { id: 'contact', label: 'Time in contact with the bracket (shaping)', unit: 's', goal: 'maximize', weight: 0.3, expr: { op: 'timeWhere', args: [touching(obj('bracket'), 'machine')] }, normalize: { worst: 0, best: 12 } },
    { id: 'peak', label: 'Peak height (shaping)', unit: 'm', goal: 'maximize', weight: 0.5, expr: { op: 'maxOver', args: [{ op: 'min', args: [posY('bracket'), 1.4] }] }, normalize: { worst: 0.1, best: 1.4 } },
  ],
  success: { op: 'heldFor', seconds: 3, args: [liftedLevel] },
  penalties: [],
  disqualify: [
    { id: 'bracket-lost', label: 'Bracket thrown out of the cell', when: outside('bracket', -4, 5, -1, 4.5) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-4.5, 5.5, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'heavy', label: 'Heavier world (g = 13 m/s²)', patch: { world: { gravity: { x: 0, y: -13 } } } },
    { id: 'strict', label: 'Strict level (tilt from a 2-motor budget)', patch: { build: { limits: { maxMotors: 2, maxPower: 700 } } } },
  ],
  reference: {
    baselineFitness: 0.239,
    targetFitness: 0.93,
    notes:
      'challenge-lab 20 gens x 32 (seed 1, 2026-12-10), with the lifting eyes and full-height envelope: 0.239 -> 0.483 (bracket lifted to 1.8 m but upside down, so no level hold), no success. Without them (12 gens): 0.053 -> 0.065, flat (random lifters could only wedge under the bracket from above). Reference: a motorised arm on the pillar anchor with a counter-rotated spreader bar slung to both eyes holds it level, fitness 0.93 on every variation (references.test.ts); a single-point lift tips it.',
  },
};
