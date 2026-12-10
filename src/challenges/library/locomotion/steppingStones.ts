import type { ObjectSpec, WorldJointSpec } from './kit';
import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, ge, launched, leftWorld, meanOver, progress, progressAbove, slab, spec } from './kit';

const W = 1.4, PITCH = 1.7, FIRST = 4.85, N = 5;
const xs = Array.from({ length: N }, (_, i) => Math.round((FIRST + i * PITCH) * 100) / 100);
const safe = progressAbove(-1.0);
const FAR = Math.round((FIRST + (N - 1) * PITCH + W / 2 + 0.3) * 100) / 100; // 12.25

/** Odd pads tilt on a centre pivot (sprung see-saw); even pads sink on a vertical spring. */
const objects: ObjectSpec[] = xs.map((x, i) => ({
  id: `pad-${i + 1}`, label: i % 2 === 0 ? 'See-saw pad' : 'Sinking pad', body: 'dynamic', material: 'wood', mass: 18,
  shapes: [{ type: 'box', width: W, height: 0.16 }], pose: { x, y: -0.08, angle: 0 }, tags: ['pad'],
}));
const joints: WorldJointSpec[] = xs.map((x, i) => (i % 2 === 0
  ? { id: `pivot-${i + 1}`, kind: 'revolute', a: 'ground', b: `pad-${i + 1}`, anchorA: { x, y: -0.08 }, anchorB: { x: 0, y: 0 }, limits: [-0.5, 0.5], stiffness: 120, damping: 15 }
  : { id: `spring-${i + 1}`, kind: 'prismatic', a: 'ground', b: `pad-${i + 1}`, anchorA: { x, y: -0.08 }, anchorB: { x: 0, y: 0 }, axis: { x: 0, y: 1 }, limits: [-0.5, 0], stiffness: 900, damping: 60 }));

export const locoSteppingStones = spec({
  id: 'loco-stepping-stones',
  title: 'Wobbly Stepping Stones',
  summary: 'Cross a pit on five unstable pads — sprung see-saws that tip and spring-mounted pads that sink under load.',
  description:
    'Five wooden pads bridge a 2 m deep pit. Pads 1, 3 and 5 are see-saws on a sprung centre pivot (they tip up to ±29° under an ' +
    'off-centre load); pads 2 and 4 sit on vertical springs and sink up to 50 cm under weight, opening a step at the next pad edge. ' +
    'There are 30 cm gaps between pads. Score: forward progress of the whole machine (smaller of the advance of the rearmost point ' +
    'and of the centre of mass; it stops counting once the machine drops into the pit) and a small bonus for staying upright (scaled by progress, so standing still earns nothing). Solved when the rearmost part of the machine reaches the far ' +
    'side. Variations change pad spring stiffness, pad mass and grip. Leaving the world or launching disqualifies.',
  category: 'locomotion',
  tags: ['unstable', 'dynamic-terrain', 'springs', 'balance'],
  difficulty: 3,
  visual: { description: 'A dark pit bridged by five wooden pads, some pivoting like see-saws, some bobbing on springs.', camera: { center: { x: 8, y: 0 }, width: 18 }, accent: '#a0743c' },
  world: { bounds: { min: { x: -6, y: -4 }, max: { x: 28, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#776d62' },
    wood: { friction: 0.7, restitution: 0.1, density: 600, color: '#b0814f' },
  },
  terrain: [slab('start', -6, 4.0, 0, 2.5), slab('far-side', FAR, 28, 0, 2.5), slab('pit-floor', -6, 28, -2.5, 1), endWall(26)],
  objects,
  joints,
  regions: [{ id: 'far', label: 'Far side', role: 'target', shape: { type: 'box', width: 10, height: 2 }, pose: { x: FAR + 5, y: 1, angle: 0 } }],
  build: {
    spawn: { x: 1.6, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3.6, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 70, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 12, maxPower: 1200 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.6 },
  variations: {
    count: 5,
    params: [
      { path: 'joints[pivot-1].stiffness', distribution: { type: 'uniform', min: 60, max: 200 } },
      { path: 'joints[pivot-3].stiffness', distribution: { type: 'uniform', min: 60, max: 200 } },
      { path: 'joints[spring-2].stiffness', distribution: { type: 'uniform', min: 500, max: 1400 } },
      { path: 'joints[spring-4].stiffness', distribution: { type: 'uniform', min: 500, max: 1400 } },
      { path: 'materials.wood.friction', distribution: { type: 'uniform', min: 0.45, max: 0.9 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine, before any fall)', unit: 'm', expr: safe },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    lowest: { label: 'Lowest point reached', unit: 'm', expr: { op: 'minOver', args: [M('minY')] } },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: safe, normalize: { worst: 0, best: 14 } },
    { id: 'upright', label: 'Stays upright', goal: 'maximize', weight: 0.4, expr: gated(meanOver(M('uprightness')), 6, safe), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(M('minX'), FAR + 0.1),
  disqualify: [leftWorld(-3.5), launched(3)],
  difficultyLevels: [
    { id: 'soft', label: 'Soft mounts (half stiffness)', patch: { joints: joints.map((j) => ({ ...j, stiffness: (j.stiffness ?? 0) / 2 })) } },
  ],
  reference: {
    baselineFitness: 0.2021,
    targetFitness: 0.241,
    notes: "challenge-lab GA 10x24: light beam/polygon crawlers reach the first see-saw pad then tip into the pit; a 1.6 m 2-wheel cart crosses all five pads (success).",
  },
});
