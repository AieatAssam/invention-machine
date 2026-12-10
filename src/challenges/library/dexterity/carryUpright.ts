import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, inRegion, machineOutside, num, obj, outside, pick, posX, slow } from './shared';

const tilt: Expr = { op: 'abs', args: [{ op: 'angle', ref: obj('bottle') }] };
const toppled: Expr = { op: 'ever', args: [{ op: 'gt', args: [tilt, 0.5] }] };
/** Closeness to the target centre (2.8 − |x − 3.8|; overshoot counts against it); wiped out if the bottle ever toppled. */
const progress: Expr = { op: 'if', args: [toppled, 0, { op: 'clamp', args: [{ op: 'sub', args: [2.8, { op: 'abs', args: [{ op: 'sub', args: [posX('bottle'), 3.8] }] }] }, 0, 2.8] }] };
const standing: Expr = and(inRegion('bottle', 'target'), { op: 'lt', args: [tilt, 0.15] }, slow('bottle', 0.05));

/**
 * Move a tall, slender bottle 2.8 m along the floor without letting it tip
 * past 0.5 rad. Any topple — even if the bottle is later righted — zeroes the
 * progress objective. It must end standing still in the target zone.
 */
export const carryUpright: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-carry-upright',
  title: 'Keep It Upright',
  summary: 'Move a tall, slender bottle 2.8 m across the floor without ever tipping it past 0.5 rad.',
  description:
    'A 2 kg bottle, 0.9 m tall with a 0.2 m wide base and a slender 0.1 m neck, stands on the floor in front of a free-roaming machine (no anchors). ' +
    'Move it into the target zone 2.8 m away (push low, or carry it) and leave it standing there. If its tilt ever exceeds 0.5 rad it counts as ' +
    'toppled: the progress score drops to zero for the rest of the run and a penalty applies. Scored on how close the ' +
    'never-toppled bottle ends to the target centre (weight 3; overshooting counts against it) and the time it stands still and upright (tilt < 0.15 rad) in the target ' +
    'zone (weight 2), plus a small shaping term for the machine reaching the bottle. Leaving the arena disqualifies. Solved when the ' +
    'never-toppled bottle stands still in the target zone for 2 continuous seconds.',
  category: 'dexterity',
  tags: ['balance', 'tipping', 'transport', 'mobile'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A tall green glass bottle stands on a long tiled floor; a painted zone near the far end marks where it must arrive.',
    camera: { center: { x: 1.8, y: 0.8 }, width: 7 },
    accent: '#3a8a5a',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 8, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ...pick(['concrete']), glass: { friction: 0.5, restitution: 0.05, density: 800, color: '#3a8a5a' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 13, height: 1 }, pose: { x: 1.5, y: -0.5, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'bottle', label: 'Bottle (2 kg, 0.9 m)', body: 'dynamic', material: 'glass', mass: 2, shapes: [{ type: 'box', width: 0.2, height: 0.24, offset: { x: 0, y: -0.33, angle: 0 } }, { type: 'box', width: 0.1, height: 0.66, offset: { x: 0, y: 0.12, angle: 0 } }], pose: { x: 1.0, y: 0.45, angle: 0 }, tags: ['cargo'] },
  ],
  joints: [],
  regions: [
    { id: 'target', label: 'Target zone', role: 'target', shape: { type: 'box', width: 0.8, height: 1.2 }, pose: { x: 3.8, y: 0.6, angle: 0 } },
  ],
  mounts: [],
  build: {
    spawn: { x: -0.3, y: 0.6, angle: 0 },
    envelope: { min: { x: -1.8, y: 0 }, max: { x: 0.88, y: 1.6 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 70, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 8, maxPower: 600 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[bottle].mass', distribution: { type: 'uniform', min: 1.5, max: 3 } },
      { path: 'materials.glass.friction', distribution: { type: 'uniform', min: 0.3, max: 0.8 } },
      { path: 'materials.concrete.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    moved: { label: 'Closeness to target centre (never toppled)', unit: 'm', expr: progress },
    maxTilt: { label: 'Peak tilt', unit: 'rad', expr: { op: 'maxOver', args: [tilt] } },
    standTime: { label: 'Time standing in zone', unit: 's', expr: { op: 'timeWhere', args: [standing] } },
    toppled: { label: 'Toppled', expr: num(toppled) },
  },
  objectives: [
    { id: 'moved', label: 'Closeness to target without toppling', unit: 'm', goal: 'maximize', weight: 3, expr: progress, normalize: { worst: 0, best: 2.8 } },
    { id: 'stand', label: 'Time standing in zone', unit: 's', goal: 'maximize', weight: 2, expr: { op: 'timeWhere', args: [standing] }, normalize: { worst: 0, best: 6 } },
    {
      id: 'approach', label: 'Machine reaches the bottle (shaping)', unit: 'm', goal: 'maximize', weight: 0.25,
      expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'measure', name: 'maxX' }, 0.95] }] }, normalize: { worst: 0, best: 0.95 },
    },
  ],
  success: and(not_(toppled), { op: 'heldFor', seconds: 2, args: [standing] }),
  penalties: [
    { id: 'toppled', label: 'Bottle toppled', expr: num(toppled), weight: 0.1 },
  ],
  disqualify: [
    { id: 'bottle-lost', label: 'Bottle left the arena', when: outside('bottle', -4.5, 7.5, -1, 4) },
    { id: 'machine-lost', label: 'Machine left the arena', when: machineOutside(-4.8, 7.8, -1, 4.8) },
  ],
  difficultyLevels: [
    { id: 'slick', label: 'Slick floor (friction 0.35)', patch: { materials: { concrete: { friction: 0.35 } } } },
  ],
  reference: {
    baselineFitness: 0.041,
    targetFitness: 0.240,
    notes: 'GA 12 gen × 24: a low pusher drives the bottle by its base ~1.9 m with peak tilt 0.2 rad. Earlier tunings: a 0.12 m-wide bottle was never moved without toppling (no gradient); a clamped distance score let random machines shove it past the target, so the score is now closeness to the target centre.',
  },
};

function not_(e: Expr): Expr { return { op: 'not', args: [e] }; }
