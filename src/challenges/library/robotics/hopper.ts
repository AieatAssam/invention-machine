import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, fractionWhere, ge, launched, leftWorld, lt, progress, slab, spec } from '../locomotion/kit';

const airborne = lt(M('groundContacts'), 1);
const airFraction = fractionWhere(airborne);
/** Rising edges of "fully airborne" — each counts as one hop (debounced by requiring ≥ 0.1 m of lift via minY). */
const hops = { op: 'eventCount', args: [and(airborne, { op: 'gt', args: [M('minY'), 0.06] })] };
const HURDLES = [5, 8.5, 12, 15.5];

export const roboHopper = spec({
  id: 'robo-hopper',
  title: 'Hopping Robot',
  summary: 'Cover 10 m by hopping — score counts real flight time and clean hops over four low hurdles.',
  description:
    'Build a hopping mechanism: springs, prismatic legs, cams or a swinging mass that throws the machine into the air ' +
    'repeatedly and forward. Four 22 cm hurdles lie on the track. Score: forward progress of the whole machine (smaller of ' +
    'the advance of the rearmost point and of the centre of mass), the fraction of time the machine is completely off the ' +
    'ground, and the number of distinct hops (fully airborne with the lowest point at least 6 cm up). A rolling machine can ' +
    'progress, but earns nothing for flight. Solved after 10 m of progress with at least 8 hops and 25 % of the time in the air. ' +
    'Launching higher than 2.5 m (lowest point) disqualifies. Variations change gravity and ground restitution.',
  category: 'robotics',
  tags: ['hopping', 'jumping', 'springs', 'dynamic'],
  difficulty: 4,
  visual: { description: 'A rubberised running track with four low yellow hurdles.', camera: { center: { x: 8, y: 1 }, width: 20 }, accent: '#e2c23b' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 32, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    track: { friction: 0.9, restitution: 0.2, density: 1000, color: '#9c4a3a' },
    hurdle: { friction: 0.6, restitution: 0.1, density: 600, color: '#e2c23b' },
  },
  terrain: [
    slab('track', -6, 32, 0, 1, 'track'),
    endWall(30, 0, 'track'),
    ...HURDLES.map((x, i) => ({ id: `hurdle-${i + 1}`, shape: { type: 'box' as const, width: 0.2, height: 0.22 }, pose: { x, y: 0.11, angle: 0 }, material: 'hurdle' })),
  ],
  build: {
    spawn: { x: 1.5, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 3, maxMotorTorque: 150, maxMotorSpeed: 15, maxPower: 1500, maxSprings: 6, maxSpringStiffness: 30000 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.8 },
  variations: {
    count: 4,
    params: [
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -10.5, max: -9.2 } },
      { path: 'materials.track.restitution', distribution: { type: 'uniform', min: 0.05, max: 0.35 } },
      { path: 'materials.track.friction', distribution: { type: 'uniform', min: 0.65, max: 1.0 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    airFraction: { label: 'Fraction of time airborne', expr: airFraction },
    hops: { label: 'Hops', expr: hops },
    peakLift: { label: 'Highest lowest-point', unit: 'm', expr: { op: 'maxOver', args: [M('minY')] } },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 2, expr: progress, normalize: { worst: 0, best: 14 } },
    { id: 'air', label: 'Time in the air', goal: 'maximize', weight: 2, expr: airFraction, normalize: { worst: 0, best: 0.45 } },
    { id: 'hops', label: 'Number of hops', goal: 'maximize', weight: 1, expr: hops, normalize: { worst: 0, best: 15 } },
  ],
  success: and(ge(progress, 10), ge(hops, 8), ge(airFraction, 0.25)),
  disqualify: [leftWorld(-0.8), launched(2.5)],
  difficultyLevels: [
    { id: 'one-motor', label: 'Single actuator', patch: { build: { limits: { maxMotors: 1 } } } },
  ],
  reference: {
    baselineFitness: 0.1005,
    targetFitness: 0.5625,
    notes: "challenge-lab GA 30x40: wheel + prismatic leg machines bounce along (14 m, 8 hops) but spend only ~6 % of the time airborne; real spring-leg hopping is the headroom.",
  },
});
