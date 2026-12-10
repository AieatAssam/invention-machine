import type { ChallengeSpec, Expr, ObjectSpec, ShapeSpec } from '../../../core';
import {
  ALL_JOINTS, AUTHOR, MAT, abs, add, and, clamp, div, max, mod, time, eq, fractionWhere, ge, inRegion, jointPos, lt, machineOutside, maxOver, mul, outside, rms, sub,
  tagAny, tagCount,
} from './kit';

const N = 8;
const STEP = Math.PI / 3; // one tooth pitch: 60°
const DIAL = { x: 1.25, y: 1.0 };
const R = 0.2; // ratchet-wheel (hexagon) circumradius
const RI = R * Math.cos(Math.PI / 6); // inradius: height of the top flat above the axle
/** Tokens wait in a hopper above the top of a short, gentle chute (held static) and are released bottom-first. */
const CH = 0.17; // chute slope (rad)
const CHUTE_END = { x: 0.0, y: 1.7 };
const balls: ObjectSpec[] = Array.from({ length: N }, (_, i) => ({
  id: `ball${i + 1}`, label: `Token ${i + 1}`, body: 'static', material: 'token', mass: 1,
  shapes: [{ type: 'circle', radius: 0.08 }], pose: { x: -0.9 + 0.003 * (i % 3), y: 2.05 + i * 0.19, angle: 0 }, tags: ['token'], color: '#d4a017',
}));
/** Hexagonal ratchet wheel: six teeth (corners) 60° apart, a flat on top for the detent. */
const wheelShapes: ShapeSpec[] = [
  { type: 'polygon', vertices: Array.from({ length: 6 }, (_, k) => ({ x: R * Math.cos(k * STEP), y: R * Math.sin(k * STEP) })) },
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

const DETENT: ObjectSpec = {
  id: 'detent', label: 'Detent pad (weighted, on a vertical guide)', body: 'dynamic', material: 'brass', mass: 0.8,
  shapes: [{ type: 'box', width: 0.1, height: 0.04 }], pose: { x: DIAL.x, y: DIAL.y + RI + 0.021, angle: 0 },
};
const AXLE = (coulomb: number) => ({
  id: 'counter-axle', kind: 'revolute' as const, a: 'ground', b: 'dial', anchorA: { ...DIAL }, anchorB: { x: 0, y: 0 }, load: { coulomb, viscous: 0.3 },
});

/**
 * Mechanical tally counter. Tokens roll down a short chute one by one and drop
 * into a pit. Beside their path stands the counter dial: a six-tooth (hexagonal)
 * ratchet wheel with a weighted detent pad resting on its top flat, so it only
 * rests at whole 60° steps. Left alone the tokens fall past it. No motors: the
 * machine must guide every token onto the wheel so that the token's own weight
 * indexes it by exactly one tooth on its way into the pit. Scored on the RMS
 * reading error over time and the fraction of time the reading is right; a dial
 * that never moves, or spins on, scores badly.
 */
export const counter: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-counter',
  title: 'Token Counter',
  summary: 'Every token that rolls past must index a six-tooth counter wheel by exactly one 60° step — powered only by the tokens.',
  description:
    'Eight 1 kg tokens drop from a hopper one every 1.5 s, roll down a short gentle chute and fall into the collection pit. Just to the ' +
    'right of their fall line stands the counter: a hexagonal six-tooth ratchet wheel on a free axle, with a weighted detent pad ' +
    'resting on its top flat, so the wheel only settles at whole 60° steps. Left alone, the tokens fall past it. Build a passive ' +
    'mechanism (no motors) — a ramp, a deflector, a rocking lever — that leads every token onto the wheel so that its weight turns the ' +
    'wheel by exactly one tooth (more than half a tooth, less than one and a half) on its way into the pit. At every step the reading ' +
    '|rotation| is compared with 60° × tokens in the pit; every token held up beyond its due time adds one step of error, so blocking ' +
    'the flow does not help. Scoring: RMS reading error over the run (main), the fraction of time the reading is within 0.15 rad, and ' +
    'the final error. Solved when the final reading is exact (±0.15 rad, all eight counted) and the reading was right at least 70 % of ' +
    'the time. Losing a token or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['counting', 'ratchet', 'indexing', 'passive', 'detent'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'Golden tokens drop from a hopper down a short wooden chute into a pit; a brass hexagonal counter wheel with a detent pad stands beside the drop.',
    camera: { center: { x: 0.5, y: 1.2 }, width: 4.5 },
    accent: '#d4a017',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: MAT.ground, wood: MAT.wood,
    token: { friction: 0.6, restitution: 0.1, density: 2000, color: '#d4a017' },
    brass: { friction: 0.4, restitution: 0.05, density: 8500, color: '#b5a642' },
  },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 10, height: 1 }, pose: { x: 1, y: -0.5, angle: 0 }, material: 'ground' },
    {
      id: 'chute', label: 'Chute', material: 'wood', shape: { type: 'box', width: 1.25, height: 0.1 },
      pose: { x: CHUTE_END.x - 0.625 * Math.cos(CH), y: CHUTE_END.y + 0.625 * Math.sin(CH), angle: -CH },
    },
    { id: 'hopper-back', shape: { type: 'box', width: 0.1, height: 1.8 }, pose: { x: -1.05, y: 2.8, angle: 0 }, material: 'wood' },
    { id: 'hopper-front', shape: { type: 'box', width: 0.06, height: 1.45 }, pose: { x: -0.75, y: 2.85, angle: 0 }, material: 'wood' },
    { id: 'pit-left', shape: { type: 'box', width: 0.1, height: 0.6 }, pose: { x: -0.45, y: 0.3, angle: 0 }, material: 'wood' },
    { id: 'pit-right', shape: { type: 'box', width: 0.1, height: 0.6 }, pose: { x: 2.35, y: 0.3, angle: 0 }, material: 'wood' },
  ],
  objects: [
    ...balls,
    { id: 'dial', label: 'Counter wheel (6 teeth)', body: 'dynamic', material: 'brass', mass: 2, shapes: wheelShapes, pose: { ...DIAL, angle: 0 }, tags: ['dial'] },
    DETENT,
  ],
  joints: [
    AXLE(0.3),
    { id: 'detent-guide', kind: 'prismatic', a: 'ground', b: 'detent', anchorA: { x: DIAL.x, y: DIAL.y + RI + 0.021 }, anchorB: { x: 0, y: 0 }, axis: { x: 0, y: 1 }, limits: [-0.01, 0.12] },
  ],
  regions: [
    { id: 'pit', label: 'Collection pit', role: 'target', shape: { type: 'box', width: 2.7, height: 0.6 }, pose: { x: 0.95, y: 0.3, angle: 0 } },
  ],
  mounts: [
    { id: 'chute-lip', label: 'Pivot below the chute lip', on: 'ground', position: { x: 0.12, y: 1.55 }, capacity: 2 },
    { id: 'post', label: 'Post left of the wheel', on: 'ground', position: { x: 0.8, y: 1.2 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 0.6, y: 1.3, angle: 0 },
    envelope: { min: { x: 0.05, y: 0.4 }, max: { x: 1.65, y: 2.1 } },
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
      { path: 'joints[counter-axle].load.coulomb', distribution: { type: 'uniform', min: 0.15, max: 0.6 } },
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
    { id: 'stiff-dial', label: 'Stiff dial (1.2 N·m friction)', patch: { joints: [
      AXLE(1.2),
      { id: 'detent-guide', kind: 'prismatic', a: 'ground', b: 'detent', anchorA: { x: DIAL.x, y: DIAL.y + RI + 0.021 }, anchorB: { x: 0, y: 0 }, axis: { x: 0, y: 1 }, limits: [-0.01, 0.12] },
    ] } },
  ],
  reference: {
    baselineFitness: 0.062,
    targetFitness: 0.317,
    notes:
      'Lab (nominal, passive): 10 gens x 24 reached 0.162; 30 gens x 40 reached 0.317 (final reading error 5.4 rad is still large) with a linkage of deflector beams and a sprung slider that steers tokens onto the dial pins. Blocking all tokens is punished by the LATE term; a clean one-pin-per-token escapement is the intended answer.',
  },
};
