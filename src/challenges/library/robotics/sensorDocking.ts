import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, between, ever, launched, leftWorld, lt, not, progress, slab, spec, sub, touching } from '../locomotion/kit';

const wallFace = { op: 'bounds', ref: 'object:wall', side: 'minX' };
/** Clear space left between the front of the machine and the wall. */
const gap = sub(wallFace, M('maxX'));
const TARGET = 0.25;
const error = { op: 'abs', args: [sub(gap, TARGET)] };
const hitWall = ever(touching('machine', 'object:wall'));

export const roboSensorDocking = spec({
  id: 'robo-sensor-docking',
  title: 'Sensor Docking',
  summary: 'Drive up to a wall whose position changes every run and stop 25 cm in front of it without touching it.',
  description:
    'A wall stands somewhere between 6 and 12 m ahead — its position is different in every evaluation variation, so a ' +
    'timed, open-loop "drive for N seconds then stop" strategy cannot work everywhere: the machine needs to sense the wall. ' +
    'Distance (ray) sensors, contact sensors, speed and tilt sensors feed neuron, threshold and sequence controllers. ' +
    'Score: how close the final gap between the front of the machine and the wall is to 25 cm, and ending within 1.5 m of the ' +
    'wall without ever touching it, and ending at rest there (every second in contact is penalised, and any touch fails the run). Solved when the machine ends at rest (|v| < 0.1 m/s) ' +
    'with a gap between 5 and 50 cm and has never touched the wall. Evaluate with "robust" (all variations) to see whether ' +
    'a design really senses or only memorised the nominal layout.',
  category: 'robotics',
  tags: ['sensors', 'closed-loop', 'navigation', 'docking'],
  difficulty: 4,
  visual: { description: 'A polished concrete hall; a yellow-striped docking wall stands at an unknown distance.', camera: { center: { x: 6, y: 1 }, width: 18 }, accent: '#e0b830' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 24, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#8b877f' },
    wall: { friction: 0.6, restitution: 0.05, density: 2400, color: '#e0b830' },
  },
  terrain: [slab('floor', -6, 24, 0)],
  objects: [
    { id: 'wall', label: 'Docking wall', body: 'static', material: 'wall', shapes: [{ type: 'box', width: 0.4, height: 2.5 }], pose: { x: 9.2, y: 1.25, angle: 0 } },
  ],
  build: {
    spawn: { x: 1.5, y: 0.6, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: 1.4 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 3, maxMotorTorque: 80, maxMotorSpeed: 10, maxPower: 800 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 6,
    params: [
      { path: 'objects[wall].pose.x', distribution: { type: 'uniform', min: 6.2, max: 12.2 } },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    gap: { label: 'Final gap to the wall', unit: 'm', expr: gap },
    error: { label: 'Gap error (vs 25 cm)', unit: 'm', expr: error },
    contact: { label: 'Time touching the wall', unit: 's', expr: { op: 'timeWhere', args: [touching('machine', 'object:wall')] } },
    speed: { label: 'Final speed', unit: 'm/s', expr: { op: 'abs', args: [M('comVx')] } },
    distance: { label: 'Distance driven', unit: 'm', expr: progress },
  },
  objectives: [
    { id: 'accuracy', label: 'Stopping accuracy', unit: 'm', goal: 'minimize', weight: 3, expr: error, normalize: { worst: 6, best: 0 } },
    { id: 'clean-approach', label: 'Within 1.5 m without ever touching', goal: 'maximize', weight: 1, expr: { op: 'num', args: [and(not(hitWall), lt(gap, 1.5))] }, normalize: { worst: 0, best: 1 } },
    { id: 'at-rest', label: 'Ends at rest (|v| < 0.1 m/s) within 1.5 m', goal: 'maximize', weight: 1, expr: { op: 'num', args: [and(lt(gap, 1.5), lt({ op: 'abs', args: [M('comVx')] }, 0.1))] }, normalize: { worst: 0, best: 1 } },
  ],
  success: and(not(hitWall), between(gap, 0.05, 0.5), lt({ op: 'abs', args: [M('comVx')] }, 0.1)),
  penalties: [{ id: 'contact', label: 'Seconds in contact with the wall', expr: { op: 'timeWhere', args: [touching('machine', 'object:wall')] }, weight: 0.05 }],
  disqualify: [leftWorld(-0.8), launched(2)],
  difficultyLevels: [
    { id: 'tight', label: 'Tight tolerance (gap 15–35 cm)', patch: { success: and(not(hitWall), between(gap, 0.15, 0.35), lt({ op: 'abs', args: [M('comVx')] }, 0.1)) } },
  ],
  reference: {
    baselineFitness: 0.7529,
    targetFitness: 0.8,
    notes: "challenge-lab GA 20x32 (seed 1, 2026-12-10), nominal: before the at-rest objective an open-loop cart that was still rolling at 0.63 m/s when time ran out scored 1.000 without solving (0.697 -> 1.000, robust 0.584); with it 0.753 -> 0.800 (no machine both stops and stops in the right place; robust 0.546). Nominal is still solvable open-loop (stop at the right time) - evaluate robustly. Reference (reference.test.ts): a cart with a forward distance ray and a Schmitt trigger stops ~27 cm from the wall in every variation and on the 'tight' level (fitness 0.997).",
  },
});
