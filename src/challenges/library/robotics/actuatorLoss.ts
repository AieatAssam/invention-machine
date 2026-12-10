import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, ge, hash01, launched, leftWorld, min, progress, round3, slab, spec, sub, valueAt } from '../locomotion/kit';

const FAIL_AT = 5;
/** Progress made AFTER the actuator failure (whole machine: rear point and COM). */
const after = min(sub(M('minX'), valueAt(FAIL_AT, M('minX'))), sub(M('comX'), valueAt(FAIL_AT, M('comX'))));
const bumps = Array.from({ length: 180 }, (_, i) => (i < 40 ? 0 : round3(0.04 * Math.sin(i * 0.9) + 0.04 * (hash01(i, 3) - 0.5))));

export const roboActuatorLoss = spec({
  id: 'robo-actuator-loss',
  title: 'Limp Home',
  summary: 'Five seconds in, one randomly chosen motor dies — keep going and cover as much ground as possible afterwards.',
  description:
    'At t = 5 s one of the machine\'s motors, picked at random from the evaluation seed, is permanently disabled (it goes ' +
    'limp). A design with a single drive motor is stranded; a robust design has redundant actuators, or a gait that still ' +
    'works with one leg or wheel unpowered. Score: progress made AFTER the failure (whole machine: the smaller of the advance ' +
    'of the rearmost point and of the centre of mass since t = 5 s) weighs three times as much as total progress. Solved ' +
    'when the machine covers at least 9 m after the failure and 13 m in total. Mild 4 cm bumps make dragging a dead wheel ' +
    'costly. Different seeds pick different motors, so robustness to ANY single failure is what pays off.',
  category: 'robotics',
  tags: ['fault-tolerance', 'redundancy', 'actuator-failure', 'resilience'],
  difficulty: 2,
  visual: { description: 'A bumpy service road; a warning light flashes when a motor dies.', camera: { center: { x: 8, y: 1 }, width: 22 }, accent: '#e05a2b' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 40, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#6c6458' } },
  terrain: [
    { id: 'road', shape: { type: 'heightfield', heights: bumps, spacing: 0.25 }, pose: { x: -6, y: 0, angle: 0 }, material: 'ground' },
    slab('bedrock', -6, 40, -1, 0.5),
    endWall(38),
  ],
  build: {
    spawn: { x: 1.5, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0.02 }, max: { x: 3, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 90, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 12, maxPower: 1500 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.7 },
  events: [{ at: FAIL_AT, type: 'disableMotor', motor: 'random' }],
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
      { path: 'events[0].at', distribution: { type: 'uniform', min: 3, max: 7 } },
    ],
  },
  metrics: {
    total: { label: 'Total progress', unit: 'm', expr: progress },
    after: { label: 'Progress after the failure', unit: 'm', expr: after },
    before: { label: 'Progress before the failure', unit: 'm', expr: valueAt(FAIL_AT, progress) },
    activeMotors: { label: 'Motors still active', expr: M('activeMotors') },
  },
  objectives: [
    { id: 'after', label: 'Progress after the failure', unit: 'm', goal: 'maximize', weight: 3, expr: after, normalize: { worst: 0, best: 15 } },
    { id: 'total', label: 'Total progress', unit: 'm', goal: 'maximize', weight: 1, expr: progress, normalize: { worst: 0, best: 22 } },
  ],
  success: and(ge(after, 9), ge(progress, 13)),
  disqualify: [leftWorld(-0.8), launched(3)],
  difficultyLevels: [
    { id: 'double-fault', label: 'Two failures (t = 5 s and t = 9 s)', patch: { events: [{ at: 5, type: 'disableMotor', motor: 'random' }, { at: 9, type: 'disableMotor', motor: 'random' }] } },
  ],
  reference: {
    baselineFitness: 0.3735,
    targetFitness: 0.4391,
    notes: "challenge-lab GA 10x24: redundant multi-motor crawlers keep ~6.6 m of progress after the motor loss (total ~9.6 m). A plain 2-wheel cart succeeds when the lost motor is the one it does not depend on; use robust evaluation (variations) for a fair test.",
  },
});
