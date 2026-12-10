import type { ObjectSpec, TerrainSpec, WorldJointSpec } from './kit';
import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, ge, launched, leftWorld, meanOver, progress, slab, spec } from './kit';

/**
 * A bed of free-spinning, polished rollers (like an unpowered conveyor bed).
 * Each roller only resists rotation with a small Coulomb bearing torque, so a
 * driven wheel or a sliding foot gets almost no tangential grip.
 */
const R = 0.15, PITCH = 0.32, START = 3.25, N = 28;
/**
 * The bed climbs at 3°: a 9 m bed then rises ≈ 0.47 m. (At 6° the 0.35 m-wheel cart stalls about 2.5 m into the bed
 * for every roller count from 11 up, so the climb had to be gentler to be a solvable problem.)
 */
const SLOPE = (3 * Math.PI) / 180;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const rollerAt = (i: number) => ({ x: r3(START + i * PITCH * Math.cos(SLOPE)), y: r3(i * PITCH * Math.sin(SLOPE) - R) });
const LAST = rollerAt(N - 1);
const END = r3(LAST.x + R); // ≈ 12.3
const RISE = r3(LAST.y + R); // ≈ 0.94
const objects: ObjectSpec[] = Array.from({ length: N }, (_, i) => ({
  id: `roller-${i}`, label: 'Roller', body: 'dynamic', material: 'polished', mass: 2,
  shapes: [{ type: 'circle', radius: R }], pose: { ...rollerAt(i), angle: 0 }, tags: ['roller'],
}));
const joints: WorldJointSpec[] = objects.map((o, i) => ({
  id: `axle-${i}`, kind: 'revolute', a: 'ground', b: o.id, anchorA: { x: o.pose.x, y: o.pose.y }, anchorB: { x: 0, y: 0 }, load: { coulomb: 0.25, viscous: 0.05 },
}));
const bedBase: TerrainSpec = {
  id: 'bed-base', label: 'Roller pit', material: 'ground', pose: { x: 0, y: 0, angle: 0 },
  shape: { type: 'polygon', vertices: [{ x: START - R - 0.02, y: -2 }, { x: END + 0.02, y: -2 }, { x: END + 0.02, y: r3(LAST.y - R - 0.03) }, { x: START - R - 0.02, y: -2 * R - 0.03 }] },
};

export const locoSlippery = spec({
  id: 'loco-slippery',
  title: 'Slippery Roller Floor',
  summary: 'Cross 9 m of polished, free-spinning rollers rising at 3° where wheels and sliding feet find almost no grip.',
  description:
    'The middle of the track is a bed of 28 polished steel rollers (30 cm diameter, 2 cm apart, 9 m in all, rising at 3°) that spin freely on their axles, ' +
    'resisting only with a tiny bearing torque. A driven wheel just spins the rollers backwards and a sliding foot skates, so ' +
    'tangential traction is close to zero: the machine has to find another way — big wheels that ride over the rollers, stepping down into the valleys between ' +
    'rollers, wedging against them, or inch-worming. Wheels that are too small just spin the rollers, and the bed climbs, so speed ' +
    'carried in from the firm ground dies out. ' +
    'Score: forward progress of the whole machine (smaller of the advance of the rearmost point and of the centre of mass) plus ' +
    'a small bonus for staying upright (scaled by progress, so standing still earns nothing). Solved when the whole machine reaches firm ground beyond the rollers. Variations ' +
    'change the bearing friction and the firm-ground grip. Leaving the world or launching disqualifies.',
  category: 'locomotion',
  tags: ['slippery', 'low-friction', 'rollers', 'traction'],
  difficulty: 4,
  visual: { description: 'A long bed of shiny steel rollers set flush into the floor between two strips of concrete.', camera: { center: { x: 8, y: 0.8 }, width: 18 }, accent: '#9fc3d6' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 26, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#8b877f' },
    polished: { friction: 0.05, restitution: 0.05, density: 7800, color: '#b9c9d4' },
  },
  terrain: [slab('run-up', -6, START - R - 0.01, 0), bedBase, slab('far-floor', END + 0.01, 26, RISE, RISE + 2), endWall(24, RISE)],
  objects,
  joints,
  regions: [{ id: 'firm', label: 'Firm ground', role: 'target', shape: { type: 'box', width: 10, height: 2 }, pose: { x: END + 5, y: RISE + 1, angle: 0 } }],
  build: {
    spawn: { x: 1.5, y: 0.7, angle: 0 },
    envelope: { min: { x: 0.2, y: 0 }, max: { x: 2.9, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 80, maxMotors: 4, maxMotorTorque: 100, maxMotorSpeed: 12, maxPower: 1000 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.6 },
  variations: {
    count: 4,
    params: [
      ...[2, 8, 14, 20, 26].map((i) => ({ path: `joints[axle-${i}].load.coulomb`, distribution: { type: 'uniform' as const, min: 0.1, max: 0.6 } })),
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
    rollerSpin: { label: 'Mean roller speed (wasted traction)', unit: 'm/s', expr: meanOver({ op: 'tagMean', tag: 'roller', args: [{ op: 'abs', args: [{ op: 'omega', ref: '$item' }] }] }) },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 18 } },
    { id: 'upright', label: 'Stays upright', goal: 'maximize', weight: 0.4, expr: gated(meanOver(M('uprightness')), 6), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(M('minX'), END + 0.05),
  disqualify: [leftWorld(-1.5), launched(2.5)],
  difficultyLevels: [
    { id: 'frictionless', label: 'Frictionless bearings', patch: { joints: joints.map((j) => ({ ...j, load: { coulomb: 0.02, viscous: 0 } })) } },
  ],
  reference: {
    baselineFitness: 0.115,
    targetFitness: 0.853,
    notes: "Redesigned 2026-12-10: bed slope 6° → 3° (rollers, count and bearing friction unchanged). At 6° the 0.35 m-wheel cart stalled 2.5 m into the bed for every roller count from 11 up (4.2 m progress, the old 'stuck at 4–7 m'). Measured: 20-gen GA (pop 32, seed 1, after the distance scale change) 0.115 → 0.342, not solved. Distance best 13 → 18 m (the reference's 15 m saturated the old scale). Hand reference: the 23.8 kg light wheel cart (0.35 m wheels, 50 N·m) crosses the whole bed (15.1 m progress, fitness 0.853 nominal, 0.876 averaged over variations), success in nominal and all four variations. A 0.25 m-wheel cart with the same drive stalls (4.2 m); an unpowered block does not move.",
  },
});
