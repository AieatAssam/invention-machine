import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, ge, launched, leftWorld, meanOver, progress, slab, spec } from '../locomotion/kit';

export const expThreeParts = spec({
  id: 'exp-three-parts',
  title: 'Three-Part Challenge',
  summary: 'Build a machine from at most three parts, two joints and one motor that crosses curbs and a ramp.',
  description:
    'Extreme minimalism: at most 3 parts, 2 joints and 1 motor. The track has three 12 cm curbs, a 10° ramp up to a 40 cm ' +
    'shelf and a drop back down. With so few parts every choice matters: a single driven wheel on a dragging plate, a ' +
    'two-part flipping walker or a cam-driven shuffler. Score: forward progress of the whole machine (smaller of the advance ' +
    'of the rearmost point and of the centre of mass) and staying upright (scaled by progress). Solved after 12 m. ' +
    'Variations change grip and curb heights. Leaving the world or launching disqualifies.',
  category: 'experimental',
  tags: ['minimal', 'constraints', 'few-parts', 'locomotion'],
  difficulty: 3,
  visual: { description: 'A clean white test lane with three small curbs, a gentle ramp to a shelf and a drop.', camera: { center: { x: 9, y: 1 }, width: 22 }, accent: '#ececec' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 34, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#b8b4aa' } },
  terrain: [
    slab('floor', -6, 34, 0),
    ...[4.5, 6.5, 8.5].map((x, i) => ({ id: `curb-${i + 1}`, shape: { type: 'box' as const, width: 0.3, height: 0.12 }, pose: { x, y: 0.06, angle: 0 }, material: 'ground' })),
    { id: 'ramp', shape: { type: 'polygon', vertices: [{ x: 0, y: 0 }, { x: 2.27, y: 0 }, { x: 2.27, y: 0.4 }] }, pose: { x: 10, y: 0, angle: 0 }, material: 'ground' },
    { id: 'shelf', shape: { type: 'box', width: 3, height: 0.4 }, pose: { x: 13.76, y: 0.2, angle: 0 }, material: 'ground' },
    endWall(32),
  ],
  build: {
    spawn: { x: 1.5, y: 0.6, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: 1.4 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 3, maxJoints: 2, maxMass: 50, maxMotors: 1, maxMotorTorque: 120, maxMotorSpeed: 12, maxPower: 800 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
      { path: 'terrain[curb-1].pose.y', distribution: { type: 'uniform', min: -0.03, max: 0.03 }, relative: true },
      { path: 'terrain[curb-3].pose.y', distribution: { type: 'uniform', min: -0.03, max: 0.03 }, relative: true },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    parts: { label: 'Parts used', expr: M('partCount') },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 22 } },
    { id: 'upright', label: 'Stays upright (× progress)', goal: 'maximize', weight: 0.5, expr: gated(meanOver(M('uprightness')), 6), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(progress, 12),
  disqualify: [leftWorld(-0.8), launched(2.5)],
  difficultyLevels: [
    { id: 'two-parts', label: 'Two parts, one joint', patch: { build: { limits: { maxParts: 2, maxJoints: 1 } } } },
  ],
  reference: {
    baselineFitness: 0.008,
    targetFitness: 0.1633,
    notes: "challenge-lab GA 10x24: plate + motorised wheel (2 parts) drives to the first 12 cm curb and stalls; a larger wheel or a 3-part flipper is needed.",
  },
});
