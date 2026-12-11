import {
  abs, and, box, broken, contactForce, define, delta, iff, lt, m, machineOutside, mats, maxOver, min, not, num, pose, posX, sub, v, or, gt,
} from '../transmission/kit';

const VASE_X = 1.9;
const BOULDER = {
  id: 'boulder', label: 'Instrumented boulder (80 kg, 7 g limit)', body: 'dynamic' as const, material: 'concrete', mass: 80,
  shapes: [{ type: 'circle' as const, radius: 0.25 }], pose: pose(-6, 0.25), fragile: { maxAcceleration: 70, maxImpulse: 160 },
};
const vaseIntact = not(broken('object:vase'));
/** The boulder carries an instrument pack: a rigid stop (deceleration spike) breaks it too. */
const boulderIntact = not(broken('object:boulder'));
const bothIntact = and(vaseIntact, boulderIntact);
/** A barrier that is just a loose heavy block gets shoved along: require it to stay put. */
const barrierShift = abs(delta(m('comX')));
const anchored = lt(barrierShift, 0.35);
const intrusion = maxOver(posX('object:boulder'));
const vaseShift = abs(sub(posX('object:vase'), VASE_X));

/**
 * Crash cushion: an 80 kg instrumented boulder rolls at ~4.7 m/s toward a
 * fragile glass vase. A passive, anchored barrier must bring it to rest over
 * a stroke (spring/damper slides) — a rigid stop breaks the boulder's
 * instruments, a loose block gets shoved into the vase.
 */
export const civilImpactBarrier = define({
  id: 'civil-impact-barrier',
  title: 'Crash Cushion',
  summary: 'Bring a rolling 80 kg instrumented boulder gently to rest before a fragile vase — a rigid wall breaks its instruments.',
  description:
    'An 80 kg boulder carrying an instrument pack is shoved along a 6 m approach (700 N for 0.8 s) and arrives rolling at about 4.5 m/s ' +
    '(≈ 1.2 kJ including its spin). The instruments break above 70 m/s² (≈ 7 g, averaged over 3 steps) or a 160 N·s single-step contact ' +
    'impulse, so a rigid stop or a heavy loose block will not do: the energy must be absorbed over ~0.2–0.4 m. A fragile glass ' +
    'vase stands at x = 1.9 m, beyond the three anchors; it breaks above 60 m/s² or a 12 N·s impulse. Build a passive barrier between them on ' +
    'the three ground anchors (no motors; springs and dampers allowed as shock absorbers). Scored on the vase ' +
    'and the instruments surviving with the barrier staying anchored (< 0.35 m net shift; most important), on how far the boulder intrudes (its furthest x), on the peak impact force on the boulder (a soft stroke ' +
    'beats a rigid stop; counted only if it stops short of the vase), and ' +
    'on barrier mass (at most 30 kg). A barrier that is shoved into the vase breaks it just like the boulder would. ' +
    'Solved when both survive, the barrier stays put, the vase is unmoved (< 3 cm), the boulder never gets past x = 1.4 m and the barrier weighs ' +
    'at most 15 kg.',
  category: 'civil',
  tags: ['impact', 'energy-absorption', 'fragile', 'barrier', 'crash-cushion'],
  difficulty: 3,
  visual: { description: 'A boulder on a long flat approach road; a delicate glass vase on the ground beyond three anchor plates.', camera: { center: v(0, 1), width: 9 }, accent: '#d8c05a' },
  world: { bounds: { min: v(-7, -1), max: v(6, 6) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'concrete', 'glass', 'steel'),
  terrain: [
    { id: 'floor', shape: box(13, 0.5), pose: pose(-0.5, -0.25), material: 'ground' },
    { id: 'end-wall', shape: box(0.4, 1.5), pose: pose(4.6, 0.75), material: 'concrete' },
  ],
  objects: [
    BOULDER,
    { id: 'vase', label: 'Glass vase (fragile)', body: 'dynamic', material: 'glass', mass: 3, shapes: [box(0.2, 0.45)], pose: pose(VASE_X, 0.225), fragile: { maxAcceleration: 60, maxImpulse: 12 } },
  ],
  joints: [],
  regions: [{ id: 'protected', label: 'Protected zone', role: 'forbidden', shape: { type: 'box', width: 0.8, height: 1 }, pose: pose(VASE_X, 0.5) }],
  mounts: [
    { id: 'anchor-a', label: 'Anchor A', on: 'ground', position: v(-0.2, 0.12), allowedJoints: ['revolute', 'weld', 'spring'], capacity: 2 },
    { id: 'anchor-b', label: 'Anchor B', on: 'ground', position: v(0.5, 0.12), allowedJoints: ['revolute', 'weld', 'spring'], capacity: 2 },
    { id: 'anchor-c', label: 'Anchor C', on: 'ground', position: v(1.2, 0.12), allowedJoints: ['revolute', 'weld', 'spring'], capacity: 2 },
  ],
  build: {
    spawn: pose(0.5, 0.7), envelope: { min: v(-0.6, 0.06), max: v(1.5, 1.5) },
    allowedParts: ['beam', 'plate', 'polygon', 'weight', 'wheel'], allowedJoints: ['revolute', 'weld', 'distance', 'spring', 'prismatic'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 12, maxJoints: 18, maxMass: 30, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 6, maxSpringStiffness: 8000 },
  },
  simulation: { duration: 8, timestep: 1 / 120, settleTime: 1 },
  events: [{ at: 0.2, type: 'force', target: 'boulder', force: v(700, 0), duration: 0.8 }],
  variations: {
    count: 4,
    params: [
      { path: 'objects[boulder].mass', distribution: { type: 'uniform', min: 65, max: 100 } },
      { path: 'events[0].force.x', distribution: { type: 'uniform', min: 550, max: 850 } },
    ],
  },
  metrics: {
    intact: { label: 'Vase intact', expr: num(vaseIntact) },
    boulderOk: { label: 'Boulder instruments intact', expr: num(boulderIntact) },
    barrierShift: { label: 'Barrier displacement', unit: 'm', expr: barrierShift },
    intrusion: { label: 'Boulder furthest x', unit: 'm', expr: intrusion },
    vaseShift: { label: 'Vase displacement', unit: 'm', expr: vaseShift },
    mass: { label: 'Barrier mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'intact', label: 'Vase and boulder instruments survive, barrier anchored', goal: 'maximize', weight: 4, expr: num(and(bothIntact, anchored)), normalize: { worst: 0, best: 1 } },
    { id: 'intrusion', label: 'Boulder intrusion (furthest x)', unit: 'm', goal: 'minimize', weight: 1.5, expr: min(intrusion, 2.5), normalize: { worst: 1.8, best: -0.5 } },
    // Shaping towards a cushion (replaces a vase-displacement term that the success test still checks): the peak
    // boulder-barrier contact force, counted only if the boulder is stopped short of x = 1.4 m. "Survives / breaks" alone
    // is all-or-nothing, so every rigid stop scored the same (GA 20 x 32: flat at 0.357); a softer stroke now scores more.
    { id: 'cushion', label: 'Peak impact force on the boulder', unit: 'N', goal: 'minimize', weight: 1, expr: iff(lt(intrusion, 1.4), maxOver(contactForce('object:boulder', 'machine')), 40000), normalize: { worst: 40000, best: 3000 } },
    { id: 'mass', label: 'Barrier mass', unit: 'kg', goal: 'minimize', weight: 0.5, expr: iff(and(bothIntact, anchored), m('mass'), 30), normalize: { worst: 30, best: 4 } },
  ],
  success: and(bothIntact, anchored, lt(vaseShift, 0.03), lt(intrusion, 1.4), lt(m('mass'), 15)),
  penalties: [],
  disqualify: [
    { id: 'out-of-bounds', label: 'Barrier left the site', when: machineOutside(-6.5, -0.5, 5.5, 5.5) },
    { id: 'boulder-lost', label: 'Boulder thrown out', when: or(gt(abs(posX('object:boulder')), 6.5)) },
  ],
  difficultyLevels: [
    { id: 'eggshell', label: 'Eggshell vase (30 m/s², 6 N·s)', patch: { objects: [
      BOULDER,
      { id: 'vase', label: 'Glass vase (very fragile)', body: 'dynamic', material: 'glass', mass: 3, shapes: [box(0.2, 0.45)], pose: pose(VASE_X, 0.225), fragile: { maxAcceleration: 30, maxImpulse: 6 } },
    ] } },
    { id: 'featherweight', label: 'Featherweight barrier (≤ 10 kg)', patch: { build: { limits: { maxMass: 10 } } } },
  ],
  reference: {
    baselineFitness: 0.281,
    targetFitness: 0.87,
    notes:
      'challenge-lab 20 gens x 32 (seed 1, 2026-12-10), with the peak-impact-force term: 0.281 -> 0.786 (vase and instruments survive, barrier anchored, boulder stopped at x = 0.95 m; 24.7 kg, so the 15 kg success limit is not met). Hand-built reference (references.test.ts): a 1.0 m post and 1.2 m rail welded together on anchor C, with a 0.7 x 0.3 m ram (0.4 x 0.4 m until the 2026-12-11 contact tightening, when the boulder began striking the rail end; face friction 0.05) sliding on a prismatic joint (k = 200 N/m, c = 900 N s/m, 0.9 m stroke). The boulder stops at about x = -0.3 m on all 5 variations (fitness >= 0.96, shift 0.08 m). The rail starts behind the ram face: a rail reaching the boulder side is a rigid stop that breaks the instruments.'
  },
});
