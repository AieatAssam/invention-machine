import type { ChallengeSpec, ObjectSpec, TerrainSpec } from '../../../core';
import {
  ALL_JOINTS, AUTHOR, MAT, OPEN_LOOP, and, broken, gt, maxOver, min, not, posY, tagMax, distToRegion, ge, inRegion, lt, machineOutside, outside, posX, iff, clamp, sub, speed, tagAny, tagCount, tagMean,
  touching,
} from './kit';

const N = 6;
const blocks: ObjectSpec[] = Array.from({ length: N }, (_, i) => ({
  id: `part${i + 1}`, label: `Part ${i + 1}`, body: 'static', material: 'cargo', mass: 0.8,
  shapes: [{ type: 'box', width: 0.2, height: 0.2 }], pose: { x: -2.45, y: 2.85 + i * 0.3, angle: -0.6 },
  tags: ['part'], fragile: { maxImpulse: 9 }, color: '#d9a441',
}));

const TERRAIN = (wall: number): TerrainSpec[] => [
  { id: 'floor', shape: { type: 'box', width: 14, height: 1 }, pose: { x: 1, y: -0.5, angle: 0 }, material: 'ground' },
  { id: 'chute', shape: { type: 'box', width: 3.2, height: 0.1 }, pose: { x: -1.52, y: 1.6, angle: -0.6 }, material: 'wood', label: 'Chute' },
  { id: 'chute-back', shape: { type: 'box', width: 0.1, height: 2.8 }, pose: { x: -2.95, y: 3.5, angle: 0 }, material: 'wood' },
  { id: 'infeed', shape: { type: 'box', width: 2.55, height: 0.1 }, pose: { x: 1.05, y: 0.45, angle: -0.15 }, material: 'rollers', label: 'Roller infeed' },
  { id: 'stop', shape: { type: 'box', width: 0.06, height: 0.24 }, pose: { x: 2.3, y: 0.34, angle: 0 }, material: 'steel', label: 'End stop' },
  { id: 'bin-wall-l', shape: { type: 'box', width: 0.1, height: wall }, pose: { x: 3.45, y: wall / 2, angle: 0 }, material: 'steel', label: 'Bin wall' },
  { id: 'bin-wall-r', shape: { type: 'box', width: 0.1, height: wall + 0.3 }, pose: { x: 4.75, y: (wall + 0.3) / 2, angle: 0 }, material: 'steel' },
];

/** Mean advance past the end stop toward the bin centre (parts in the bin count fully). */
const PROGRESS = tagMean('part', iff(inRegion('$item', 'bin'), 1.8, clamp(sub(posX('$item'), 2.3), 0, 1.8)));

/**
 * Highest an intact part has been raised near or past the end stop (x > 1.9 m), capped above the wall top.
 * Exploration gradient: a queued part sits at y ≈ 0.43 m, the wall top is 0.7 m.
 */
const PEAK_LIFT = maxOver(tagMax('part', iff(and(gt(posX('$item'), 1.9), not(broken('$item'))), min(posY('$item'), 0.95), 0.43)));

/** Resting in the bin: centre inside the bin volume and almost still. */
const inBin = and(inRegion('$item', 'bin'), lt(speed('$item'), 0.25));

/**
 * Hopper feeder. Parts slide down a chute one by one and pile up on the shop
 * floor; a walled bin stands beyond a 0.7 m wall. The machine must lift or
 * toss every part over the wall. Anti-exploit: only parts RESTING in the bin
 * count (end state), hard impacts break parts (penalty), parts or machine
 * leaving the cell disqualify, and a gradient term rewards bringing parts
 * closer to the bin so evolution has something to climb.
 */
export const feeder: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-feeder',
  title: 'Hopper Feeder',
  summary: 'Six parts slide down a chute onto the floor; lift every one of them over a 0.7 m wall into the bin.',
  description:
    'Every 1.5 s a 0.8 kg part is released at the top of a wooden chute. It slides down onto a frictionless roller infeed and queues ' +
    'against an end stop under your machine. Beyond the working cell stands a bin with a 0.7 m wall. Build a feeder (paddle wheel, ' +
    'bucket elevator, flipper, tipping tray…) that moves every part over the stop and the wall into the bin within 16 s. ' +
    'Parts only count while RESTING inside the bin at the end. Scoring: parts in the bin (main), the mean advance of the parts past ' +
    'the end stop towards the bin (progress gradient), and the highest an intact part was lifted near the stop (exploration gradient). Parts are fragile: an impact impulse above 9 N·s breaks a part (penalty per broken ' +
    'part). Throwing a part or the machine out of the cell disqualifies. Solved when all six parts rest in the bin and none is broken.',
  category: 'automation',
  tags: ['feeder', 'conveyor', 'bin', 'cargo', 'timing'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A steep wooden chute on the left drops small orange parts onto the shop floor; on the right a grey walled bin waits beyond the work cell.',
    camera: { center: { x: 1.2, y: 1.4 }, width: 10 },
    accent: '#d9a441',
  },
  world: { bounds: { min: { x: -6, y: -2 }, max: { x: 8, y: 8 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, wood: MAT.wood, cargo: { ...MAT.cargo, friction: 0.3 }, steel: MAT.steel, rollers: { friction: 0, restitution: 0.05, density: 1000, color: '#7d8590' } },
  terrain: TERRAIN(0.7),
  objects: blocks,
  joints: [],
  regions: [
    { id: 'bin', label: 'Bin', role: 'target', shape: { type: 'box', width: 1.2, height: 0.9 }, pose: { x: 4.1, y: 0.45, angle: 0 } },
    { id: 'cell', label: 'Work cell', role: 'info', shape: { type: 'box', width: 12, height: 7 }, pose: { x: 0.5, y: 3, angle: 0 } },
  ],
  mounts: [
    { id: 'post-low', label: 'Low pivot post', on: 'ground', position: { x: 2.75, y: 0.55 }, capacity: 2 },
    { id: 'post-high', label: 'High pivot post', on: 'ground', position: { x: 1.7, y: 1.3 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 2.2, y: 1.2, angle: 0 },
    envelope: { min: { x: 0.9, y: 0.5 }, max: { x: 3.35, y: 2.6 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: OPEN_LOOP,
    allowMotors: true,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 3, maxMotorTorque: 150, maxMotorSpeed: 8, maxPower: 600, maxSprings: 4 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.5 },
  events: blocks.map((b, i) => ({ at: i * 1.5, type: 'releaseObject' as const, object: b.id })),
  variations: {
    count: 4,
    params: [
      { path: 'materials.cargo.friction', distribution: { type: 'uniform', min: 0.24, max: 0.4 } },
      { path: 'objects[part1].mass', distribution: { type: 'uniform', min: 0.6, max: 1.2 } },
      { path: 'objects[part4].mass', distribution: { type: 'uniform', min: 0.6, max: 1.2 } },
      { path: 'terrain[chute].pose.angle', distribution: { type: 'uniform', min: -0.04, max: 0.04 }, relative: true },
    ],
  },
  metrics: {
    inBin: { label: 'Parts resting in the bin', expr: tagCount('part', inBin) },
    progress: { label: 'Mean advance past the stop', unit: 'm', expr: PROGRESS },
    meanDist: { label: 'Mean distance of parts to the bin', unit: 'm', expr: tagMean('part', distToRegion('$item', 'bin')) },
    peakLift: { label: 'Highest lift of an intact part near the stop', unit: 'm', expr: PEAK_LIFT },
    broken: { label: 'Broken parts', expr: tagCount('part', broken('$item')) },
    touchingMachine: { label: 'Parts touching the machine at the end', expr: tagCount('part', touching('$item', 'machine')) },
  },
  objectives: [
    { id: 'fed', label: 'Parts resting in the bin', goal: 'maximize', weight: 3, expr: tagCount('part', inBin), normalize: { worst: 0, best: N } },
    {
      id: 'progress', label: 'Mean advance of parts past the end stop', unit: 'm', goal: 'maximize', weight: 1,
      expr: PROGRESS, normalize: { worst: 0, best: 1.8 },
    },
    {
      id: 'lift', label: 'Highest lift of an intact part near the stop', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: PEAK_LIFT, normalize: { worst: 0.45, best: 0.95 },
    },
  ],
  success: and(ge(tagCount('part', inBin), N), lt(tagCount('part', broken('$item')), 0.5)),
  penalties: [
    { id: 'broken', label: 'Broken parts', expr: tagCount('part', broken('$item')), weight: 0.04 },
  ],
  disqualify: [
    { id: 'part-lost', label: 'A part was thrown out of the cell', when: tagAny('part', outside('$item', -5.5, -1, 7.5, 6.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-5.5, -1, 7.5, 6.5) },
  ],
  difficultyLevels: [
    { id: 'tall-wall', label: 'Tall bin wall (1.1 m)', patch: { terrain: TERRAIN(1.1) } },
    { id: 'one-motor', label: 'Single motor, 300 W', patch: { build: { limits: { maxMotors: 1, maxPower: 300 } } } },
  ],
  reference: {
    baselineFitness: 0.011,
    targetFitness: 0.167,
    notes:
      'Lab (nominal, 10 gens x 24): inert machines score 0 because progress only counts parts past the end stop. Evolution first finds a motorised sweeper arm on the base mount that flicks the queued front part over the stop; clearing the 0.7 m wall into the bin needs a timed lifting paddle (not found in short runs).',
  },
};
