import {
  abs, always, and, box, define, gt, iff, lt, m, machineOutside, mats, maxOver, meanOver, or, pose, posX, posY, std, sub, time, timeWhere, v,
} from '../transmission/kit';

const nx = posX('object:nacelle');
const ny = posY('object:nacelle');
const up = gt(ny, 2.4);
/** Horizontal sway of the nacelle; a fallen nacelle counts as maximal sway. */
const sway = iff(gt(ny, 2.3), std(nx), 0.4);
const peakDrift = iff(gt(ny, 2.3), maxOver(abs(sub(nx, 0))), 2);

/** Release, wind changes and side blows, scaled by `k`. */
const gusts = (k: number) => [
  { at: 0.2, type: 'releaseObject' as const, object: 'nacelle' },
  { at: 2, type: 'setWind' as const, wind: v(8 * k, 0) },
  { at: 3, type: 'force' as const, target: 'nacelle', force: v(120 * k, 0), duration: 0.4 },
  { at: 5, type: 'setWind' as const, wind: v(-10 * k, 0) },
  { at: 6.5, type: 'force' as const, target: 'nacelle', force: v(-150 * k, 0), duration: 0.4 },
  { at: 8, type: 'setWind' as const, wind: v(12 * k, 0) },
  { at: 9.5, type: 'force' as const, target: 'nacelle', force: v(180 * k, 0), duration: 0.4 },
  { at: 11, type: 'setWind' as const, wind: v(0, 0) },
];

/**
 * Resist lateral forces: a tall mast carries a 10 kg nacelle at 2.6 m while
 * wind gusts and direct side pushes hit it. Scored on keeping it up, sway and
 * mass. The nacelle has a weld mount, but a cradle that traps it works too.
 */
export const civilWindTower = define({
  id: 'civil-wind-tower',
  title: 'Wind-Braced Mast',
  summary: 'Hold a 10 kg nacelle 2.6 m up through wind gusts and side blows with minimal sway.',
  description:
    'Four anchors sit on the ground. A 10 kg nacelle is released at 2.75 m just after the start. Your passive mast ' +
    '(no motors) must catch it — or weld onto its mounting plate — and keep it up while the wind blows at 8–12 m/s from ' +
    'alternating sides and three sharp side pushes (120–180 N) hit the nacelle. Scored on the time the nacelle ' +
    'stays above 2.4 m, its mean height, its horizontal sway (standard deviation of x; a fallen nacelle counts as 0.4 m), ' +
    'and the mast mass (peak drift is reported as a metric). Solved when the nacelle never drops below 2.4 m after t = 1 s, sways less than 2 cm ' +
    '(std) and the mast weighs at most 25 kg.',
  category: 'civil',
  tags: ['tower', 'wind', 'bracing', 'lateral-load'],
  difficulty: 3,
  visual: { description: 'A windswept hilltop with four anchor plates and a nacelle pod hanging above them; streaks show gusts.', camera: { center: v(0, 1.6), width: 6 }, accent: '#5ab8d8' },
  world: { bounds: { min: v(-6, -1), max: v(6, 6) }, gravity: v(0, -9.81), airDrag: 0.05 },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(12, 0.5), pose: pose(0, -0.25), material: 'ground' }],
  objects: [{ id: 'nacelle', label: 'Nacelle (10 kg)', body: 'static', material: 'steel', mass: 10, shapes: [box(0.45, 0.3)], pose: pose(0, 2.75), tags: ['load'] }],
  joints: [],
  regions: [],
  mounts: [
    { id: 'anchor-1', label: 'Anchor 1', on: 'ground', position: v(-0.8, 0.06), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'anchor-2', label: 'Anchor 2', on: 'ground', position: v(-0.3, 0.06), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'anchor-3', label: 'Anchor 3', on: 'ground', position: v(0.3, 0.06), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'anchor-4', label: 'Anchor 4', on: 'ground', position: v(0.8, 0.06), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'nacelle-plate', label: 'Nacelle mounting plate', on: 'nacelle', position: v(0, -0.15), allowedJoints: ['weld', 'revolute'], capacity: 2 },
  ],
  build: {
    spawn: pose(0, 1.3), envelope: { min: v(-1.1, 0.03), max: v(1.1, 2.63) },
    allowedParts: ['beam', 'plate', 'polygon'], allowedJoints: ['revolute', 'weld', 'distance', 'spring'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 14, maxJoints: 22, maxMass: 60, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 4, maxMaterialArea: 2 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 1 },
  events: gusts(1),
  variations: {
    count: 4,
    params: [
      { path: 'objects[nacelle].mass', distribution: { type: 'uniform', min: 8, max: 14 } },
      { path: 'events[2].force.x', distribution: { type: 'uniform', min: 90, max: 160 } },
      { path: 'events[6].force.x', distribution: { type: 'uniform', min: 140, max: 220 } },
    ],
  },
  metrics: {
    upFraction: { label: 'Time nacelle above 2.4 m', unit: 's', expr: timeWhere(up) },
    sway: { label: 'Nacelle sway (std x)', unit: 'm', expr: sway },
    drift: { label: 'Peak drift', unit: 'm', expr: peakDrift },
    mass: { label: 'Mast mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'height', label: 'Mean nacelle height', unit: 'm', goal: 'maximize', weight: 1.5, expr: meanOver(ny), normalize: { worst: 0.2, best: 2.6 } },
    { id: 'up', label: 'Time nacelle held up', unit: 's', goal: 'maximize', weight: 3, expr: timeWhere(up), normalize: { worst: 0, best: 11.5 } },
    { id: 'sway', label: 'Nacelle sway (std x)', unit: 'm', goal: 'minimize', weight: 1.5, expr: sway, normalize: { worst: 0.3, best: 0.005 } },
    { id: 'mass', label: 'Mast mass', unit: 'kg', goal: 'minimize', weight: 0.5, expr: iff(gt(timeWhere(up), 8), m('mass'), 60), normalize: { worst: 60, best: 6 } },
  ],
  success: and(always(or(lt(time(), 1), up)), lt(sway, 0.02), lt(m('mass'), 25)),
  penalties: [],
  disqualify: [{ id: 'out-of-bounds', label: 'Structure left the site', when: machineOutside(-5.5, -0.5, 5.5, 5.5) }],
  difficultyLevels: [
    { id: 'storm', label: 'Storm (wind and blows × 1.5)', patch: { events: gusts(1.5) } },
  ],
  reference: {
    baselineFitness: 0.034,
    targetFitness: 0.065,
    notes:
      'challenge-lab 10x24: 0.034 -> 0.065 (mean height and time-up rising). The nacelle must be carried 2.4 m up through gusts; slow but positive gradient, no success.',
  },
});
