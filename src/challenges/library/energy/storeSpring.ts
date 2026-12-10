import {
  add, box, define, delta, div, gt, iff, jp, lt, m, machineOutside, mats, max, maxOver, min, mul, pose, v, valueAt, and,
} from '../transmission/kit';

const ballastPE = mul(20 * 9.81, jp('hoist'));
/** Energy held in the system: machine springs + ballast raised + machine parts raised (relative to the start). */
const stored = add(m('elasticEnergy'), ballastPE, delta(m('potentialEnergy')));
const POWER_OFF = 6;

/**
 * Store mechanical energy. Motors may run for the first 6 s on a 600 J budget,
 * then every motor is disabled. Whatever is still stored 6 s later (springs
 * kept wound, the 20 kg ballast held up by its guide's 230 N friction brake) is the
 * score — storing is easy, *keeping* it without power is the challenge.
 */
export const energyStoreSpring = define({
  id: 'energy-store-spring',
  title: 'Wind and Hold',
  summary: 'Use a 6 s powered phase to store energy in springs or a raised weight — and keep it stored after the power is cut.',
  description:
    'Motors (up to 2, 600 J budget) may run for the first 6 s; at t = 6 s every motor is disabled and goes limp. Store ' +
    'as much mechanical energy as you can: compress or stretch your own springs, and/or hoist the 20 kg ballast in its ' +
    'vertical guide (hook mount on top). At t = 12 s the stored energy is measured: machine spring energy + ballast ' +
    'potential energy + any rise of the machine\'s own centre of mass. The ballast guide has friction (a 230 N brake on its ' +
    'slide): when the motors go limp it holds a ballast that weighs 196 N, so lift the ballast and let the brake keep it up. ' +
    'The ballast has a lifting lug on its left side (0.24 m clear underneath) for a machine to push from below. Scored on the energy still stored at t = 12 s, on storage ' +
    'efficiency (stored ÷ energy used), and on the peak stored during the powered phase (a stepping stone). Solved ' +
    'with at least 150 J held at t = 12 s.',
  category: 'energy',
  tags: ['energy-storage', 'spring', 'friction', 'brake'],
  difficulty: 3,
  visual: { description: 'A workshop floor with a heavy ballast weight in a vertical guide and two anchor plates; a power indicator switches off half-way.', camera: { center: v(0.5, 1), width: 5 }, accent: '#5ad8c0' },
  world: { bounds: { min: v(-4, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(8, 0.5), pose: pose(0, -0.25), material: 'ground' }],
  objects: [{
    id: 'ballast', label: 'Ballast (20 kg)', body: 'dynamic', material: 'steel', mass: 20,
    shapes: [box(0.3, 0.3), { type: 'box', width: 0.35, height: 0.06, offset: { x: -0.3, y: 0.12, angle: 0 } }], pose: pose(1.2, 0.15), tags: ['load'],
  }],
  joints: [{ id: 'hoist', kind: 'prismatic', a: 'ground', b: 'ballast', anchorA: v(1.2, 0.15), anchorB: v(0, 0), axis: v(0, 1), limits: [0, 1.6], load: { coulomb: 230 } }],
  regions: [],
  mounts: [
    { id: 'hook', label: 'Ballast hook', on: 'ballast', position: v(0, 0.15), allowedJoints: ['revolute', 'distance', 'spring'], capacity: 2 },
    { id: 'anchor-left', label: 'Left anchor', on: 'ground', position: v(-0.6, 0.06), allowedJoints: ['revolute', 'weld', 'spring', 'prismatic'], capacity: 3 },
    { id: 'anchor-right', label: 'Right anchor', on: 'ground', position: v(0.5, 0.06), allowedJoints: ['revolute', 'weld', 'spring', 'prismatic'], capacity: 3 },
  ],
  build: {
    spawn: pose(0.3, 0.8), envelope: { min: v(-1.2, 0.03), max: v(1.4, 1.8) },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight', 'cam'], allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: ['constant', 'oscillator', 'sequence'],
    allowMotors: true, allowSensors: false, allowGears: false,
    limits: { maxParts: 12, maxJoints: 18, maxMass: 25, maxMotors: 2, maxMotorTorque: 250, maxMotorSpeed: 4, maxPower: 300, energyBudget: 600, maxSprings: 4, maxSpringStiffness: 20000, allowPreload: false },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  events: [
    { at: POWER_OFF, type: 'disableMotor', motor: 0 },
    { at: POWER_OFF, type: 'disableMotor', motor: 1 },
  ],
  variations: {
    count: 3,
    params: [{ path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.25, max: 0.6 } }],
  },
  metrics: {
    stored: { label: 'Energy stored at t = 12 s', unit: 'J', expr: stored },
    spring: { label: 'Spring energy at t = 12 s', unit: 'J', expr: m('elasticEnergy') },
    ballast: { label: 'Ballast potential energy at t = 12 s', unit: 'J', expr: ballastPE },
    peak: { label: 'Peak stored while powered', unit: 'J', expr: maxOver(iff(lt({ op: 'time' }, POWER_OFF), stored, 0)) },
    used: { label: 'Actuator energy used', unit: 'J', expr: m('energyUsed') },
    atCut: { label: 'Stored at power cut', unit: 'J', expr: valueAt(POWER_OFF, stored) },
  },
  objectives: [
    { id: 'stored', label: 'Energy still stored at t = 12 s', unit: 'J', goal: 'maximize', weight: 3, expr: min(stored, 400), normalize: { worst: 0, best: 220 } },
    { id: 'efficiency', label: 'Storage efficiency (stored ÷ used)', goal: 'maximize', weight: 1, expr: iff(gt(stored, 20), min(div(stored, max(m('energyUsed'), 20)), 1), 0), normalize: { worst: 0, best: 0.6 } },
    { id: 'peak', label: 'Peak stored while powered', unit: 'J', goal: 'maximize', weight: 1, expr: min(maxOver(iff(lt({ op: 'time' }, POWER_OFF), stored, 0)), 400), normalize: { worst: 0, best: 250 } },
  ],
  success: and(gt(stored, 150)),
  penalties: [],
  disqualify: [{ id: 'out-of-bounds', label: 'Machine left the workshop', when: machineOutside(-3.8, -0.5, 3.8, 3.8) }],
  difficultyLevels: [
    { id: 'tight-budget', label: 'Tight budget (300 J)', patch: { build: { limits: { energyBudget: 300 } } } },
  ],
  reference: {
    baselineFitness: 0.086,
    targetFitness: 0.303,
    notes:
      'Proven by a hand-built reference (references.test.ts): two 0.44 m plate jacks on anchor-right, position servo at 0.7 for 14 s, ' +
      'stores >150 J on every variation with the 230 N ballast brake. challenge-lab 20x32 seed 1: 0.086 -> 0.303, no success.',
  },
});
