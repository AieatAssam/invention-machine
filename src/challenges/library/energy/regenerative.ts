import {
  add, and, box, clamp, define, delta, div, gt, iff, jp, lt, m, machineOutside, massOf, mats, max, maxOver, min, mul, neg, num, pose, speed, sub, touching, v,
} from '../transmission/kit';

const DROP = 60;
const RISE = 20;
/** Dropper and riser columns, the dropper's travel, and the fulcrum height (world metres). */
const XD = 0, XR = 2.1, FALL = 0.5, YF = 1.0;
const descent = neg(jp('drop'));
const released = mul(massOf('object:dropper'), 9.81, max(descent, 0));
const gained = mul(massOf('object:riser'), 9.81, max(jp('rise'), 0));
/** Fraction of the dropper's released potential energy that ends up stored in the raised riser (machine PE loss added to the input). */
const recovered = iff(lt(descent, 0.25), 0, div(gained, add(released, max(0, neg(delta(m('potentialEnergy')))))));

/**
 * Shaping for machines that do not yet lift anything: half for how far right the machine ever reaches (x 0.9 → 2.1 m,
 * the riser column), a quarter each for ever touching the dropper and the riser.
 */
const reach = add(
  mul(0.5, clamp(div(sub(maxOver(m('maxX')), 0.9), XR - 0.9), 0, 1)),
  mul(0.25, maxOver(num(touching('object:dropper', 'machine')))),
  mul(0.25, maxOver(num(touching('object:riser', 'machine')))),
);

/**
 * A block on a stem with a round roller foot (radius 0.05 m, frictionless) 0.3 m below its centre: the foot is where a
 * lever pushes or is pushed, and the stem keeps the block itself clear of a tilted lever.
 */
const footed = (w: number) => [
  box(w, 0.3),
  { type: 'box' as const, width: 0.05, height: 0.2, offset: { x: 0, y: -0.2, angle: 0 } },
  { type: 'circle' as const, radius: 0.05, offset: v(0, -0.3) },
];

/**
 * Recover energy from a descending load. A 60 kg weight on a vertical guide is released and sinks 0.5 m onto its
 * end stop; a 20 kg riser on a second guide 2.1 m away should be lifted by it. Both stand on frictionless roller feet,
 * so a see-saw lever pinned on one of four fulcrum brackets (x = 0.45, 0.6, 0.75, 0.9 m, all 1 m up) can be pushed down
 * by the dropper's foot and push the riser's foot up; rods or ropes may also hook into an eye on each foot. For vertical
 * loads on a lever the riser rises (2.1 − x) / x times the drop, so the ideal recovered fraction is that ratio × 20/60,
 * but the dropper only moves while the ratio is below its 3:1 mass ratio: fulcrum B (2.5:1) recovers 0.79–0.85 in the
 * reference; fulcrum A (3.7:1) stalls; on C and D (2.0:1, 1.3:1) a lever under the feet tops out near 67 % and 44 %
 * (rods on the foot eyes change the effective ratio, so those are not hard caps). The riser is held up
 * passively: once the dropper rests on its end stop, its moment outweighs the riser's. The riser starts unsupported and
 * sinks 0.3 m onto a low stop unless something holds it, which (with the reach term) grades machines that do not yet lift.
 */
export const energyRegenerative = define({
  id: 'energy-regenerative',
  title: 'Regenerative Drop',
  summary: 'Let a 60 kg weight sink 0.5 m and use it to raise a 20 kg weight, recovering as much energy as possible.',
  description:
    'Two vertical guides stand 2.1 m apart, and each block stands on a frictionless roller foot. At t = 1 s the 60 kg ' +
    'weight on the left is released and sinks up to 0.5 m onto its end stop (≈ 294 J). The 20 kg riser on the right ' +
    'starts unsupported: unless something holds it, it sinks 0.3 m onto a low stop; it may rise up to 1.8 m. Build a ' +
    'passive mechanism (no motors). The classic answer is a see-saw lever pinned on one of the four fulcrum brackets ' +
    '(1 m up, at x = 0.45, 0.6, 0.75 and 0.9 m) and lying under the dropper foot on one side and the riser foot on the ' +
    'other; rods or ropes may also hook into the eye on either foot. Choose the ratio: the riser rises (its arm ÷ the ' +
    'dropper arm) times the drop, but at or above the 3:1 mass ratio nothing moves. Recovered fraction = riser potential ' +
    'energy gained ÷ (dropper potential energy released + any potential energy your machine loses), counted once the ' +
    'dropper has sunk 25 cm. Kinetic energy at the end does not count, so the riser must end up high and still (a dropper ' +
    'resting on its stop holds a lever down). Scored on recovered fraction, final riser height, riser stillness, and a ' +
    'shaping term for reaching toward the riser and touching both blocks. Solved with ≥ 70 % recovered and the riser at ' +
    'rest more than 1 m above its start; the block masses vary by about ±5 %.',
  category: 'energy',
  tags: ['regeneration', 'lever', 'energy-recovery', 'see-saw'],
  difficulty: 2,
  visual: { description: 'A big iron weight high in a left guide, a smaller one low in a right guide, four fulcrum brackets between them.', camera: { center: v(1.05, 1.1), width: 4.5 }, accent: '#5ad86a' },
  world: { bounds: { min: v(-3, -1), max: v(5, 5) }, gravity: v(0, -9.81) },
  materials: { ...mats('ground'), roller: { friction: 0, restitution: 0, density: 7800, color: '#8d99a6' } },
  terrain: [{ id: 'floor', shape: box(8, 0.5), pose: pose(1, -0.25), material: 'ground' }],
  objects: [
    { id: 'dropper', label: 'Dropper (60 kg)', body: 'static', material: 'roller', mass: DROP, shapes: footed(0.4), pose: pose(XD, 1.637), tags: ['load'] },
    { id: 'riser', label: 'Riser (20 kg)', body: 'dynamic', material: 'roller', mass: RISE, shapes: footed(0.3), pose: pose(XR, 0.762), tags: ['load'] },
  ],
  joints: [
    { id: 'drop', kind: 'prismatic', a: 'ground', b: 'dropper', anchorA: v(XD, 1.637), anchorB: v(0, 0), axis: v(0, 1), limits: [-FALL, 0] },
    { id: 'rise', kind: 'prismatic', a: 'ground', b: 'riser', anchorA: v(XR, 0.762), anchorB: v(0, 0), axis: v(0, 1), limits: [-0.3, 1.8] },
  ],
  regions: [],
  mounts: [
    { id: 'drop-eye', label: 'Dropper foot eye (rods / ropes only)', on: 'dropper', position: v(0, -0.3), allowedJoints: ['distance'], capacity: 1 },
    { id: 'rise-eye', label: 'Riser foot eye (rods / ropes only)', on: 'riser', position: v(0, -0.3), allowedJoints: ['distance'], capacity: 1 },
    { id: 'fulcrum-a', label: 'Fulcrum A (x 0.45)', on: 'ground', position: v(0.45, YF), allowedJoints: ['revolute'], capacity: 2 },
    { id: 'fulcrum-b', label: 'Fulcrum B (x 0.60)', on: 'ground', position: v(0.6, YF), allowedJoints: ['revolute'], capacity: 2 },
    { id: 'fulcrum-c', label: 'Fulcrum C (x 0.75)', on: 'ground', position: v(0.75, YF), allowedJoints: ['revolute'], capacity: 2 },
    { id: 'fulcrum-d', label: 'Fulcrum D (x 0.90)', on: 'ground', position: v(0.9, YF), allowedJoints: ['revolute'], capacity: 2 },
  ],
  build: {
    spawn: pose(0.6, YF), envelope: { min: v(-0.35, 0.02), max: v(2.45, 1.9) },
    allowedParts: ['beam', 'plate', 'polygon', 'wheel'], allowedJoints: ['revolute', 'weld', 'distance', 'spring'],
    allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 8, maxJoints: 12, maxMass: 15, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 2 },
  },
  simulation: { duration: 8, timestep: 1 / 120, settleTime: 0.5 },
  events: [{ at: 1, type: 'releaseObject', object: 'dropper' }],
  variations: {
    count: 3,
    params: [
      { path: 'objects[riser].mass', distribution: { type: 'uniform', min: 19, max: 21 } },
      { path: 'objects[dropper].mass', distribution: { type: 'uniform', min: 57, max: 63 } },
    ],
  },
  metrics: {
    released: { label: 'Dropper energy released', unit: 'J', expr: released },
    gained: { label: 'Riser energy gained', unit: 'J', expr: gained },
    recovered: { label: 'Recovered fraction', expr: recovered },
    riserPeak: { label: 'Riser peak height', unit: 'm', expr: maxOver(jp('rise')) },
  },
  objectives: [
    { id: 'recovered', label: 'Recovered energy fraction', goal: 'maximize', weight: 3, expr: min(recovered, 1), normalize: { worst: 0, best: 0.85 } },
    { id: 'height', label: 'Riser final height', unit: 'm', goal: 'maximize', weight: 1, expr: min(jp('rise'), 1.8), normalize: { worst: -0.3, best: 1.2 } },
    { id: 'reach', label: 'Lever reach (shaping)', goal: 'maximize', weight: 0.5, expr: reach, normalize: { worst: 0, best: 1 } },
    { id: 'still', label: 'Riser speed at the end', unit: 'm/s', goal: 'minimize', weight: 0.5, expr: iff(gt(jp('rise'), 0.2), speed('object:riser'), 2), normalize: { worst: 1, best: 0.02 } },
  ],
  success: and(gt(recovered, 0.7), gt(jp('rise'), 1.0), lt(speed('object:riser'), 0.1)),
  penalties: [],
  disqualify: [{ id: 'out-of-bounds', label: 'Machine left the site', when: machineOutside(-2.8, -0.5, 4.8, 4.8) }],
  reference: {
    baselineFitness: 0.086,
    targetFitness: 0.95,
    notes:
      'Redesigned 2026-12-10 (was: 1.2 m drop on a slide with pins only, unsolved). Reference (references.test.ts): a 2.4 m ' +
      'beam pinned on fulcrum B under both roller feet (2.5:1), with a 20 N·m·s/rad torsional damper on the pin so it ' +
      'settles (2026-12-11, after the contact tightening), recovers 0.83–0.84 with the riser held up on every variation, ' +
      'fitness ≥ 0.98. challenge-lab GA 20x32 seed 1: 0.086 -> 0.651 (rod linkage via the foot eyes, 51 % ' +
      'recovered), not solved.',
  },
});
