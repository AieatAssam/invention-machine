import type { ChallengeSpec, Expr, RegionSpec, TerrainSpec } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, inRegion, machineOutside, not, obj, outside, pick, posX, posY, slow, touching } from './shared';

const through: Expr = and(inRegion('block', 'beyond'), slow('block', 0.1), not(touching(obj('block'), 'machine')));

const FLOOR: TerrainSpec = { id: 'floor', shape: { type: 'box', width: 9, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' };
const WINDOW_H = 0.37;
/** Default sill height (a step the block can be tipped or pushed onto) and the original, harder one. */
const LOW_SILL = 0.12;
const HIGH_SILL = 0.25;
/** Wall with a 0.37 m high window whose sill is `sill` above the floor (wall x 1.5–1.8). */
function hatch(sill: number): TerrainSpec[] {
  const top = sill + WINDOW_H;
  return [
    { id: 'sill', shape: { type: 'box', width: 0.3, height: sill }, pose: { x: 1.65, y: sill / 2, angle: 0 }, material: 'concrete' },
    { id: 'lintel', shape: { type: 'box', width: 0.3, height: 1.6 }, pose: { x: 1.65, y: +(top + 0.8).toFixed(3), angle: 0 }, material: 'concrete' },
  ];
}
function windowRegion(sill: number): RegionSpec {
  return { id: 'window', label: 'Window', role: 'info', shape: { type: 'box', width: 0.3, height: WINDOW_H }, pose: { x: 1.65, y: +(sill + WINDOW_H / 2).toFixed(3), angle: 0 } };
}
const BEYOND: RegionSpec = { id: 'beyond', label: 'Far side', role: 'target', shape: { type: 'box', width: 1.5, height: 0.6 }, pose: { x: 2.6, y: 0.3, angle: 0 } };
/**
 * Feed a 0.3 m block through a 0.37 m high window whose sill is 0.12 m (default) or 0.25 m above
 * the floor, in a wall the machine cannot cross. The block must be raised to
 * the sill, kept square (a tilted block jams: its diagonal is 0.42 m) and
 * pushed through. Progress is the FINAL x of the block.
 */
export const narrowOpening: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-narrow-opening',
  title: 'Through the Hatch',
  summary: 'Lift a block onto a raised sill and push it square through a narrow window in a wall.',
  description:
    'A 2 kg, 0.3 m block sits on the floor in front of a thick wall. The only way through is a window 0.37 m high whose ' +
    'sill is 0.12 m above the floor (0.25 m in the High sill level) — barely taller than the block, and lower than its 0.42 m diagonal, so a tilted block ' +
    'jams. Build a machine on the near side (it may anchor to the floor mount) that raises the block, lines it up and ' +
    'pushes it through so it ends on the far side. Scored on the final x position of the block (weight 2), the time it ' +
    'rests on the far side released by the machine (weight 3) and a shaping term for raising it to the sill (weight 0.5). ' +
    'Throwing the block out of the cell disqualifies. Solved when the block rests on the far side for 2 continuous seconds.',
  category: 'dexterity',
  tags: ['insertion', 'alignment', 'opening', 'anchored'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A thick concrete wall with a small rectangular hatch just above the floor; a wooden block waits in front of it.',
    camera: { center: { x: 0.9, y: 0.8 }, width: 5 },
    accent: '#9a9a96',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 5, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'wood']),
  terrain: [
    FLOOR,
    ...hatch(LOW_SILL),
  ],
  objects: [
    { id: 'block', label: 'Block (2 kg)', body: 'dynamic', material: 'wood', mass: 2, shapes: [{ type: 'box', width: 0.3, height: 0.3 }], pose: { x: 0.88, y: 0.15, angle: 0 }, tags: ['cargo'] },
  ],
  joints: [],
  regions: [
    windowRegion(LOW_SILL),
    BEYOND,
  ],
  mounts: [
    { id: 'base', label: 'Floor mount', on: 'ground', position: { x: 0.3, y: 0.03 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: -0.2, y: 0.7, angle: 0 },
    envelope: { min: { x: -1.2, y: 0 }, max: { x: 0.7, y: 1.8 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 50, maxMotors: 3, maxMotorTorque: 150, maxMotorSpeed: 5, maxPower: 500 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[block].pose.x', distribution: { type: 'uniform', min: 0, max: 0.15 }, relative: true },
      { path: 'objects[block].mass', distribution: { type: 'uniform', min: 1.5, max: 3 } },
      { path: 'materials.wood.friction', distribution: { type: 'uniform', min: 0.4, max: 0.8 } },
    ],
  },
  metrics: {
    blockX: { label: 'Block final x', unit: 'm', expr: posX('block') },
    farTime: { label: 'Time resting on far side', unit: 's', expr: { op: 'timeWhere', args: [through] } },
    peakY: { label: 'Peak block height', unit: 'm', expr: { op: 'maxOver', args: [posY('block')] } },
  },
  objectives: [
    { id: 'progress', label: 'Final block x', unit: 'm', goal: 'maximize', weight: 2, expr: { op: 'min', args: [posX('block'), 2.3] }, normalize: { worst: 0.9, best: 2.3 } },
    { id: 'through', label: 'Time resting on the far side', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [through] }, normalize: { worst: 0, best: 7 } },
    { id: 'lift', label: 'Raised to the sill (shaping)', unit: 'm', goal: 'maximize', weight: 0.5, expr: { op: 'maxOver', args: [{ op: 'min', args: [posY('block'), LOW_SILL + 0.17] }] }, normalize: { worst: 0.15, best: LOW_SILL + 0.16 } },
  ],
  success: { op: 'heldFor', seconds: 2, args: [through] },
  penalties: [],
  disqualify: [
    { id: 'block-lost', label: 'Block thrown out of the cell', when: outside('block', -3.5, 4.5, -1, 4) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.8, 4.8, -1, 4.8) },
  ],
  difficultyLevels: [
    { id: 'grippy', label: 'Sticky block (friction 1.2)', patch: { materials: { wood: { friction: 1.2 } } } },
    { id: 'high-sill', label: 'High sill (0.25 m, the original hatch)', patch: { terrain: [FLOOR, ...hatch(HIGH_SILL)], regions: [windowRegion(HIGH_SILL), BEYOND] } },
  ],
  reference: {
    baselineFitness: 0.074,
    targetFitness: 0.254,
    notes: 'challenge-lab GA 20 gen × 32 (seed 1): 0.074 -> 0.254 - the block is lifted onto the 0.12 m sill and pushed into the window (x 1.55), but not yet through. With the original 0.25 m sill (now the "High sill" level) the same budget stalled at 0.07 -> 0.14 with the block jammed against the sill face. Finishing the push through the 0.3 m deep wall needs a long-reach ram or linkage (open). Seed 2: 0.155 -> 0.995, solved (robust 0.60).',
  },
};
