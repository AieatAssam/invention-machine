import type { ChallengeSpec, ObjectSpec } from '../../../core';
import {
  ALL_JOINTS, AUTHOR, MAT, OPEN_LOOP, add, and, eq, inRegion, machineOutside, max, min, outside, sub, tagAny, tagCount,
} from './kit';

const N = 9;
/** Small fixed offsets so the stream does not stack into a perfectly balanced column. */
const JITTER = [0.012, -0.017, 0.006, -0.009, 0.015, -0.004, 0.01, -0.014, 0.003];
const balls: ObjectSpec[] = Array.from({ length: N }, (_, i) => ({
  id: `ball${i + 1}`, label: `Ball ${i + 1}`, body: 'static', material: 'ball', mass: 0.4,
  shapes: [{ type: 'circle', radius: 0.09 }], pose: { x: 2.0 + JITTER[i], y: 2.9 + i * 0.22, angle: 0 }, tags: ['ball'], color: '#3a7bd5',
}));

const count = (bin: string) => tagCount('ball', inRegion('$item', bin));
const cA = count('bin-a'), cB = count('bin-b'), cC = count('bin-c');
const binned = add(cA, cB, cC);
/** Evenness: the emptiest bin. */
const EVEN = min(cA, cB, cC);
/** Balance: balls binned minus the spread between fullest and emptiest bin (spilling never helps). */
const BALANCE = sub(binned, sub(max(cA, cB, cC), EVEN));

/**
 * Three-way distributor. Balls drop one by one straight into the middle bin;
 * the machine must share them out evenly between three bins. Scoring is the
 * emptiest bin plus a balance term (binned − (max − min)), so dumping all balls
 * in one bin scores 0 and spilling balls never helps. Spilled balls are also
 * penalised. A timed diverter or a ball-toggled flip-flop solves it.
 */
export const distributor: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-distributor',
  title: 'Three-Way Distributor',
  summary: 'Nine balls drop one by one into the middle bin; share them out evenly, three per bin.',
  description:
    'Every 1.2 s a 0.4 kg ball is released from the dispenser above the middle bin and falls straight down. Below the dispenser ' +
    'stand three bins side by side. Build a distributor — a timed diverter flap, a rotating splitter, a ball-toggled flip-flop… — ' +
    'that sends the stream to all three bins evenly. Scoring: the number of balls in the EMPTIEST bin (3 is perfect) and a balance score ' +
    '(balls binned minus the difference between the fullest and the emptiest bin). Every ball that ends outside the bins costs a small ' +
    'penalty. Throwing balls or the machine out of the cell disqualifies. Solved when every bin holds exactly three balls.',
  category: 'automation',
  tags: ['distribution', 'diverter', 'timing', 'flip-flop', 'balls'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A vertical dispenser drops blue balls towards three steel bins in a row; the machine lives in the gap between.',
    camera: { center: { x: 2, y: 1.8 }, width: 7 },
    accent: '#3a7bd5',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 8, y: 8 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: MAT.steel, ball: { friction: 0.5, restitution: 0.2, density: 900, color: '#3a7bd5' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 12, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'wall-l', shape: { type: 'box', width: 0.08, height: 1.0 }, pose: { x: 0.46, y: 0.5, angle: 0 }, material: 'steel' },
    { id: 'div-ab', shape: { type: 'box', width: 0.08, height: 0.9 }, pose: { x: 1.5, y: 0.45, angle: 0 }, material: 'steel' },
    { id: 'div-bc', shape: { type: 'box', width: 0.08, height: 0.9 }, pose: { x: 2.5, y: 0.45, angle: 0 }, material: 'steel' },
    { id: 'wall-r', shape: { type: 'box', width: 0.08, height: 1.0 }, pose: { x: 3.54, y: 0.5, angle: 0 }, material: 'steel' },
  ],
  objects: balls,
  joints: [],
  regions: [
    { id: 'bin-a', label: 'Bin A', role: 'target', shape: { type: 'box', width: 0.96, height: 1.0 }, pose: { x: 1.0, y: 0.5, angle: 0 } },
    { id: 'bin-b', label: 'Bin B', role: 'target', shape: { type: 'box', width: 0.92, height: 1.0 }, pose: { x: 2.0, y: 0.5, angle: 0 } },
    { id: 'bin-c', label: 'Bin C', role: 'target', shape: { type: 'box', width: 0.96, height: 1.0 }, pose: { x: 3.0, y: 0.5, angle: 0 } },
  ],
  mounts: [
    { id: 'pivot-left', label: 'Flap pivot left of the stream', on: 'ground', position: { x: 1.55, y: 1.45 }, capacity: 2 },
    { id: 'pivot-right', label: 'Flap pivot right of the stream', on: 'ground', position: { x: 2.45, y: 1.45 }, capacity: 2 },
    { id: 'post-left', label: 'Left post', on: 'ground', position: { x: 0.9, y: 1.8 }, capacity: 2 },
    { id: 'post-right', label: 'Right post', on: 'ground', position: { x: 3.1, y: 1.8 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 2, y: 1.75, angle: 0 },
    envelope: { min: { x: 0.5, y: 1.1 }, max: { x: 3.5, y: 2.6 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: OPEN_LOOP,
    allowMotors: true,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 25, maxMotors: 2, maxMotorTorque: 60, maxMotorSpeed: 8, maxPower: 300, maxSprings: 4 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  events: balls.map((b, i) => ({ at: 0.3 + i * 1.2, type: 'releaseObject' as const, object: b.id })),
  variations: {
    count: 4,
    params: [
      { path: 'materials.ball.restitution', distribution: { type: 'uniform', min: 0.1, max: 0.35 } },
      { path: 'objects[ball1].pose.x', distribution: { type: 'uniform', min: -0.04, max: 0.04 }, relative: true },
      { path: 'objects[ball4].pose.x', distribution: { type: 'uniform', min: -0.04, max: 0.04 }, relative: true },
      { path: 'objects[ball7].pose.x', distribution: { type: 'uniform', min: -0.04, max: 0.04 }, relative: true },
    ],
  },
  metrics: {
    a: { label: 'Balls in bin A', expr: cA },
    b: { label: 'Balls in bin B', expr: cB },
    c: { label: 'Balls in bin C', expr: cC },
    spilled: { label: 'Balls outside the bins', expr: sub(N, binned) },
  },
  objectives: [
    { id: 'even', label: 'Balls in the emptiest bin', goal: 'maximize', weight: 2, expr: EVEN, normalize: { worst: 0, best: 3 } },
    { id: 'balance', label: 'Balance (binned − spread)', goal: 'maximize', weight: 2, expr: BALANCE, normalize: { worst: 0, best: N } },
  ],
  success: and(eq(cA, 3), eq(cB, 3), eq(cC, 3)),
  penalties: [{ id: 'spilled', label: 'Balls spilled outside the bins', expr: sub(N, binned), weight: 0.02 }],
  disqualify: [
    { id: 'ball-lost', label: 'A ball was thrown out of the cell', when: tagAny('ball', outside('$item', -3.5, -1, 7.5, 7.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.5, -1, 7.5, 7.5) },
  ],
  difficultyLevels: [
    { id: 'fast-stream', label: 'Fast stream (0.8 s between balls)', patch: { events: balls.map((b, i) => ({ at: 0.3 + i * 0.8, type: 'releaseObject', object: b.id })) } },
    { id: 'passive', label: 'No motors (ball-powered flip-flop)', patch: { build: { allowMotors: false, limits: { maxMotors: 0 } } } },
  ],
  reference: {
    baselineFitness: 0.056,
    targetFitness: 0.647,
    notes:
      'Lab (nominal, 10 gens x 24): static deflectors cannot split a stream evenly; champions use an oscillator-driven flap on one of the two pivots outside the stream that tips successive balls left/right. Fixed after adversarial probes: the former stream-centre mount let three welded plates score 0.667.',
  },
};
