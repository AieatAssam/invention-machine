import {
  abs, and, box, broken, define, iff, lt, m, machineOutside, mats, maxOver, min, not, num, pose, posX, sub, v, or, gt,
} from '../transmission/kit';

const VASE_X = 1.9;
const vaseIntact = not(broken('object:vase'));
const intrusion = maxOver(posX('object:boulder'));
const vaseShift = abs(sub(posX('object:vase'), VASE_X));

/**
 * Absorb an impact: a 40 kg boulder rolls down a ramp at ~5 m/s toward a
 * fragile glass vase. A passive barrier (springs allowed as shock absorbers)
 * must stop it without passing the shock on to the vase.
 */
export const civilImpactBarrier = define({
  id: 'civil-impact-barrier',
  title: 'Crash Barrier',
  summary: 'Stop a rolling 80 kg boulder before it reaches a fragile vase — and do not shake the vase yourself.',
  description:
    'An 80 kg boulder is nudged off the top of a curved ramp and arrives at about 4.5 m/s (≈ 800 J). A fragile glass ' +
    'vase stands 1.9 m past the foot of the ramp; it breaks above 60 m/s² or a 12 N·s impulse. Build a passive barrier between them on ' +
    'the three ground anchors (no motors; springs and dampers allowed as shock absorbers). Scored on the vase ' +
    'surviving (most important), on how far the boulder intrudes (its furthest x), on the vase not being pushed, and ' +
    'on barrier mass (at most 30 kg). A barrier that is shoved into the vase breaks it just like the boulder would. ' +
    'Solved when the vase survives unmoved (< 3 cm), the boulder never gets past x = 1.4 m and the barrier weighs ' +
    'at most 15 kg.',
  category: 'civil',
  tags: ['impact', 'energy-absorption', 'fragile', 'barrier'],
  difficulty: 2,
  visual: { description: 'A boulder at the top of a steep ramp; a delicate glass vase on the flat ground beyond.', camera: { center: v(0, 1), width: 9 }, accent: '#d8c05a' },
  world: { bounds: { min: v(-7, -1), max: v(6, 6) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'concrete', 'glass', 'steel'),
  terrain: [
    { id: 'floor', shape: box(13, 0.5), pose: pose(-0.5, -0.25), material: 'ground' },
    { id: 'ramp', shape: { type: 'heightfield', heights: Array.from({ length: 23 }, (_, i) => +(1.8 * (1 - Math.max(0, i - 2) / 20) ** 2).toFixed(4)), spacing: 0.25 }, pose: pose(-6.5, 0), material: 'concrete' },
    { id: 'end-wall', shape: box(0.4, 1.5), pose: pose(4.6, 0.75), material: 'concrete' },
  ],
  objects: [
    { id: 'boulder', label: 'Boulder (80 kg)', body: 'dynamic', material: 'concrete', mass: 80, shapes: [{ type: 'circle', radius: 0.25 }], pose: pose(-6.25, 2.05) },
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
  events: [{ at: 0.2, type: 'impulse', target: 'boulder', impulse: v(90, 0) }],
  variations: {
    count: 4,
    params: [
      { path: 'objects[boulder].mass', distribution: { type: 'uniform', min: 65, max: 100 } },
      { path: 'events[0].impulse.x', distribution: { type: 'uniform', min: 60, max: 130 } },
    ],
  },
  metrics: {
    intact: { label: 'Vase intact', expr: num(vaseIntact) },
    intrusion: { label: 'Boulder furthest x', unit: 'm', expr: intrusion },
    vaseShift: { label: 'Vase displacement', unit: 'm', expr: vaseShift },
    mass: { label: 'Barrier mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'intact', label: 'Vase survives', goal: 'maximize', weight: 4, expr: num(vaseIntact), normalize: { worst: 0, best: 1 } },
    { id: 'intrusion', label: 'Boulder intrusion (furthest x)', unit: 'm', goal: 'minimize', weight: 1.5, expr: min(intrusion, 2.5), normalize: { worst: 1.8, best: -0.5 } },
    { id: 'shift', label: 'Vase displacement', unit: 'm', goal: 'minimize', weight: 1, expr: min(vaseShift, 1), normalize: { worst: 0.5, best: 0 } },
    { id: 'mass', label: 'Barrier mass', unit: 'kg', goal: 'minimize', weight: 0.5, expr: iff(vaseIntact, m('mass'), 30), normalize: { worst: 30, best: 4 } },
  ],
  success: and(vaseIntact, lt(vaseShift, 0.03), lt(intrusion, 1.4), lt(m('mass'), 15)),
  penalties: [],
  disqualify: [
    { id: 'out-of-bounds', label: 'Barrier left the site', when: machineOutside(-6.5, -0.5, 5.5, 5.5) },
    { id: 'boulder-lost', label: 'Boulder thrown out', when: or(gt(abs(posX('object:boulder')), 6.5)) },
  ],
  difficultyLevels: [
    { id: 'eggshell', label: 'Eggshell vase (30 m/s², 6 N·s)', patch: { objects: [
      { id: 'boulder', label: 'Boulder (80 kg)', body: 'dynamic', material: 'concrete', mass: 80, shapes: [{ type: 'circle', radius: 0.25 }], pose: pose(-6.25, 2.05) },
      { id: 'vase', label: 'Glass vase (very fragile)', body: 'dynamic', material: 'glass', mass: 3, shapes: [box(0.2, 0.45)], pose: pose(VASE_X, 0.225), fragile: { maxAcceleration: 30, maxImpulse: 6 } },
    ] } },
    { id: 'featherweight', label: 'Featherweight barrier (≤ 10 kg)', patch: { build: { limits: { maxMass: 10 } } } },
  ],
  reference: { notes: '' },
});
