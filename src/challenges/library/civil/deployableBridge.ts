import {
  and, box, define, gt, iff, lt, m, machineOutside, mats, max, min, minOver, or, pose, posX, posY, sub, v, valueAt, inRegion,
} from '../transmission/kit';

const fell = lt(minOver(posY('object:roller')), -0.6);
const progress = iff(fell, 0, max(0, sub(posX('object:roller'), -3.5)));

/**
 * Deployable bridge: the machine starts folded inside a 1.2 × 1.2 m box on the
 * left bank, must unfold across a 3 m gap with its own motors/springs, and
 * then carry a rolling 15 kg wheel across.
 */
export const civilDeployableBridge = define({
  id: 'civil-deployable-bridge',
  title: 'Deployable Bridge',
  summary: 'Start folded in a small box on one bank, unfold across a 3 m gap, then carry a wheel over it.',
  description:
    'The machine is built folded inside a 1.2 × 1.2 m stowage box on the left bank, hinged to three bank anchors. ' +
    'Motors (up to 3, energy budget 4 kJ) and springs are allowed. During the first 8 s it must unfold across the ' +
    '3 m gap to the right bank. At t = 8 s a 15 kg wheel is pushed from the far left and must roll over the bridge to ' +
    'the right bank. Scored on the wheel\'s progress (nothing if it ever drops into the gap), on how far the bridge ' +
    'has reached at t = 7.5 s while staying near deck level (a stepping stone; hanging into the gap does not count), and on energy used. Solved when the wheel ends on the right bank.',
  category: 'civil',
  tags: ['deployable', 'folding', 'bridge', 'mechanism'],
  difficulty: 4,
  visual: { description: 'Two banks with a 3 m gap; a compact folded steel bundle sits at the left edge, a wheel waits further back.', camera: { center: v(0.5, 0.5), width: 11 }, accent: '#d87a3a' },
  world: { bounds: { min: v(-7, -5), max: v(8, 5) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'rubber'),
  terrain: [
    { id: 'left-bank', shape: box(7, 4), pose: pose(-3.5, -2), material: 'ground' },
    { id: 'right-bank', shape: box(5, 4), pose: pose(5.5, -2), material: 'ground' },
    { id: 'pit-floor', shape: box(3, 0.5), pose: pose(1.5, -4.25), material: 'ground' },
  ],
  objects: [
    { id: 'roller', label: 'Test wheel (15 kg)', body: 'static', material: 'rubber', mass: 15, shapes: [{ type: 'circle', radius: 0.3 }], pose: pose(-5.5, 0.3), tags: ['load'] },
  ],
  joints: [],
  regions: [
    { id: 'far-bank', label: 'Right bank', role: 'target', shape: { type: 'box', width: 3, height: 1.5 }, pose: pose(5, 0.75) },
    { id: 'stowage', label: 'Stowage box', role: 'start', shape: { type: 'box', width: 1.2, height: 1.2 }, pose: pose(-0.6, 0.6) },
  ],
  mounts: [
    { id: 'hinge-edge', label: 'Edge hinge', on: 'ground', position: v(0, 0.06), allowedJoints: ['revolute', 'weld', 'spring', 'prismatic'], capacity: 3 },
    { id: 'hinge-mid', label: 'Middle anchor', on: 'ground', position: v(-0.6, 0.06), allowedJoints: ['revolute', 'weld', 'spring', 'prismatic'], capacity: 3 },
    { id: 'hinge-back', label: 'Back anchor', on: 'ground', position: v(-1.15, 0.06), allowedJoints: ['revolute', 'weld', 'spring', 'prismatic'], capacity: 3 },
  ],
  build: {
    spawn: pose(-0.6, 0.6), envelope: { min: v(-1.2, 0.03), max: v(0.05, 1.2) },
    allowedParts: ['beam', 'plate', 'polygon', 'wheel', 'weight'], allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: ['constant', 'oscillator', 'sequence'],
    allowMotors: true, allowSensors: false, allowGears: false,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 3, maxMotorTorque: 1500, maxMotorSpeed: 3, maxPower: 800, energyBudget: 4000, maxSprings: 4 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.5 },
  events: [
    { at: 8, type: 'releaseObject', object: 'roller' },
    { at: 8.05, type: 'impulse', target: 'roller', impulse: v(48, 0) },
  ],
  variations: {
    count: 3,
    params: [
      { path: 'objects[roller].mass', distribution: { type: 'uniform', min: 12, max: 20 } },
      { path: 'events[1].impulse.x', distribution: { type: 'uniform', min: 40, max: 60 } },
    ],
  },
  metrics: {
    rollerX: { label: 'Wheel final x', unit: 'm', expr: posX('object:roller') },
    reach: { label: 'Bridge reach at t = 7.5 s', unit: 'm', expr: valueAt(7.5, m('maxX')) },
    energy: { label: 'Actuator energy', unit: 'J', expr: m('energyUsed') },
  },
  objectives: [
    { id: 'crossing', label: 'Wheel progress', unit: 'm', goal: 'maximize', weight: 3, expr: min(progress, 10), normalize: { worst: 4.5, best: 9.5 } },
    { id: 'deploy', label: 'Bridge reach at t = 7.5 s', unit: 'm', goal: 'maximize', weight: 1, expr: iff(gt(valueAt(7.5, m('minY')), -0.8), min(valueAt(7.5, m('maxX')), 3.5), 0), normalize: { worst: 0, best: 3.2 } },
    { id: 'energy', label: 'Actuator energy', unit: 'J', goal: 'minimize', weight: 0.3, expr: m('energyUsed'), normalize: { worst: 4000, best: 200 } },
  ],
  success: and(inRegion('object:roller', 'far-bank'), gt(posY('object:roller'), 0)),
  penalties: [],
  disqualify: [
    { id: 'out-of-bounds', label: 'Machine left the site', when: machineOutside(-6.8, -4.5, 7.8, 4.5) },
    { id: 'roller-lost', label: 'Wheel left the world', when: or(lt(posX('object:roller'), -6.8), gt(posX('object:roller'), 7.8)) },
  ],
  difficultyLevels: [
    { id: 'wide', label: 'Low energy (1.5 kJ budget)', patch: { build: { limits: { energyBudget: 1500 } } } },
  ],
  reference: {
    baselineFitness: 0.083,
    targetFitness: 0.096,
    notes:
      'challenge-lab 30 gens x 40: 0.083 -> 0.095 (bridge reaches ~0.35 m past the edge at t = 7.5 s; the wheel never crosses). Honest difficulty 4: needs a motor-driven folding span of >= 3 m from a 1.2 m box.',
  },
});
