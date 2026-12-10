import type { ChallengeSpec, Expr, ObjectSpec, ShapeSpec } from '../../../core';
import {
  ALL_JOINTS, AUTHOR, MAT, abs, add, and, clamp, div, max, mod, time, eq, fractionWhere, ge, inRegion, jointPos, lt, machineOutside, maxOver, mul, outside, rms, sub,
  tagAny, tagCount,
} from './kit';

const N = 8;
const STEP = Math.PI / 3; // one tooth pitch: 60°
const DIAL = { x: 1.25, y: 1.35 };
const R = 0.2; // ratchet-wheel (hexagon) circumradius
const RI = R * Math.cos(Math.PI / 6); // inradius: height of the top flat above the axle
/** Tokens wait in a hopper above the top of a short, gentle chute (held static) and are released bottom-first. */
const CH = 0.17; // chute slope (rad)
const CHUTE_END = { x: 0.0, y: 1.7 };
const balls: ObjectSpec[] = Array.from({ length: N }, (_, i) => ({
  id: `ball${i + 1}`, label: `Token ${i + 1}`, body: 'static', material: 'token', mass: 1,
  shapes: [{ type: 'circle', radius: 0.08 }], pose: { x: -0.9 + 0.003 * (i % 3), y: 2.05 + i * 0.19, angle: 0 }, tags: ['token'], color: '#d4a017',
}));
/** Hood over the wheel (terrain): left edge, roof height at its centre, bottom of the lip that closes the window top. */
const HOOD = { left: 0.8, right: 1.75, y: 1.89, lip: 1.73, sill: 1.37 };
const SPOKE = 0.12; // spoke length beyond the hexagon corners
/**
 * Star wheel: a hexagonal core (a flat on top for the detent) with six spokes on its corners, 60° apart. A token
 * dropped into the pocket between two spokes on the rising side is carried down by its own weight and released
 * one pocket later.
 */
const wheelShapes: ShapeSpec[] = [
  { type: 'polygon', vertices: Array.from({ length: 6 }, (_, k) => ({ x: R * Math.cos(k * STEP), y: R * Math.sin(k * STEP) })) },
  ...Array.from({ length: 6 }, (_, k): ShapeSpec => ({
    type: 'box', width: SPOKE + 0.02, height: 0.03,
    offset: { x: (R + SPOKE / 2 - 0.01) * Math.cos(k * STEP), y: (R + SPOKE / 2 - 0.01) * Math.sin(k * STEP), angle: k * STEP },
  })),
];

/** Tokens counted so far: those that have dropped into the pit. */
const COUNT: Expr = tagCount('token', inRegion('$item', 'pit'));
/** Tokens due in the pit by now (token k released at 1.5·k s; ~2 s of slack after its natural fall time for the ride through the wheel). */
const XD: Expr = div(sub(time, 3.5), 1.5);
const DUE: Expr = clamp(add(sub(XD, mod(XD, 1)), 1), 0, N);
/** Tokens held up by the machine (blocking the flow is not counting). */
const LATE: Expr = max(0, sub(DUE, COUNT));
/** Counter reading error: |rotation| should be STEP × count (either direction), plus one step per token held up. */
const ERR: Expr = add(abs(sub(abs(jointPos('counter-axle')), mul(STEP, COUNT))), mul(STEP, LATE));
const IN_STEP: Expr = lt(ERR, 0.15);

/** Shallow V-shaped gravity pawl (30° flanks) on a vertical guide, resting on the tips of the two upper spokes. */
const PAWL_W = 0.17; // half-width
const PAWL_S = Math.tan(Math.PI / 6);
const TIP = R + SPOKE; // spoke tip radius
const PAWL_Y = DIAL.y + TIP * Math.sin(STEP) - TIP * Math.cos(STEP) * PAWL_S + 0.002;
const DETENT: ObjectSpec = {
  id: 'detent', label: 'Detent pawl (weighted, on a vertical guide)', body: 'dynamic', material: 'pawl', mass: 0.42,
  shapes: [{ type: 'polygon', vertices: [{ x: 0, y: 0 }, { x: PAWL_W, y: PAWL_W * PAWL_S }, { x: -PAWL_W, y: PAWL_W * PAWL_S }] }], pose: { x: DIAL.x, y: PAWL_Y, angle: 0 },
};
const GUIDE = { id: 'detent-guide', kind: 'prismatic' as const, a: 'ground', b: 'detent', anchorA: { x: DIAL.x, y: PAWL_Y }, anchorB: { x: 0, y: 0 }, axis: { x: 0, y: 1 }, limits: [-0.01, 0.2] as [number, number] };
const AXLE = (coulomb: number) => ({
  id: 'counter-axle', kind: 'revolute' as const, a: 'ground', b: 'dial', anchorA: { ...DIAL }, anchorB: { x: 0, y: 0 }, load: { coulomb, viscous: 0.3 },
});

/**
 * Mechanical tally counter. Tokens roll down a short chute one by one and drop
 * into a pit. Beside their path stands the counter: a six-spoke star wheel on a
 * free axle with a gravity pawl resting on its two upper spokes, so it only
 * rests at whole 60° steps. The wheel sits in a hood and shroud with a single
 * side window, level with the chute lip: a token dropped from above rolls off
 * the hood, one flung low hits the shroud. No motors: the machine must carry
 * every token across into the window, where it falls into the upper-left
 * pocket and its weight carries the wheel round one step before it drops out.
 */
export const counter: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-counter',
  title: 'Token Counter',
  summary: 'Every token that rolls past must index a six-spoke counter wheel by exactly one 60° step — powered only by the tokens.',
  description:
    'Eight 1 kg tokens drop from a hopper one every 1.5 s, roll down a short gentle chute and fall into the collection pit. To the ' +
    'right stands the counter: a six-spoke star wheel on a free axle, with a V-shaped pawl on a vertical guide resting on its two ' +
    'upper spokes, so the wheel only settles at whole 60° steps. The wheel is boxed in by a hood and a shroud; the only way in is a ' +
    'side window on the left (between 1.37 and 1.73 m up), level with the chute lip. A token that comes through the window falls into ' +
    'the pocket between two spokes, rides the wheel round one step against the shroud and drops out into the pit. Tokens dropped on ' +
    'the hood roll off it, and tokens that miss the window fall past. Build a passive mechanism (no motors) from the pivot below the ' +
    'chute lip that carries every token across the 0.7 m gap into the window. At every step the reading |rotation| is compared ' +
    'with 60° × tokens in the pit; every token held up beyond its due time adds one step of error, so blocking the flow does not ' +
    'help. Scoring: RMS reading error over the run (main), the fraction of time the reading is within 0.15 rad, and the final error. ' +
    'Solved when the final reading is exact (±0.15 rad, all eight counted) and the reading was right at least 60 % of the time. ' +
    'Losing a token or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['counting', 'ratchet', 'indexing', 'passive', 'detent'],
  difficulty: 2,
  ...AUTHOR,
  visual: {
    description: 'Golden tokens drop from a hopper down a short wooden chute into a pit; a brass six-spoke counter wheel with a steel pawl sits in a wooden hood with a side window.',
    camera: { center: { x: 0.5, y: 1.2 }, width: 4.5 },
    accent: '#d4a017',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: MAT.ground, wood: MAT.wood,
    token: { friction: 0.6, restitution: 0.1, density: 2000, color: '#d4a017' },
    brass: { friction: 0.4, restitution: 0.05, density: 8500, color: '#b5a642' },
    pawl: { friction: 0.1, restitution: 0, density: 7800, color: '#6b7a8f' },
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
    // Hood and shroud around the counter: tokens falling from above roll off the hood to the right, tokens flung low
    // hit the shroud; the only way in is the side window on the left, between the sill (y 1.02 m) and the lip (1.38 m).
    { id: 'hood', label: 'Counter hood', shape: { type: 'box', width: HOOD.right - HOOD.left, height: 0.06 }, pose: { x: (HOOD.left + HOOD.right) / 2, y: HOOD.y, angle: -0.1 }, material: 'wood' },
    { id: 'shroud', label: 'Counter shroud', shape: { type: 'box', width: 0.04, height: HOOD.sill - 0.15 }, pose: { x: HOOD.left + 0.065, y: (HOOD.sill + 0.15) / 2, angle: 0 }, material: 'wood' },
    { id: 'hood-lip', shape: { type: 'box', width: 0.04, height: 0.16 }, pose: { x: HOOD.left, y: HOOD.lip + 0.08, angle: 0 }, material: 'wood' },
  ],
  objects: [
    ...balls,
    { id: 'dial', label: 'Counter wheel (6 teeth)', body: 'dynamic', material: 'brass', mass: 2, shapes: wheelShapes, pose: { ...DIAL, angle: 0 }, tags: ['dial'] },
    DETENT,
  ],
  joints: [
    AXLE(0.3),
    GUIDE,
  ],
  regions: [
    { id: 'pit', label: 'Collection pit', role: 'target', shape: { type: 'box', width: 2.7, height: 1.1 }, pose: { x: 0.95, y: 0.55, angle: 0 } },
  ],
  mounts: [
    { id: 'chute-lip', label: 'Pivot below the chute lip', on: 'ground', position: { x: 0.12, y: 1.55 }, capacity: 2 },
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
    { id: 'correct', label: 'Fraction of time reading right', goal: 'maximize', weight: 1, expr: fractionWhere(IN_STEP), normalize: { worst: 0.15, best: 0.8 } },
    { id: 'final', label: 'Final reading error', unit: 'rad', goal: 'minimize', weight: 1, expr: ERR, normalize: { worst: 8.4, best: 0 } },
  ],
  success: and(eq(COUNT, N), lt(ERR, 0.15), ge(fractionWhere(IN_STEP), 0.6)),
  penalties: [],
  disqualify: [
    { id: 'token-lost', label: 'A token left the cell', when: tagAny('token', outside('$item', -3.5, -1, 7.5, 6.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.5, -1, 7.5, 6.5) },
  ],
  difficultyLevels: [
    { id: 'stiff-dial', label: 'Stiff dial (1.2 N·m friction)', patch: { joints: [
      AXLE(1.2),
      GUIDE,
    ] } },
  ],
  reference: {
    baselineFitness: 0.002,
    targetFitness: 0.85,
    notes:
      'Redesigned (v3): v1 (hexagon dial with pins) had no hand-built solution (GA best 0.317). v2 (open star wheel) was trivial: with a light pawl any token knocked against the wheel counted one step, and random machines succeeded in generation 0. Now the wheel is raised to chute-lip height inside a hood and shroud with one side window, the pawl is heavier (0.42 kg), and the only mount is the chute-lip pivot: tokens must be carried nearly level across a 0.7 m gap into the window. Hand-built reference (reference.test.ts): one beam welded to the chute-lip pivot, from (0.12, 1.55) to (0.7, 1.5): 8 counted, exact final reading, all five variations. GA 20x32 seeds 1/2/3: gen 0 0.61/0.00/0.45 (no success), gen 20 0.96/0.69/0.98.',
  },
};
