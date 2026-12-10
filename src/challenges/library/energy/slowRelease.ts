import {
  and, between, box, define, gt, initial, jp, longestStreak, m, machineOutside, mats, min, pose, v, velX, pathLength, or, lt,
} from '../transmission/kit';

const vx = velX('object:carriage');
const slowAndSteady = between(vx, 0.03, 0.25);
const PRELOAD_CAP = 40;

/**
 * Release stored energy gradually. No motors: the only energy is what the
 * invention brings with it (pre-loaded springs, capped at 40 J, or weights
 * raised in the build). A braked carriage must creep along its rail between
 * 3 and 25 cm/s for as long as possible — a dash or a stop breaks the streak.
 */
export const energySlowRelease = define({
  id: 'energy-slow-release',
  title: 'Slow Release',
  summary: 'Drive a carriage slowly and steadily for as long as possible using only energy stored in the build.',
  description:
    'A 5 kg carriage sits at the left end of a 2.4 m rail with a viscous brake. No motors are allowed: energy can only ' +
    'come from pre-loaded springs (at most 40 J of preload — more disqualifies) or from weights raised in the build ' +
    'and allowed to descend. Make the carriage creep to the right at 3–25 cm/s for as long as possible: a constant ' +
    'force through a soft, long spring, a weight on a damper, a slow-falling lever… Scored on the longest continuous ' +
    'stretch of time the carriage moves within that speed band, and on the distance covered. Solved with a streak of ' +
    'at least 12 s.',
  category: 'energy',
  tags: ['energy-release', 'spring', 'damper', 'constant-force'],
  difficulty: 4,
  visual: { description: 'A long steel rail with a small carriage at its left end; anchor eyes at both ends of the rail.', camera: { center: v(1.2, 0.8), width: 5.5 }, accent: '#5a8ad8' },
  world: { bounds: { min: v(-3, -1), max: v(5, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(8, 0.5), pose: pose(1, -0.25), material: 'ground' }],
  objects: [{ id: 'carriage', label: 'Carriage (5 kg)', body: 'dynamic', material: 'steel', mass: 5, shapes: [box(0.3, 0.16)], pose: pose(0, 0.5) }],
  joints: [{ id: 'rail', kind: 'prismatic', a: 'ground', b: 'carriage', anchorA: v(0, 0.5), anchorB: v(0, 0), axis: v(1, 0), limits: [0, 2.4], load: { viscous: 120, coulomb: 3 } }],
  regions: [],
  mounts: [
    { id: 'carriage-hook', label: 'Carriage hook', on: 'carriage', position: v(0.15, 0), allowedJoints: ['revolute', 'spring', 'distance', 'weld'], capacity: 2 },
    { id: 'rail-end', label: 'Far rail anchor', on: 'ground', position: v(2.6, 0.5), allowedJoints: ['revolute', 'spring', 'distance', 'weld'], capacity: 2 },
    { id: 'tower', label: 'Tower anchor (high)', on: 'ground', position: v(2.6, 1.8), allowedJoints: ['revolute', 'spring', 'distance', 'weld'], capacity: 2 },
    { id: 'rail-start', label: 'Near rail anchor', on: 'ground', position: v(-0.4, 0.5), allowedJoints: ['revolute', 'spring', 'distance', 'weld'], capacity: 2 },
  ],
  build: {
    spawn: pose(1.2, 1), envelope: { min: v(-0.8, 0.02), max: v(2.8, 2.0) },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'], allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 8, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 4, maxSpringStiffness: 2000, allowPreload: true, energyBudget: PRELOAD_CAP },
  },
  simulation: { duration: 20, timestep: 1 / 120, settleTime: 0.2 },
  variations: {
    count: 3,
    params: [{ path: 'joints[rail].load.viscous', distribution: { type: 'uniform', min: 90, max: 160 } }],
  },
  metrics: {
    streak: { label: 'Longest slow-and-steady streak', unit: 's', expr: longestStreak(slowAndSteady) },
    distance: { label: 'Carriage travel', unit: 'm', expr: jp('rail') },
    path: { label: 'Carriage path length', unit: 'm', expr: pathLength('object:carriage') },
    preload: { label: 'Spring energy at start', unit: 'J', expr: initial(m('elasticEnergy')) },
  },
  objectives: [
    { id: 'streak', label: 'Longest streak at 3–25 cm/s', unit: 's', goal: 'maximize', weight: 3, expr: longestStreak(slowAndSteady), normalize: { worst: 0, best: 17 } },
    { id: 'distance', label: 'Distance covered', unit: 'm', goal: 'maximize', weight: 1, expr: min(jp('rail'), 2.4), normalize: { worst: 0, best: 2.2 } },
  ],
  success: and(gt(longestStreak(slowAndSteady), 12)),
  penalties: [],
  disqualify: [
    { id: 'over-preload', label: `Pre-load above ${PRELOAD_CAP} J`, when: gt(initial(m('elasticEnergy')), PRELOAD_CAP) },
    { id: 'out-of-bounds', label: 'Machine left the site', when: or(machineOutside(-2.8, -0.5, 4.8, 3.8), lt(m('minY'), -0.5)) },
  ],
  reference: {
    baselineFitness: 0.0,
    targetFitness: 0.319,
    notes:
      'challenge-lab 30 gens x 40: 0.000 -> 0.319 (escapement streak 6.4 s, carriage distance 0.32 m); 10x24: 0 -> 0.134. Preload above 40 J disqualifies. No success.',
  },
});
