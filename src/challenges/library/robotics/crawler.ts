import { endWall, ALL_JOINTS, M, NO_WHEEL_PARTS, OPEN_LOOP_CONTROLLERS, ge, leftWorld, meanOver, progress, slab, spec } from '../locomotion/kit';

const CEIL = 0.4;

export const roboCrawler = spec({
  id: 'robo-crawler',
  title: 'Crawl Space Robot',
  summary: 'Crawl 6 m through a 40 cm high crawl space with no wheels — inchworm, snake or scuttle.',
  description:
    'A flat crawl space with a ceiling only 40 cm above the floor runs the full length of the course. Round parts are not ' +
    'allowed (no wheels, discs, cams or gears), so the robot has to crawl: inchworm extension with anchoring, a travelling ' +
    'body wave, or short scuttling legs. The ceiling is concrete and as grippy as the floor, so bracing against it is ' +
    'allowed. Score: forward progress of the whole machine (smaller of the advance of the rearmost point and of the centre ' +
    'of mass) plus a small energy-efficiency bonus (energy per metre, only counted after 0.5 m of progress). Solved after 6 m of progress. Variations change floor and ceiling grip. ' +
    'Leaving the world disqualifies.',
  category: 'robotics',
  tags: ['crawling', 'inchworm', 'confined', 'no-wheels'],
  difficulty: 3,
  visual: { description: 'A long, low concrete crawl space lit by a string of bulbs.', camera: { center: { x: 5, y: 0.5 }, width: 14 }, accent: '#8c8f6a' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 24, y: 8 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    floor: { friction: 0.8, restitution: 0.02, density: 1000, color: '#6f6a60' },
    ceiling: { friction: 0.8, restitution: 0.02, density: 2400, color: '#9a9a96' },
  },
  terrain: [
    slab('floor', -6, 24, 0, 1, 'floor'),
    endWall(22, 0, 'floor'),
    { id: 'ceiling', label: 'Crawl-space ceiling', shape: { type: 'box', width: 26, height: 0.4 }, pose: { x: 10, y: CEIL + 0.2, angle: 0 }, material: 'ceiling' },
  ],
  build: {
    spawn: { x: 1.5, y: 0.18, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: CEIL - 0.04 } },
    allowedParts: NO_WHEEL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: OPEN_LOOP_CONTROLLERS,
    allowMotors: true, allowSensors: false, allowGears: false,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 40, maxMotors: 4, maxMotorTorque: 60, maxMotorSpeed: 8, maxPower: 500 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 4,
    params: [
      { path: 'materials.floor.friction', distribution: { type: 'uniform', min: 0.5, max: 1.0 } },
      { path: 'materials.ceiling.friction', distribution: { type: 'uniform', min: 0.3, max: 1.0 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
    perMetre: { label: 'Energy per metre', unit: 'J/m', expr: { op: 'div', args: [M('energyUsed'), { op: 'max', args: [progress, 0.1] }] } },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
  },
  objectives: [
    { id: 'distance', label: 'Distance crawled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 10 } },
    {
      id: 'efficiency', label: 'Energy per metre', unit: 'J/m', goal: 'minimize', weight: 0.5,
      // standing still is not efficient: no credit until the robot has moved 0.5 m
      expr: { op: 'if', args: [{ op: 'lt', args: [progress, 0.5] }, 2000, { op: 'div', args: [M('energyUsed'), progress] }] }, normalize: { worst: 2000, best: 50 },
    },
  ],
  success: ge(progress, 6),
  disqualify: [leftWorld(-0.8)],
  difficultyLevels: [
    { id: 'slick', label: 'Slick floor (friction 0.35)', patch: { materials: { floor: { friction: 0.35 } } } },
    { id: 'tiny', label: 'Tiny robot (≤ 6 parts, 10 kg)', patch: { build: { limits: { maxParts: 6, maxMass: 10, maxMotorTorque: 20 } } } },
  ],
  reference: {
    baselineFitness: 0.0129,
    targetFitness: 0.2139,
    notes: "challenge-lab GA 10x24: tiny two-plate inchworms with one motorised hinge and a spring crawl ~1.2 m; anchored inchworm/body-wave gaits are needed for 6 m.",
  },
});
