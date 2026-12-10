import type { TerrainSpec } from '../../../core';
import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, climb, ge, launched, leftWorld, progress, round3, slab, spec, and } from './kit';

const RAMP_X = 3.5;
const RAMP_W = 8;
/** Flat run-up, a solid wedge rising at `deg`, then a plateau. */
function hill(deg: number): TerrainSpec[] {
  const h = round3(RAMP_W * Math.tan((deg * Math.PI) / 180));
  return [
    slab('floor', -6, 30, 0),
    { id: 'ramp', label: `${deg}° slope`, shape: { type: 'polygon', vertices: [{ x: 0, y: 0 }, { x: RAMP_W, y: 0 }, { x: RAMP_W, y: h }] }, pose: { x: RAMP_X, y: 0, angle: 0 }, material: 'ground' },
    slab('plateau', RAMP_X + RAMP_W - 0.01, 30, h, h + 1),
    endWall(28.5, h),
  ];
}
const H25 = round3(RAMP_W * Math.tan((25 * Math.PI) / 180)); // 3.73 m

export const locoSlope = spec({
  id: 'loco-slope',
  title: 'Steep Slope Ascent',
  summary: 'Drive or claw your way up a 25° dirt slope and reach the plateau 3.7 m above the start.',
  description:
    'A uniform 25° slope, 8 m long, rises to a plateau 3.73 m above the start. Gravity pulls every machine back down the hill, ' +
    'so it needs enough grip and torque to climb without tipping over backwards. Score: height gained by the whole machine (the ' +
    'smaller of the rise of its lowest point and its centre of mass), plus forward progress. Solved when the whole machine has ' +
    'climbed at least 3 m. Leaving the world or launching disqualifies. Power is capped at 1 kW, so heavy machines climb slowly.',
  category: 'locomotion',
  tags: ['slope', 'hill', 'climbing', 'traction'],
  difficulty: 2,
  visual: { description: 'A long, even dirt incline at 25° leading up to a flat grassy plateau.', camera: { center: { x: 8, y: 2.5 }, width: 18 }, accent: '#9a7b4f' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 30, y: 16 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#7d6a50' } },
  terrain: hill(25),
  regions: [{ id: 'plateau-zone', label: 'Plateau', role: 'target', shape: { type: 'box', width: 10, height: 3 }, pose: { x: 16.5, y: H25 + 1.5, angle: 0 } }],
  build: {
    spawn: { x: 1.4, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3.2, y: 1.6 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 90, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 10, maxPower: 1000 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.7 },
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.65, max: 1.0 } },
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -10.5, max: -9.3 } },
    ],
  },
  metrics: {
    climb: { label: 'Height gained (whole machine)', unit: 'm', expr: climb },
    distance: { label: 'Forward progress', unit: 'm', expr: progress },
    peakComY: { label: 'Highest centre of mass', unit: 'm', expr: { op: 'maxOver', args: [M('comY')] } },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'climb', label: 'Height gained', unit: 'm', goal: 'maximize', weight: 3, expr: climb, normalize: { worst: 0, best: H25 } },
    { id: 'progress', label: 'Forward progress', unit: 'm', goal: 'maximize', weight: 1, expr: progress, normalize: { worst: 0, best: 10 } },
  ],
  success: and(ge(climb, 3), ge(M('minX'), RAMP_X + 3)),
  disqualify: [leftWorld(-2), launched(H25 + 4)],
  difficultyLevels: [
    { id: 'steeper', label: 'Steeper (32°)', patch: { terrain: hill(32) } },
    { id: 'loose', label: 'Loose gravel (friction 0.5)', patch: { materials: { ground: { friction: 0.5 } } } },
  ],
  reference: {
    baselineFitness: 0.0502,
    targetFitness: 0.1248,
    notes: "challenge-lab GA 10x24: two-to-three motorised wheels on a beam frame crawl a few tens of cm up the 25° slope; a low 2-wheel cart with 0.3 m wheels and full torque reaches the plateau (success).",
  },
});
