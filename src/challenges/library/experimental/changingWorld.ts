import type { TerrainSpec } from '../locomotion/kit';
import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, ge, launched, leftWorld, meanOver, progress, slab, spec } from '../locomotion/kit';

/** Six terrain blocks whose heights and positions change across variations. */
const BLOCKS: [number, number, number][] = [[5, 1.2, 0.15], [8, 1.6, 0.25], [11, 1.0, -0.2], [14, 2.0, 0.3], [17.5, 1.4, 0.1], [21, 1.8, 0.2]];
const terrain: TerrainSpec[] = [
  slab('floor', -6, 34, 0),
  ...BLOCKS.map(([x, w, h], i): TerrainSpec => (h >= 0
    ? { id: `block-${i + 1}`, label: 'Raised block', shape: { type: 'box', width: w, height: 0.6 }, pose: { x, y: h - 0.3, angle: 0 }, material: 'ground' }
    : { id: `block-${i + 1}`, label: 'Mud bank', shape: { type: 'box', width: w, height: 0.6 }, pose: { x, y: -h - 0.3, angle: 0 }, material: 'mud' })),
  endWall(32),
];

export const expChangingWorld = spec({
  id: 'exp-changing-world',
  title: 'Shifting World',
  summary: 'Keep moving while the terrain differs every run and gravity and a sliding deck change mid-run.',
  description:
    'Nothing stays the same. Six terrain blocks (raised steps up to 30 cm) change position and height in every evaluation ' +
    'variation. gravity drops to 4 m/s² at t = 5 s and rises to 15 m/s² at t = 10 s, the trench block turns ' +
    'into slippery mud, and a 3 m deck section at x = 24 m that was still starts sliding back and forth at t = 8 s. A design ' +
    'that only works in one regime will stall in the next. Score: forward progress of the whole machine (smaller of the ' +
    'advance of the rearmost point and of the centre of mass) and staying upright (scaled by progress). Solved after 16 m. ' +
    'Evaluate with "robust" to see how a design copes across terrain variants.',
  category: 'experimental',
  tags: ['adaptation', 'changing-gravity', 'variations', 'robustness'],
  difficulty: 3,
  visual: { description: 'A test strip whose blocks rearrange themselves; the sky flickers as gravity changes.', camera: { center: { x: 12, y: 1 }, width: 28 }, accent: '#8a6fd0' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 34, y: 14 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#6c6a72' },
    mud: { friction: 0.25, restitution: 0.0, density: 1000, color: '#4d3d2c' },
    deck: { friction: 0.8, restitution: 0.05, density: 7800, color: '#8790a0' },
  },
  terrain,
  objects: [{ id: 'deck', label: 'Sliding deck', body: 'kinematic', material: 'deck', shapes: [{ type: 'box', width: 3, height: 0.1 }], pose: { x: 25, y: 0.05, angle: 0 } }],
  build: {
    spawn: { x: 1.5, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 80, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 12, maxPower: 1500 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.6 },
  events: [
    { at: 5, type: 'setGravity', gravity: { x: 0, y: -4 } },
    { at: 8, type: 'setMotion', object: 'deck', motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 0.6, frequency: 0.5 } },
    { at: 10, type: 'setGravity', gravity: { x: 0, y: -15 } },
  ],
  variations: {
    count: 6,
    params: [
      ...BLOCKS.flatMap((_, i) => [
        { path: `terrain[block-${i + 1}].pose.x`, distribution: { type: 'uniform' as const, min: -0.8, max: 0.8 }, relative: true },
        { path: `terrain[block-${i + 1}].pose.y`, distribution: { type: 'uniform' as const, min: -0.12, max: 0.12 }, relative: true },
      ]),
      { path: 'events[0].gravity.y', distribution: { type: 'uniform', min: -6, max: -2.5 } },
      { path: 'events[2].gravity.y', distribution: { type: 'uniform', min: -18, max: -12 } },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.55, max: 1.0 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    at5: { label: 'Progress at t = 5 s (normal g)', unit: 'm', expr: { op: 'valueAt', t: 5, args: [progress] } },
    at10: { label: 'Progress at t = 10 s (low g)', unit: 'm', expr: { op: 'valueAt', t: 10, args: [progress] } },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 26 } },
    { id: 'upright', label: 'Stays upright (× progress)', goal: 'maximize', weight: 0.5, expr: gated(meanOver(M('uprightness')), 6), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(progress, 16),
  disqualify: [leftWorld(-0.8), launched(4)],
  difficultyLevels: [
    { id: 'wild', label: 'Wild swings (g: 9.8 → 2 → 20)', patch: { events: [
      { at: 5, type: 'setGravity', gravity: { x: 0, y: -2 } },
      { at: 8, type: 'setMotion', object: 'deck', motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 0.9, frequency: 0.6 } },
      { at: 10, type: 'setGravity', gravity: { x: 0, y: -20 } },
    ] } },
  ],
  reference: {
    baselineFitness: 0.0907,
    targetFitness: 0.2435,
    notes: "challenge-lab GA 10x24: light 3-part polygon/beam walkers with two motorised hinges cover ~5 m across the gravity changes.",
  },
});
