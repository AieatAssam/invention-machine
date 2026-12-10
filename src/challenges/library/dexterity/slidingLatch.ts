import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, machineOutside, not, obj, pick, touching } from './shared';

const pos: Expr = { op: 'jointPosition', joint: 'slide' };
const inWindow: Expr = and(
  { op: 'between', args: [pos, 0.35, 0.45] },
  { op: 'lt', args: [{ op: 'abs', args: [{ op: 'jointSpeed', joint: 'slide' }] }, 0.02] },
);
const latched: Expr = and(inWindow, not(touching(obj('bolt'), 'machine')));
const error: Expr = { op: 'abs', args: [{ op: 'sub', args: [pos, 0.4] }] };

/**
 * Slide a bolt into a narrow 10 cm latch window and leave it there.
 * There is no return spring: a released bolt stays where it stopped (sliding
 * friction only), so the window must be hit precisely by the machine, which then
 * has to back off without dragging the bolt. Pushing too far overshoots.
 */
export const slidingLatch: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-sliding-latch',
  title: 'Set the Sliding Latch',
  summary: 'Slide a bolt into a 10 cm latch window, let go, and leave it there.',
  description:
    'A steel bolt slides horizontally in a guide (travel 0–0.6 m) with sliding friction and no return spring, so it ' +
    'stays where it is left once released (the friction is viscous and sliding only: nothing holds a bolt that is ' +
    'at rest, so a bolt pushed out of the window and let go still stays put, but only where it stopped). The latch window is 0.35–0.45 m of travel. Build a machine ' +
    '(it may anchor to the floor mount) that pushes or pulls the bolt by its tab into the window. Scored on the time the ' +
    'bolt sits still (< 2 cm/s) in the window with the machine NOT touching it (weight 3), its final distance from the window centre (weight 2) and a ' +
    'shaping term for its peak travel (weight 0.5). Solved when the bolt rests in the window, released by the machine, ' +
    'for 3 continuous seconds.',
  category: 'dexterity',
  tags: ['latch', 'slider', 'precision', 'world-joint', 'anchored'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A steel barrel bolt with an upright tab slides toward a striker plate; green paint marks the latch window on the guide.',
    camera: { center: { x: 0.8, y: 0.7 }, width: 4.5 },
    accent: '#4caf7a',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 5, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'steel']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 9, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'striker', label: 'Striker plate', shape: { type: 'box', width: 0.1, height: 0.5 }, pose: { x: 2.25, y: 0.35, angle: 0 }, material: 'steel' },
  ],
  objects: [
    {
      id: 'bolt', label: 'Bolt (2 kg)', body: 'dynamic', material: 'steel', mass: 2,
      shapes: [
        { type: 'box', width: 0.9, height: 0.1 },
        { type: 'box', width: 0.08, height: 0.28, offset: { x: -0.4, y: 0.19, angle: 0 } },
      ],
      pose: { x: 1.1, y: 0.35, angle: 0 },
    },
  ],
  joints: [
    { id: 'slide', kind: 'prismatic', a: 'ground', b: 'bolt', anchorA: { x: 1.1, y: 0.35 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 }, limits: [0, 0.6], stiffness: 0, damping: 4, rest: 0, load: { coulomb: 9, viscous: 2 } },
  ],
  regions: [
    { id: 'window', label: 'Latch window (bolt tab position)', role: 'target', shape: { type: 'box', width: 0.1, height: 0.3 }, pose: { x: 1.1, y: 0.55, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Floor mount', on: 'ground', position: { x: 0.2, y: 0.03 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: -0.2, y: 0.7, angle: 0 },
    envelope: { min: { x: -1.2, y: 0 }, max: { x: 0.6, y: 1.8 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 40, maxMotors: 3, maxMotorTorque: 120, maxMotorSpeed: 4, maxPower: 300 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'joints[slide].load.coulomb', distribution: { type: 'uniform', min: 7, max: 12 } },
      { path: 'joints[slide].load.viscous', distribution: { type: 'uniform', min: 1, max: 3 } },
      { path: 'objects[bolt].mass', distribution: { type: 'uniform', min: 1.5, max: 3 } },
    ],
  },
  metrics: {
    travel: { label: 'Final bolt travel', unit: 'm', expr: pos },
    error: { label: 'Final error from window centre', unit: 'm', expr: error },
    windowTime: { label: 'Time still in window', unit: 's', expr: { op: 'timeWhere', args: [inWindow] } },
    latchedTime: { label: 'Time latched & released', unit: 's', expr: { op: 'timeWhere', args: [latched] } },
  },
  objectives: [
    { id: 'latched', label: 'Time latched & released', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [latched] }, normalize: { worst: 0, best: 7 } },
    { id: 'error', label: 'Final distance from window centre', unit: 'm', goal: 'minimize', weight: 2, expr: error, normalize: { worst: 0.4, best: 0 } },
    { id: 'peak', label: 'Peak travel (shaping)', unit: 'm', goal: 'maximize', weight: 0.5, expr: { op: 'maxOver', args: [{ op: 'min', args: [pos, 0.4] }] }, normalize: { worst: 0, best: 0.4 } },
  ],
  success: { op: 'and', args: [{ op: 'heldFor', seconds: 3, args: [latched] }, latched] },
  penalties: [],
  disqualify: [
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.8, 4.8, -1, 4.8) },
  ],
  difficultyLevels: [
    { id: 'narrow', label: 'Narrow window (0.38–0.42 m)', patch: { success: { op: 'and', args: [{ op: 'heldFor', seconds: 3, args: [and({ op: 'between', args: [pos, 0.38, 0.42] }, not(touching(obj('bolt'), 'machine')))] }, { op: 'between', args: [pos, 0.38, 0.42] }] } } },
  ],
  reference: {
    baselineFitness: 0.364,
    targetFitness: 0.454,
    notes: 'GA 20 gen × 32: arms push the bolt precisely to 0.40 m and hold it there (8 s in the window), but never let go, so no latched-and-released time yet. Spec change (2026-12-10): the return spring (15 N/m) was removed. The engine clamps joint coulomb load to zero at rest, so a 9 N "detent" never held a stopped bolt; the spring pulled every released bolt back to 0 and no machine could latch it without touching it. Reference: a position-servo pusher drives to 0.40 m (signal 0.633 for 4 s), then retracts; the bolt stays at 0.41 m and is latched and released for about 8 s.',
  },
};
