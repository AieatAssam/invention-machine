import type { TerrainSpec } from '../../../core';
import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, climb, ge, type Expr, launched, leftWorld, progress, slab, spec } from './kit';

/** A flight of `n` solid steps starting at x = 4, then a long landing. */
function flight(n: number, rise: number, run: number): TerrainSpec[] {
  const out: TerrainSpec[] = [slab('floor', -6, 4.01, 0)];
  for (let i = 0; i < n; i++) out.push(slab(`step-${i + 1}`, 4 + i * run, 24, (i + 1) * rise, (i + 1) * rise + 1));
  out.push(endWall(23, (n) * rise));
  return out;
}
const RISE = 0.2, RUN = 0.6, N = 8;
const TOP = RISE * N; // 1.44 m
const TOP_X = 4 + RUN * N; // 8.8 m
const onLanding = (top: number): Expr => and(ge(M('minY'), top - 0.04), ge(M('minX'), TOP_X + 0.05));
const arrival = (top: number) => ({ op: 'firstTime', args: [onLanding(top)] });

export const locoStairs = spec({
  id: 'loco-stairs',
  title: 'Stair Climber',
  summary: 'Climb a flight of eight 20 cm steps and get the whole machine onto the landing at the top.',
  description:
    'A flight of eight solid steps (20 cm rise, 60 cm run) starts 2.5 m in front of the machine and ends at a landing 1.6 m up. ' +
    'Build a self-propelled machine that climbs the stairs. Score: height gained by the whole machine (the smaller of the rise of ' +
    'its lowest point and of its centre of mass — standing a tall tower up does not count), plus forward progress of the whole ' +
    'machine and how quickly the whole machine reaches the landing. Solved when every part of the machine is on the landing (lowest point within 4 cm of the landing height and past the top step edge). ' +
    'Leaving the world or launching into the air disqualifies. Wheels, legs and tracks are all allowed; 4 motors, 120 N·m.',
  category: 'locomotion',
  tags: ['stairs', 'climbing', 'steps', 'terrain'],
  difficulty: 2,
  visual: { description: 'A concrete staircase of eight steps rising to the right, with a long landing at the top.', camera: { center: { x: 6, y: 1.5 }, width: 16 }, accent: '#c08a3e' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 24, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#8a8478' } },
  terrain: flight(N, RISE, RUN),
  regions: [
    { id: 'landing', label: 'Landing', role: 'target', shape: { type: 'box', width: 15, height: 3 }, pose: { x: TOP_X + 7.5, y: TOP + 1.5, angle: 0 } },
  ],
  build: {
    spawn: { x: 1.5, y: 0.8, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3.4, y: 1.8 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 100, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 10, maxPower: 1200 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.7 },
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -10.5, max: -9.2 } },
    ],
  },
  metrics: {
    climb: { label: 'Height gained (whole machine)', unit: 'm', expr: climb },
    lowest: { label: 'Final lowest point', unit: 'm', expr: M('minY') },
    distance: { label: 'Forward progress', unit: 'm', expr: progress },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'climb', label: 'Height gained', unit: 'm', goal: 'maximize', weight: 3, expr: climb, normalize: { worst: 0, best: TOP } },
    { id: 'progress', label: 'Forward progress', unit: 'm', goal: 'maximize', weight: 1, expr: progress, normalize: { worst: 0, best: 9 } },
    { id: 'arrival', label: 'Time to reach the landing', unit: 's', goal: 'minimize', weight: 1, expr: arrival(TOP), normalize: { worst: 16, best: 4 } },
  ],
  success: onLanding(TOP),
  disqualify: [leftWorld(-2), launched(TOP + 3)],
  difficultyLevels: [
    { id: 'tall-steps', label: 'Tall steps (25 cm rise)', patch: { terrain: flight(N, 0.25, RUN), success: onLanding(2), objectives: [
      { id: 'climb', label: 'Height gained', unit: 'm', goal: 'maximize', weight: 3, expr: climb, normalize: { worst: 0, best: 2 } },
      { id: 'progress', label: 'Forward progress', unit: 'm', goal: 'maximize', weight: 1, expr: progress, normalize: { worst: 0, best: 9 } },
      { id: 'arrival', label: 'Time to reach the landing', unit: 's', goal: 'minimize', weight: 1, expr: arrival(2), normalize: { worst: 16, best: 4 } },
    ], regions: [{ id: 'landing', label: 'Landing', role: 'target', shape: { type: 'box', width: 15, height: 3 }, pose: { x: TOP_X + 7.5, y: 2 + 1.5, angle: 0 } }] } },
    { id: 'weak', label: 'Weak drive (2 motors, 60 N·m)', patch: { build: { limits: { maxMotors: 2, maxMotorTorque: 60 } } } },
  ],
  reference: {
    baselineFitness: 0.0448,
    targetFitness: 0.7927,
    notes: "challenge-lab GA 30x40: compact cam/gear crawlers with a motorised prismatic foot bump up each step and reach the landing (success from gen 5); the remaining headroom is speed. A plain 2-wheel cart with 0.3 m motorised wheels also climbs.",
  },
});
