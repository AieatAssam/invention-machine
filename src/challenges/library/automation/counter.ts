import type { ChallengeSpec, Expr, ObjectSpec, ShapeSpec } from '../../../core';
import {
  ALL_JOINTS, AUTHOR, MAT, abs, add, and, clamp, div, max, mod, time, eq, fractionWhere, ge, inRegion, jointPos, lt, machineOutside, maxOver, mul, outside, rms, sub,
  tagAny, tagCount,
} from './kit';

const N = 8;
const STEP = Math.PI / 3; // one pin pitch: 60°
const balls: ObjectSpec[] = Array.from({ length: N }, (_, i) => ({
  id: `ball${i + 1}`, label: `Token ${i + 1}`, body: 'static', material: 'token', mass: 1,
  shapes: [{ type: 'circle', radius: 0.08 }], pose: { x: -0.8 + 0.003 * (i % 3), y: 2.15 + i * 0.19, angle: 0 }, tags: ['token'], color: '#d4a017',
}));
const wheelShapes: ShapeSpec[] = [
  { type: 'circle', radius: 0.2 },
  ...Array.from({ length: 6 }, (_, k) => ({ type: 'circle' as const, radius: 0.04, offset: { x: 0.26 * Math.cos(k * STEP + STEP / 2), y: 0.26 * Math.sin(k * STEP + STEP / 2) } })),
];

/** Tokens counted so far: those that have dropped into the pit. */
const COUNT: Expr = tagCount('token', inRegion('$item', 'pit'));
/** Tokens due in the pit by now (token k released at 1.5·k s; ~1 s of slack after its natural arrival). */
const XD: Expr = div(sub(time, 2.5), 1.5);
const DUE: Expr = clamp(add(sub(XD, mod(XD, 1)), 1), 0, N);
/** Tokens held up by the machine (blocking the flow is not counting). */
const LATE: Expr = max(0, sub(DUE, COUNT));
/** Counter reading error: |rotation| should be STEP × count (either direction), plus one step per token held up. */
const ERR: Expr = add(abs(sub(abs(jointPos('counter-axle')), mul(STEP, COUNT))), mul(STEP, LATE));
const IN_STEP: Expr = lt(ERR, 0.15);

/**
 * Mechanical tally counter. Tokens roll down a chute one by one and drop into
 * a pit; a pin wheel (the counter dial, 6 pins, friction-held) must advance by
 * exactly one pin pitch (60°) per token. No motors: the falling tokens are the
 * only power source, so the machine must be a ratchet/escapement linkage that
 * turns each token's passage into one indexed step. Scored on the RMS reading
 * error over time and the fraction of time the reading is right; a dial that
 * never moves, or spins freely, scores badly.
 */
export const counter: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-counter',
  title: 'Token Counter',
  summary: 'Every token that rolls past must advance a pin-wheel counter dial by exactly one 60° step — powered only by the tokens.',
  description:
    'Eight 1 kg tokens roll down a chute one every 1.5 s and drop into a collection pit. To the right hangs a counter dial: a wheel with ' +
    'six pins on a friction-held axle. Build a passive mechanism (no motors) — a ratchet lever, a pawl, a rocking escapement — that the ' +
    'tokens operate on their way into the pit and that advances the dial by exactly one pin pitch (60°) per token. At every step the ' +
    'dial reading |rotation| is compared with 60° × tokens in the pit; every token held up beyond its due time (1 s after it would naturally arrive) adds one step of error, so blocking the flow does not help. Scoring: RMS reading error over the run (main), the fraction of time ' +
    'the reading is within 0.15 rad, and the final error. Solved when the final reading is exact (±0.15 rad, all eight counted) and the ' +
    'reading was right at least 70 % of the time. Losing a token or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['counting', 'ratchet', 'escapement', 'passive', 'indexing'],
  difficulty: 4,
  ...AUTHOR,
  visual: {
    description: 'Golden tokens roll down a wooden chute and drop into a pit; a brass pin-wheel counter dial hangs on the right.',
    camera: { center: { x: 1.6, y: 1.4 }, width: 7.5 },
    accent: '#d4a017',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 8, y: 7 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: MAT.ground, wood: MAT.wood,
    token: { friction: 0.6, restitution: 0.1, density: 2000, color: '#d4a017' },
    brass: { friction: 0.4, restitution: 0.05, density: 8500, color: '#b5a642' },
  },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 12, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'chute', shape: { type: 'box', width: 2.6, height: 0.1 }, pose: { x: 0.25, y: 1.45, angle: -0.24 }, material: 'wood', label: 'Chute' },
    { id: 'hopper-back', shape: { type: 'box', width: 0.1, height: 2.6 }, pose: { x: -1.05, y: 3.0, angle: 0 }, material: 'wood' },
    { id: 'hopper-front', shape: { type: 'box', width: 0.06, height: 1.4 }, pose: { x: -0.57, y: 2.9, angle: 0 }, material: 'wood' },
    { id: 'pit-left', shape: { type: 'box', width: 0.1, height: 0.6 }, pose: { x: 1.4, y: 0.3, angle: 0 }, material: 'wood' },
    { id: 'pit-right', shape: { type: 'box', width: 0.1, height: 0.8 }, pose: { x: 4.6, y: 0.4, angle: 0 }, material: 'wood' },
  ],
  objects: [
    ...balls,
    { id: 'dial', label: 'Counter dial (6 pins)', body: 'dynamic', material: 'brass', mass: 2, shapes: wheelShapes, pose: { x: 3.3, y: 1.7, angle: 0 }, tags: ['dial'] },
  ],
  joints: [
    { id: 'counter-axle', kind: 'revolute', a: 'ground', b: 'dial', anchorA: { x: 3.3, y: 1.7 }, anchorB: { x: 0, y: 0 }, load: { coulomb: 1.5, viscous: 0.3 } },
  ],
  regions: [
    { id: 'pit', label: 'Collection pit', role: 'target', shape: { type: 'box', width: 3.1, height: 0.6 }, pose: { x: 3.0, y: 0.3, angle: 0 } },
  ],
  mounts: [
    { id: 'lever-pivot', label: 'Lever pivot', on: 'ground', position: { x: 2.2, y: 1.25 }, capacity: 2 },
    { id: 'pawl-pivot', label: 'Pawl pivot (near the dial)', on: 'ground', position: { x: 2.75, y: 1.95 }, capacity: 2 },
    { id: 'chute-end', label: 'Pivot at the chute end', on: 'ground', position: { x: 1.65, y: 1.0 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 2.3, y: 1.6, angle: 0 },
    envelope: { min: { x: 1.62, y: 0.75 }, max: { x: 2.98, y: 2.6 } },
    allowedParts: ['beam', 'plate', 'polygon', 'weight', 'wheel'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: [],
    allowMotors: false,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 15, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 4, maxSpringStiffness: 3000 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  events: balls.map((b, i) => ({ at: i * 1.5, type: 'releaseObject' as const, object: b.id })),
  variations: {
    count: 4,
    params: [
      { path: 'joints[counter-axle].load.coulomb', distribution: { type: 'uniform', min: 1.0, max: 2.2 } },
      { path: 'materials.token.friction', distribution: { type: 'uniform', min: 0.4, max: 0.8 } },
      { path: 'events[3].at', distribution: { type: 'uniform', min: -0.3, max: 0.3 }, relative: true },
      { path: 'events[6].at', distribution: { type: 'uniform', min: -0.3, max: 0.3 }, relative: true },
    ],
  },
  metrics: {
    counted: { label: 'Tokens in the pit', expr: COUNT },
    held: { label: 'Most tokens held up at once', expr: maxOver(LATE) },
    dial: { label: 'Dial rotation', unit: 'rad', expr: jointPos('counter-axle') },
    error: { label: 'Final reading error', unit: 'rad', expr: ERR },
    rmsError: { label: 'RMS reading error', unit: 'rad', expr: rms(ERR) },
    correct: { label: 'Fraction of time reading right', expr: fractionWhere(IN_STEP) },
    worst: { label: 'Worst reading error', unit: 'rad', expr: maxOver(ERR) },
  },
  objectives: [
    { id: 'rms', label: 'RMS reading error', unit: 'rad', goal: 'minimize', weight: 3, expr: rms(ERR), normalize: { worst: 4.8, best: 0.1 } },
    { id: 'correct', label: 'Fraction of time reading right', goal: 'maximize', weight: 1, expr: fractionWhere(IN_STEP), normalize: { worst: 0.15, best: 0.9 } },
    { id: 'final', label: 'Final reading error', unit: 'rad', goal: 'minimize', weight: 1, expr: ERR, normalize: { worst: 8.4, best: 0 } },
  ],
  success: and(eq(COUNT, N), lt(ERR, 0.15), ge(fractionWhere(IN_STEP), 0.7)),
  penalties: [],
  disqualify: [
    { id: 'token-lost', label: 'A token left the cell', when: tagAny('token', outside('$item', -3.5, -1, 7.5, 6.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.5, -1, 7.5, 6.5) },
  ],
  difficultyLevels: [
    { id: 'stiff-dial', label: 'Stiff dial (3 N·m friction)', patch: { joints: [
      { id: 'counter-axle', kind: 'revolute', a: 'ground', b: 'dial', anchorA: { x: 3.3, y: 1.7 }, anchorB: { x: 0, y: 0 }, load: { coulomb: 3, viscous: 0.3 } },
    ] } },
  ],
  reference: {
    baselineFitness: 0.062,
    targetFitness: 0.317,
    notes:
      'Lab (nominal, passive): 10 gens x 24 reached 0.162; 30 gens x 40 reached 0.317 (final reading error 5.4 rad is still large) with a linkage of deflector beams and a sprung slider that steers tokens onto the dial pins. Blocking all tokens is punished by the LATE term; a clean one-pin-per-token escapement is the intended answer.',
  },
};
