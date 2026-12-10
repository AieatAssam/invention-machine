import type { TerrainSpec } from './kit';
import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, ge, launched, leftWorld, maxOver, meanOver, progress, slab, spec } from './kit';

/** Overhead beams (underside height) at increasing distance, with a curb between each pair. */
const BARS: [number, number][] = [[5, 0.9], [8, 0.7], [11, 0.55], [14, 0.42]];
function course(scale: number): TerrainSpec[] {
  const t: TerrainSpec[] = [slab('floor', -6, 30, 0), endWall(28)];
  BARS.forEach(([x, h], i) => {
    const under = Math.round(h * scale * 1000) / 1000;
    t.push({ id: `bar-${i + 1}`, label: `Beam (${Math.round(under * 100)} cm clearance)`, shape: { type: 'box', width: 0.8, height: 0.3 }, pose: { x, y: under + 0.15, angle: 0 }, material: 'steel' });
    t.push({ id: `curb-${i + 1}`, label: 'Curb', shape: { type: 'box', width: 0.3, height: 0.1 }, pose: { x: x + 1.5, y: 0.05, angle: 0 }, material: 'ground' });
  });
  return t;
}
const LAST = 14.4; // trailing edge of the last beam

export const locoLimbo = spec({
  id: 'loco-limbo',
  title: 'Limbo Run',
  summary: 'Pass under four overhead beams that get lower each time — 90, 70, 55 and finally 42 cm of clearance.',
  description:
    'Four steel beams hang across the track with decreasing clearance (90, 70, 55, 42 cm), and a 10 cm curb lies between ' +
    'each pair. The build envelope is 1.4 m tall, so a tall machine gets stuck at the first or second beam: the machine has to ' +
    'be low, or able to duck. Score: forward progress of the whole machine (smaller of the advance of the rearmost point and ' +
    'of the centre of mass) plus a small bonus for the average height of the machine top (scaled by progress; tall machines that still get under ' +
    'everything score more — it rewards ducking rather than just building flat). Solved when the rearmost part is past the ' +
    'last beam. Variations scale all clearances by ±8 %. Leaving the world or launching disqualifies.',
  category: 'locomotion',
  tags: ['low-clearance', 'overhead', 'compact', 'ducking'],
  difficulty: 3,
  visual: { description: 'A flat yard crossed by four steel girders hung lower and lower, with small curbs between them.', camera: { center: { x: 9, y: 1 }, width: 20 }, accent: '#b5503c' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 30, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#7b7366' },
    steel: { friction: 0.4, restitution: 0.1, density: 7800, color: '#8d99a6' },
  },
  terrain: course(1),
  regions: [{ id: 'clear', label: 'Past the last beam', role: 'target', shape: { type: 'box', width: 8, height: 2 }, pose: { x: 19, y: 1, angle: 0 } }],
  build: {
    spawn: { x: 1.6, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3.2, y: 1.4 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 80, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 12, maxPower: 1200 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.6 },
  variations: {
    count: 4,
    params: [
      ...BARS.map((_, i) => ({ path: `terrain[bar-${i + 1}].pose.y`, distribution: { type: 'uniform' as const, min: -0.05, max: 0.05 }, relative: true })),
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    meanTop: { label: 'Mean height of the machine top', unit: 'm', expr: meanOver(M('maxY')) },
    peakTop: { label: 'Highest point reached', unit: 'm', expr: maxOver(M('maxY')) },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 16 } },
    { id: 'stature', label: 'Mean machine height (ducking bonus)', unit: 'm', goal: 'maximize', weight: 0.4, expr: gated(meanOver(M('maxY')), 6), normalize: { worst: 0, best: 0.9 } },
  ],
  success: ge(M('minX'), LAST + 0.1),
  disqualify: [leftWorld(-1.5), launched(2.5)],
  difficultyLevels: [
    { id: 'lower', label: 'Lower beams (−20 % clearance)', patch: { terrain: course(0.8) } },
    { id: 'two-motors', label: 'Two motors only', patch: { build: { limits: { maxMotors: 2 } } } },
  ],
  reference: {
    baselineFitness: 0.2871,
    targetFitness: 0.2976,
    notes: "challenge-lab GA 10x24: low crawlers pass the first two bars (~4.7 m) but carry no stature; a 2-wheel cart reaches 0.55. Morphing under the 42 cm bar while staying tall elsewhere is the open problem.",
  },
});
