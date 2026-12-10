import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, ge, heldFor, launched, leftWorld, lt, mul, num, progress, slab, spec, timeWhere } from '../locomotion/kit';

/**
 * The robot is spawned upside down (build frame rotated by π), so "righted"
 * means its main body has turned ~180° from the pose it was dropped in:
 * uprightness (cos of the main body's tilt relative to its spawn pose) < −0.9.
 */
const righted = lt(M('uprightness'), -0.9);
const rightedTime = timeWhere(righted);
const away = progress;

export const roboSelfRighting = spec({
  id: 'robo-self-righting',
  title: 'Self-Righting Robot',
  summary: 'The robot is dropped on its back: it must turn itself over, stay upright and then drive away 3 m.',
  description:
    'The robot is built normally but spawned upside down (rotated 180°) on a flat arena floor — as if it had just been flipped ' +
    'by a hazard. It must turn its main (heaviest) body over by roughly 180° (within ~25°), keep it there, and then drive at ' +
    'least 3 m to the right. Righting arms, tails, shifting ballast, roly-poly shells or a body that can run either way up are ' +
    'all fair — but the body has to end up the other way round from how it was dropped. Score: seconds spent righted, final ' +
    'orientation, and progress to the right (whole machine: smaller of the advance of the rearmost point and of the centre ' +
    'of mass). Solved when the robot has stayed righted for 3 continuous seconds, is righted at the end and has advanced 3 m. ' +
    'There is only 0.1 s of settling time. Variations change the floor grip and gravity. Leaving the world or launching disqualifies.',
  category: 'robotics',
  tags: ['self-righting', 'recovery', 'flip', 'resilience'],
  difficulty: 3,
  visual: { description: 'A steel-plated robot arena; the robot lies on its back in the middle.', camera: { center: { x: 2, y: 1 }, width: 14 }, accent: '#d94f3b' },
  world: { bounds: { min: { x: -10, y: -3 }, max: { x: 14, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: { floor: { friction: 0.8, restitution: 0.05, density: 1000, color: '#5c5f63' } },
  terrain: [slab('floor', -10, 14, 0, 1, 'floor'), { id: 'wall-left', shape: { type: 'box', width: 1, height: 6 }, pose: { x: -8.5, y: 3, angle: 0 }, material: 'floor' }, endWall(12, 0, 'floor')],
  build: {
    spawn: { x: 1.2, y: 0.7, angle: Math.PI },
    envelope: { min: { x: 0, y: 0 }, max: { x: 2.4, y: 1.4 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 50, maxMotors: 4, maxMotorTorque: 100, maxMotorSpeed: 10, maxPower: 1000 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.1 },
  variations: {
    count: 4,
    params: [
      { path: 'materials.floor.friction', distribution: { type: 'uniform', min: 0.5, max: 1.0 } },
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -10.5, max: -9.2 } },
    ],
  },
  metrics: {
    rightedTime: { label: 'Time righted', unit: 's', expr: rightedTime },
    firstRighted: { label: 'First righted at', unit: 's', expr: { op: 'firstTime', args: [righted] } },
    finalOrientation: { label: 'Final uprightness (−1 = righted)', expr: M('uprightness') },
    distance: { label: 'Progress to the right', unit: 'm', expr: away },
  },
  objectives: [
    { id: 'righted', label: 'Time spent righted', unit: 's', goal: 'maximize', weight: 2, expr: rightedTime, normalize: { worst: 0, best: 12 } },
    { id: 'final', label: 'Righted at the end', goal: 'minimize', weight: 1, expr: M('uprightness'), normalize: { worst: 1, best: -1 } },
    { id: 'away', label: 'Drive away', unit: 'm', goal: 'maximize', weight: 1.5, expr: mul(away, num(righted)), normalize: { worst: 0, best: 5 } },
  ],
  success: and(heldFor(3, righted), righted, ge(away, 3)),
  disqualify: [leftWorld(-0.8), launched(3)],
  difficultyLevels: [
    { id: 'weak', label: 'Weak actuators (35 N·m, 2 motors)', patch: { build: { limits: { maxMotors: 2, maxMotorTorque: 35 } } } },
    { id: 'heavy', label: 'Heavy world (g = 15 m/s²)', patch: { world: { gravity: { x: 0, y: -15 } } } },
  ],
  reference: {
    baselineFitness: 0.3866,
    targetFitness: 0.705,
    notes: "challenge-lab GA 10x24: beam frames with a motorised cam/arm lever themselves over within ~1 s and stay righted; driving away 3 m afterwards is the remaining step.",
  },
});
