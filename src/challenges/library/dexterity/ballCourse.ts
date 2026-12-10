import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_PARTS, and, inRegion, machineOutside, num, obj, pick, posX, posY, slow, touching } from './shared';

/** Distance to the cup; a ball lying in the trap counts as the worst case. */
const gap: Expr = { op: 'if', args: [inRegion('ball', 'trap'), 3.2, { op: 'distanceToRegion', ref: obj('ball'), region: 'cup' }] };
const inCup: Expr = and(inRegion('ball', 'cup'), slow('ball', 0.05));
/** How far right the ball got (capped at the cup centre). */
const lead: Expr = { op: 'maxOver', args: [{ op: 'min', args: [posX('ball'), 2.6] }] };

/** Highest the ball got while over the approach to the wall (x 0.2–1.3 m): shaping for lifting it over the 1.5 m wall. */
const clearance: Expr = { op: 'maxOver', args: [{ op: 'if', args: [{ op: 'between', args: [posX('ball'), 0.2, 1.3] }, posY('ball'), 0] }] };
/**
 * Pinball-style obstacle course on a pegboard. A ball rolls off a start ramp,
 * would drop into a trap, and must instead be guided over a 1.5 m wall into a
 * small cup. The machine is built from board pins (ground mounts) and may use
 * one motor (a flipper/kicker) — the rest must be ramps and deflectors.
 */
export const ballCourse: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-ball-course',
  title: 'Pegboard Ball Run',
  summary: 'Guide a rolling ball past a trap and over a wall into a small cup using ramps, deflectors and one flipper.',
  description:
    'A 0.5 kg ball is released at the top of a short start ramp. Left alone it drops into a trap. Between the trap and ' +
    'the goal stands a 1.5 m wall (higher than every board pin), and beyond it a small cup sits on the floor. Build a ball run on the pegboard — ramps, ' +
    'chutes, deflectors and at most one motor — pinned to the board mounts, that delivers the ball into the cup. Scored on ' +
    'the final distance of the ball from the cup (weight 2; a ball left in the trap counts as worst), the time it rests in the cup (weight 3) and how far right it ' +
    'ever got plus how high it was when passing over the approach to the wall (small shaping terms). Losing the ball out of the world disqualifies. Solved when the ball rests in the cup ' +
    'for 1 continuous second.',
  category: 'dexterity',
  tags: ['ball', 'obstacle-course', 'ramp', 'guiding', 'pegboard'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A pinball-like pegboard: a start ramp top-left, a trap box below it, a tall brick wall in the middle, and a small cup on the right.',
    camera: { center: { x: 0, y: 1.3 }, width: 8 },
    accent: '#e0a030',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 5, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'wood', 'rubber']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 10, height: 1 }, pose: { x: 0, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'start-ramp', shape: { type: 'polyline', points: [{ x: -3.6, y: 2.9 }, { x: -3.6, y: 2.5 }, { x: -2.2, y: 2.0 }] }, material: 'wood' },
    { id: 'trap-left', shape: { type: 'box', width: 0.1, height: 0.6 }, pose: { x: -2.2, y: 0.3, angle: 0 }, material: 'wood' },
    { id: 'trap-right', shape: { type: 'box', width: 0.1, height: 0.6 }, pose: { x: 0.0, y: 0.3, angle: 0 }, material: 'wood' },
    { id: 'wall', shape: { type: 'box', width: 0.2, height: 1.5 }, pose: { x: 1.2, y: 0.75, angle: 0 }, material: 'concrete' },
    { id: 'cup-left', shape: { type: 'box', width: 0.08, height: 0.3 }, pose: { x: 2.3, y: 0.15, angle: 0 }, material: 'wood' },
    { id: 'cup-right', shape: { type: 'box', width: 0.08, height: 0.3 }, pose: { x: 2.9, y: 0.15, angle: 0 }, material: 'wood' },
    { id: 'backstop', shape: { type: 'box', width: 0.2, height: 2.0 }, pose: { x: 4.5, y: 1.0, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'ball', label: 'Ball (0.5 kg)', body: 'static', material: 'rubber', mass: 0.5, shapes: [{ type: 'circle', radius: 0.1 }], pose: { x: -3.4, y: 2.53, angle: 0 }, tags: ['ball'] },
  ],
  joints: [],
  regions: [
    { id: 'trap', label: 'Trap', role: 'forbidden', shape: { type: 'box', width: 2.1, height: 0.6 }, pose: { x: -1.1, y: 0.3, angle: 0 } },
    { id: 'cup', label: 'Cup', role: 'target', shape: { type: 'box', width: 0.52, height: 0.3 }, pose: { x: 2.6, y: 0.15, angle: 0 } },
  ],
  mounts: [
    { id: 'pin-a', label: 'Board pin A', on: 'ground', position: { x: -1.6, y: 1.5 }, allowedJoints: ['revolute', 'weld'], capacity: 3 },
    { id: 'pin-b', label: 'Board pin B', on: 'ground', position: { x: -0.4, y: 1.2 }, allowedJoints: ['revolute', 'weld'], capacity: 3 },
    { id: 'pin-c', label: 'Board pin C', on: 'ground', position: { x: 0.7, y: 1.4 }, allowedJoints: ['revolute', 'weld'], capacity: 3 },
  ],
  build: {
    spawn: { x: -0.4, y: 1.4, angle: 0 },
    envelope: { min: { x: -2.1, y: 0.65 }, max: { x: 1.05, y: 2.3 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ['revolute', 'weld', 'spring', 'distance'],
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 14, maxJoints: 18, maxMass: 40, maxMotors: 1, maxMotorTorque: 60, maxMotorSpeed: 8, maxPower: 200 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 1 },
  events: [
    { at: 0.5, type: 'releaseObject', object: 'ball' },
  ],
  variations: {
    count: 4,
    params: [
      { path: 'events[0].at', distribution: { type: 'uniform', min: 0.2, max: 2.5 } },
      { path: 'materials.rubber.restitution', distribution: { type: 'uniform', min: 0.2, max: 0.6 } },
      { path: 'objects[ball].mass', distribution: { type: 'uniform', min: 0.3, max: 0.9 } },
    ],
  },
  metrics: {
    gap: { label: 'Final distance to cup', unit: 'm', expr: { op: 'distanceToRegion', ref: obj('ball'), region: 'cup' } },
    cupTime: { label: 'Time resting in cup', unit: 's', expr: { op: 'timeWhere', args: [inCup] } },
    lead: { label: 'Furthest right', unit: 'm', expr: lead },
    trapped: { label: 'Ended in trap', expr: { op: 'num', args: [inRegion('ball', 'trap')] } },
    clearance: { label: 'Ball height at the wall', unit: 'm', expr: clearance },
    contact: { label: 'Time ball touched the machine', unit: 's', expr: { op: 'timeWhere', args: [touching(obj('ball'), 'machine')] } },
  },
  objectives: [
    { id: 'gap', label: 'Ball ends near the cup (trap = worst)', unit: 'm', goal: 'minimize', weight: 2, expr: gap, normalize: { worst: 3.2, best: 0 } },
    { id: 'cup-time', label: 'Time resting in cup', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [inCup] }, normalize: { worst: 0, best: 6 } },
    { id: 'lead', label: 'Furthest right (shaping)', unit: 'm', goal: 'maximize', weight: 1, expr: lead, normalize: { worst: -0.6, best: 2.6 } },
    { id: 'clearance', label: 'Ball height at the wall (shaping)', unit: 'm', goal: 'maximize', weight: 0.5, expr: { op: 'min', args: [clearance, 1.7] }, normalize: { worst: 0.6, best: 1.7 } },
  ],
  success: { op: 'heldFor', seconds: 1, args: [inCup] },
  penalties: [],
  disqualify: [
    { id: 'ball-lost', label: 'Ball left the world', when: { op: 'or', args: [{ op: 'lt', args: [{ op: 'posY', ref: obj('ball') }, -1] }, { op: 'gt', args: [{ op: 'abs', args: [posX('ball')] }, 4.8] }] } },
    { id: 'machine-lost', label: 'Machine left the world', when: machineOutside(-4.8, 4.8, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'passive', label: 'Passive run (no motor)', patch: { build: { allowMotors: false, limits: { maxMotors: 0 } } } },
    { id: 'bouncy', label: 'Bouncy ball', patch: { materials: { rubber: { restitution: 0.8 } } } },
  ],
  reference: {
    baselineFitness: 0.245,
    targetFitness: 1.0,
    notes: 'challenge-lab GA 20 gen × 32 (seed 1): 0.245 -> 0.481 (ball lifted over the wall, lands just short of the cup). Until 2026-12-10 the wall was 1.2 m and a single beam bridging pins A and C (a generated two-mount topology) plus a random flipper solved it in generation 0; the wall is now above every pin, so the ramp must be raised on struts. Reference (reference.test.ts): a passive ramp on two struts (pins A and C) lands the ball in the cup, fitness 1.0 nominal, 0.96 robust. Seed 2: 0.264 -> 1.000, solved; seed 1 re-run after the welded-compound physics change: 0.270 -> 0.320.',
  },
};
