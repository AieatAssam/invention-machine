import type { TerrainSpec } from '../locomotion/kit';
import type { VariationSpec as VariationSpecLike } from '../../../core';
import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, ge, launched, leftWorld, meanOver, progress, slab, spec } from '../locomotion/kit';

/** Eight obstacle slots; every variation re-rolls their position, height, width and the grip. */
const N = 8;
const terrain: TerrainSpec[] = [slab('floor', -6, 40, 0), endWall(38)];
for (let i = 0; i < N; i++) {
  const x = 5 + i * 3.2;
  terrain.push({ id: `ob-${i + 1}`, label: 'Obstacle', shape: { type: 'box', width: 1.0, height: 1 }, pose: { x, y: -0.5 + 0.12 + (i % 3) * 0.05, angle: 0 }, material: i % 4 === 3 ? 'slick' : 'ground' });
}
const params: VariationSpecLike[] = [];
for (let i = 0; i < N; i++) {
  params.push({ path: `terrain[ob-${i + 1}].pose.x`, distribution: { type: 'uniform', min: -1.0, max: 1.0 }, relative: true });
  params.push({ path: `terrain[ob-${i + 1}].pose.y`, distribution: { type: 'uniform', min: -0.15, max: 0.12 }, relative: true });
  if (i % 2 === 0) params.push({ path: `terrain[ob-${i + 1}].shape.width`, distribution: { type: 'uniform', min: 0.3, max: 2.2 } });
}
params.push({ path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.55, max: 1.0 } });
params.push({ path: 'materials.slick.friction', distribution: { type: 'uniform', min: 0.1, max: 0.5 } });
params.push({ path: 'world.gravity.y', distribution: { type: 'uniform', min: -11, max: -8.5 } });

export const expProcedural = spec({
  id: 'exp-procedural',
  title: 'Procedural Gauntlet',
  summary: 'An obstacle course regenerated for every evaluation: eight blocks of random position, height and width.',
  description:
    'Eight obstacle blocks line the course. In every evaluation variation each block is re-rolled: position (±1 m), height ' +
    '(from flush with the floor up to ~35 cm), width (0.3–2.2 m for half of them), plus the general grip, the grip of the ' +
    'slick blocks and gravity — 21 randomised parameters in all, so every variation is effectively a new course. ' +
    'Over-specialised gaits fail; generalists win. Score: forward progress of the whole machine (smaller of the advance of the ' +
    'rearmost point and of the centre of mass) and staying upright (scaled by progress). Solved after 15 m. Evaluate with ' +
    '"robust" (8 courses) to measure generality. Leaving the world or launching disqualifies.',
  category: 'experimental',
  tags: ['procedural', 'generalisation', 'randomised', 'obstacle-course'],
  difficulty: 3,
  visual: { description: 'A test lane of grey and blue-glazed blocks whose layout reshuffles every run.', camera: { center: { x: 14, y: 1 }, width: 32 }, accent: '#3c9c8c' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 40, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#77736b' },
    slick: { friction: 0.3, restitution: 0.05, density: 1000, color: '#5b8fb0' },
  },
  terrain,
  build: {
    spawn: { x: 1.5, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 90, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 12, maxPower: 1500 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.6 },
  variations: { count: 8, params },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    peakAccel: { label: 'Peak COM acceleration', unit: 'm/s²', expr: M('maxAcceleration') },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 28 } },
    { id: 'upright', label: 'Stays upright (× progress)', goal: 'maximize', weight: 0.5, expr: gated(meanOver(M('uprightness')), 6), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(progress, 15),
  disqualify: [leftWorld(-0.8), launched(3)],
  difficultyLevels: [
    { id: 'legged', label: 'No round parts', patch: { build: { allowedParts: ['beam', 'plate', 'polygon'], allowGears: false } } },
  ],
  reference: {
    baselineFitness: 0.0875,
    targetFitness: 0.1927,
    notes: "challenge-lab GA 10x24 (nominal course): cam + beam crawlers with three motorised joints cover ~6 m; a 2-wheel cart clears the nominal course, robust (8-course) evaluation is the real test.",
  },
});
