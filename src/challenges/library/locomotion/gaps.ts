import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, ge, gt, iff, initial, maxOver, sub, launched, leftWorld, meanOver, minOver, progress, progressAbove, slab, spec } from './kit';

/** Platforms (top at y = 0) separated by gaps that drop into a 2.5 m deep pit. */
const PLATFORMS: [string, number, number][] = [
  ['start', -6, 4],
  ['island-1', 4.4, 7.8],
  ['island-2', 8.6, 12.0],
  ['far-side', 13.2, 40],
];
const LAST_EDGE = 13.2;
const safe = progressAbove(-0.6);
/** How far the machine front has reached while nothing has dropped below the platforms (reaching across a gap). */
const reach = sub(maxOver(iff(gt(M('minY'), -0.6), M('maxX'), -1000)), initial(M('maxX')));

export const locoGaps = spec({
  id: 'loco-gaps',
  title: 'Gap Crossing',
  summary: 'Cross three widening gaps (0.4 m, 0.8 m, 1.2 m) between platforms without dropping into the pit.',
  description:
    'Four flat platforms are separated by gaps of 0.4 m, 0.8 m and 1.2 m that drop into a 2.5 m deep pit. A machine that ' +
    'falls in cannot climb out, and progress stops counting at the moment it drops below the platform level. Long wheelbases, walking with long strides, or controlled jumps ' +
    'can all work. Score: forward progress of the whole machine (the smaller of the advance of its rearmost point and of its ' +
    'centre of mass), how far the front of the machine has reached while nothing has dropped into a gap (reaching across ' +
    'is the first step to crossing), and a small bonus for staying upright (scaled by progress, so standing still earns nothing). Solved when the rearmost part of the machine ' +
    'is past the last gap. Variations move the islands by up to ±15 cm and change the grip. Leaving the world or launching ' +
    'more than 3 m high disqualifies.',
  category: 'locomotion',
  tags: ['gaps', 'jumping', 'platforms', 'terrain'],
  difficulty: 4,
  visual: { description: 'Flat stone platforms separated by dark gaps of increasing width above a deep pit.', camera: { center: { x: 9, y: 0 }, width: 22 }, accent: '#5f7f9c' },
  world: { bounds: { min: { x: -6, y: -4 }, max: { x: 40, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#7a7268' },
    pit: { friction: 0.9, restitution: 0.05, density: 1000, color: '#3a332c' },
  },
  terrain: [
    ...PLATFORMS.map(([id, a, b]) => slab(id, a, b, 0, 2.5)),
    slab('pit-floor', -6, 40, -2.5, 1, 'pit'),
    endWall(38),
  ],
  regions: [{ id: 'goal', label: 'Far side', role: 'target', shape: { type: 'box', width: 16, height: 3 }, pose: { x: 24, y: 1.5, angle: 0 } }],
  build: {
    spawn: { x: 1.6, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0.0 }, max: { x: 3.6, y: 1.6 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 100, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 12, maxPower: 1500 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.7 },
  variations: {
    count: 5,
    params: [
      { path: 'terrain[island-1].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.15 }, relative: true },
      { path: 'terrain[island-2].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.15 }, relative: true },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine, before any fall)', unit: 'm', expr: safe },
    lowest: { label: 'Lowest point reached', unit: 'm', expr: minOver(M('minY')) },
    rearX: { label: 'Final rearmost point', unit: 'm', expr: M('minX') },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: safe, normalize: { worst: 0, best: 15 } },
    { id: 'reach', label: 'Front reach across the gaps', unit: 'm', goal: 'maximize', weight: 1, expr: reach, normalize: { worst: 0, best: 15 } },
    { id: 'upright', label: 'Stays upright', goal: 'maximize', weight: 0.3, expr: gated(meanOver(M('uprightness')), 6, safe), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(M('minX'), LAST_EDGE + 0.1),
  disqualify: [leftWorld(-3.5), launched(3)],
  difficultyLevels: [
    { id: 'chasm', label: 'Wider gaps (1.2 / 1.6 / 2.0 m)', patch: { terrain: [slab('start', -6, 4, 0, 2.5), slab('island-1', 5.2, 8.4, 0, 2.5), slab('island-2', 10.0, 13.2, 0, 2.5), slab('far-side', 15.2, 40, 0, 2.5), slab('pit-floor', -6, 40, -2.5, 1, 'pit'), endWall(38)], success: ge(M('minX'), 15.3) } },
    { id: 'short-frame', label: 'Short frame (1.6 m envelope)', patch: { build: { envelope: { min: { x: 0.8, y: 0 }, max: { x: 2.4, y: 1.6 } } } } },
  ],
  reference: {
    baselineFitness: 0.1784,
    targetFitness: 0.3161,
    notes: "challenge-lab GA 30x40: evolution crosses the 0.4 m gap with multi-part wheel/cam crawlers but stalls at the 0.8 m gap. Hand-built reference: a 3.3 m chassis with two 0.55 m motorised wheels crosses all three gaps.",
  },
});
