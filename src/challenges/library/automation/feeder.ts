import type { ChallengeSpec, Expr, ObjectSpec, TerrainSpec } from '../../../core';
import {
  ALL_JOINTS, AUTHOR, MAT, OPEN_LOOP, add, and, between, broken, clamp, div, ge, iff, inRegion, lt, machineOutside, num, outside, posX, speed,
  maxOver, sub, tagAny, tagCount, tagMax, tagMean, firstTime,
} from './kit';

const N = 6;
const DURATION = 14;
/** Line takt: one part per cycle; consecutive parts must reach the bin between 1.0 and 2.0 s apart. */
const GAP_MIN = 1.0;
const GAP_MAX = 2.0;
const S = 0.2; // part size
const MAG_X = 1.0; // magazine centre line
/** Parts stacked in the magazine, part1 at the bottom (it leaves first). */
const parts: ObjectSpec[] = Array.from({ length: N }, (_, i) => ({
  id: `part${i + 1}`, label: `Part ${i + 1}`, body: 'dynamic', material: 'cargo', mass: 0.8,
  shapes: [{ type: 'box', width: S, height: S }], pose: { x: MAG_X, y: S / 2 + i * (S + 0.01), angle: 0 },
  tags: ['part'], fragile: { maxImpulse: 9 }, color: '#d9a441',
}));

/** Exit slot height under the magazine's right wall: room for one part, not two. */
const TERRAIN = (slot: number): TerrainSpec[] => [
  { id: 'floor', shape: { type: 'box', width: 7, height: 0.5 }, pose: { x: 1.5, y: -1.05, angle: 0 }, material: 'ground' },
  { id: 'table', label: 'Feed table', shape: { type: 'box', width: 2.25, height: 0.8 }, pose: { x: 1.25 - 2.25 / 2, y: -0.4, angle: 0 }, material: 'steel' },
  { id: 'mag-l', label: 'Magazine', shape: { type: 'box', width: 0.04, height: 1.5 }, pose: { x: MAG_X - 0.14, y: 0.15 + 0.75, angle: 0 }, material: 'steel' },
  { id: 'mag-r', shape: { type: 'box', width: 0.04, height: 1.65 - slot }, pose: { x: MAG_X + 0.14, y: slot + (1.65 - slot) / 2, angle: 0 }, material: 'steel' },
  { id: 'bin-wall', label: 'Bin wall', shape: { type: 'box', width: 0.1, height: 0.5 }, pose: { x: 2.55, y: -0.55, angle: 0 }, material: 'steel' },
];

const PART = (i: number) => `object:part${i + 1}`;
/** Time each part first reached the bin (DURATION if never). */
const T = (i: number): Expr => firstTime(inRegion(PART(i), 'bin'), DURATION);
/** Consecutive parts i, i+1 both fed, one takt apart (1.0–2.0 s): exactly one part in that cycle. */
const GAP_OK = (i: number): Expr => and(lt(T(i + 1), DURATION - 0.01), between(sub(T(i + 1), T(i)), GAP_MIN, GAP_MAX));
const METERED: Expr = add(...Array.from({ length: N - 1 }, (_, i) => num(GAP_OK(i))));

/** Resting in the bin: centre inside the bin volume and almost still. */
const inBin = and(inRegion('$item', 'bin'), lt(speed('$item'), 0.25));
const FED: Expr = tagCount('part', inBin);
/** Mean advance of the parts out of the magazine towards the table edge (fed parts count fully): a gradient for the first push. */
const PROGRESS: Expr = tagMean('part', iff(inRegion('$item', 'bin'), 1, clamp(div(sub(posX('$item'), MAG_X), 0.25), 0, 1)));
/** Furthest any part has been pushed out of the magazine (0–1, 1 = at the table edge): a gradient for the stroke itself. */
const PUSH: Expr = maxOver(tagMax('part', clamp(div(sub(posX('$item'), MAG_X), 0.25), 0, 1)));
const BROKEN: Expr = tagCount('part', broken('$item'));

/**
 * Magazine feeder (escapement). Six parts are stacked in a gravity magazine
 * standing on the feed table. The slot under the magazine's right wall is one
 * part high, so a push on the bottom part sends out exactly that part: it
 * slides off the table edge into the bin and the stack drops one place. The
 * line runs at a 1.5 s takt — one part per cycle — so consecutive parts must
 * reach the bin 1.0–2.0 s apart: a reciprocating pusher (or a cam, a kicker
 * arm) with the right stroke and rhythm.
 */
export const feeder: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-feeder',
  title: 'Magazine Feeder',
  summary: 'Six parts are stacked in a gravity magazine; feed them into the bin one per cycle — one part every 1–2 s — with a reciprocating escapement.',
  description:
    'Six 0.8 kg parts (0.2 m cubes) are stacked in a gravity magazine on the feed table. The magazine\'s left wall stops 0.15 m above ' +
    'the table, leaving a window for a pusher; its right wall stops 0.22 m above the table — a slot one part high, so only the bottom ' +
    'part can leave. A push on the bottom part slides it out through the slot and off the table edge into the bin below; the stack ' +
    'then drops one place. Build the feeder — a pusher on a slider, a cam, a kicker arm — from the mount left of the magazine. The line ' +
    'runs at a 1.5 s takt, one part per cycle: consecutive parts must reach the bin between 1.0 and 2.0 s apart (a double feed or a ' +
    'missed cycle breaks the takt). Parts are fragile: an impact impulse above 9 N·s breaks one (penalty). Scoring: parts resting in the ' +
    'bin at the end (main), the number of consecutive pairs fed one takt apart, the mean advance of the parts out of the magazine ' +
    'and the furthest any part has been pushed (gradients for the first push). Solved when all six rest in the bin intact and all five gaps are on takt. Throwing a part or the ' +
    'machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['feeder', 'escapement', 'magazine', 'takt', 'cargo'],
  difficulty: 2,
  ...AUTHOR,
  visual: {
    description: 'A tall steel magazine full of orange cubes stands on a feed table; the bin waits below the table edge on the right.',
    camera: { center: { x: 1.2, y: 0.2 }, width: 4.5 },
    accent: '#d9a441',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 6, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, cargo: { ...MAT.cargo, friction: 0.4 }, steel: MAT.steel },
  terrain: TERRAIN(0.22),
  objects: parts,
  joints: [],
  regions: [
    { id: 'bin', label: 'Bin', role: 'target', shape: { type: 'box', width: 1.25, height: 0.55 }, pose: { x: 1.875, y: -0.525, angle: 0 } },
    { id: 'magazine', label: 'Magazine', role: 'start', shape: { type: 'box', width: 0.24, height: 1.5 }, pose: { x: MAG_X, y: 0.75, angle: 0 } },
  ],
  mounts: [
    { id: 'pusher', label: 'Mount left of the magazine (table level)', on: 'ground', position: { x: 0.75, y: 0.07 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 0.55, y: 0.3, angle: 0 },
    envelope: { min: { x: 0.25, y: 0 }, max: { x: 0.9, y: 0.9 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: OPEN_LOOP,
    allowMotors: true,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 30, maxMotors: 2, maxMotorTorque: 150, maxMotorSpeed: 8, maxPower: 400, maxSprings: 4 },
  },
  simulation: { duration: DURATION, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'materials.cargo.friction', distribution: { type: 'uniform', min: 0.3, max: 0.55 } },
      { path: 'objects[part1].mass', distribution: { type: 'uniform', min: 0.6, max: 1.1 } },
      { path: 'objects[part4].mass', distribution: { type: 'uniform', min: 0.6, max: 1.1 } },
      { path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.3, max: 0.5 } },
    ],
  },
  metrics: {
    inBin: { label: 'Parts resting in the bin', expr: FED },
    metered: { label: 'Consecutive pairs fed one takt apart', expr: METERED },
    progress: { label: 'Mean advance out of the magazine (0–1)', expr: PROGRESS },
    push: { label: 'Best push out of the magazine (0–1)', expr: PUSH },
    firstFeed: { label: 'First part reached the bin', unit: 's', expr: T(0) },
    lastFeed: { label: 'Last part reached the bin', unit: 's', expr: T(N - 1) },
    broken: { label: 'Broken parts', expr: BROKEN },
  },
  objectives: [
    { id: 'fed', label: 'Parts resting in the bin', goal: 'maximize', weight: 3, expr: FED, normalize: { worst: 0, best: N } },
    { id: 'metered', label: 'Consecutive pairs fed one takt apart', goal: 'maximize', weight: 1, expr: METERED, normalize: { worst: 0, best: N - 1 } },
    { id: 'progress', label: 'Mean advance of the parts out of the magazine', goal: 'maximize', weight: 1, expr: PROGRESS, normalize: { worst: 0, best: 1 } },
    { id: 'push', label: 'Furthest a part has been pushed out of the magazine', goal: 'maximize', weight: 0.5, expr: PUSH, normalize: { worst: 0, best: 1 } },
  ],
  success: and(ge(FED, N), ge(METERED, N - 1), lt(BROKEN, 0.5)),
  penalties: [
    { id: 'broken', label: 'Broken parts', expr: BROKEN, weight: 0.04 },
  ],
  disqualify: [
    { id: 'part-lost', label: 'A part was thrown out of the cell', when: tagAny('part', outside('$item', -2.5, -1.5, 5.5, 4.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1.5, 5.5, 4.5) },
  ],
  difficultyLevels: [
    { id: 'tight-slot', label: 'Tight exit slot (0.205 m)', patch: { terrain: TERRAIN(0.205) } },
    { id: 'one-motor-weak', label: 'Single motor, 40 N·m', patch: { build: { limits: { maxMotors: 1, maxMotorTorque: 40 } } } },
  ],
  reference: {
    baselineFitness: 0,
    targetFitness: 0.95,
    notes:
      'Redesigned (v2): v1 asked to lift parts from a roller infeed over a stop and a 0.7 m wall with the envelope above them (GA 0.11; a hand-built paddle throw fed 5/6 chaotically). Now the theme is metering: a gravity magazine whose one-part exit slot makes each push release exactly one part, at a 1.5 s takt. Hand-built reference (reference.test.ts): a low plate pusher on a position-servo slider on the mount (retracted face at x 0.85, clear of the stack; 0.384 m stroke at 0.944 m/s), looping retract 0.852 s / extend 0.648 s (re-tuned 2026-12-11 after the contact tightening; was 0.4 m, 1 m/s, 0.8 / 0.7 s): 6 fed, 5/5 gaps on takt nominal and in all four variations.',
  },
};
