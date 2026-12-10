import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import { ALL_PARTS, machineOutside, pick } from './shared';

/** Chute: straight 20° incline from (X0, Y0) down to the gate pivot at (0, Y1). */
const X0 = -2.4, Y1 = 1.5, SLOPE = Math.tan((20 * Math.PI) / 180), Y0 = Y1 - X0 * SLOPE;
const chuteY = (x: number) => Y1 - x * SLOPE;
const NX = SLOPE / Math.hypot(1, SLOPE), NY = 1 / Math.hypot(1, SLOPE);
const ANG = -Math.atan(SLOPE);
/** The gap the sorter has to span: from the chute end (x = 0) to the lip of the run-out ramp (x = GAP). */
const GAP = 1.0;
const LIP = { x: GAP + 0.02, y: +(chuteY(GAP) - 0.02).toFixed(3) };
/** The run-out ramp is steeper (30°) so light parcels clear it quickly. */
const RAMP_END = { x: 2.8, y: +(LIP.y - (2.8 - LIP.x) * Math.tan(Math.PI / 6)).toFixed(3) };
const box = (id: string, x: number, heavy: boolean, light = 0.5): ObjectSpec => ({
  id, label: heavy ? 'Heavy parcel (4 kg)' : `Light parcel (${light} kg)`, body: 'static', material: 'parcel', mass: heavy ? 4 : light,
  shapes: [{ type: 'box', width: 0.22, height: 0.22 }],
  pose: { x: +(x + NX * 0.112).toFixed(3), y: +(chuteY(x) + NY * 0.112).toFixed(3), angle: +ANG.toFixed(4) },
  tags: ['parcel', heavy ? 'heavy' : 'light'], color: heavy ? '#7a4a2a' : '#e8c98a',
});

/** Released bottom-first, so a parcel never runs into one that is still parked further down. */
const parcels = (light: number): ObjectSpec[] => [box('p1', -0.5, false, light), box('p2', -0.85, true), box('p3', -1.2, true), box('p4', -1.55, false, light)];

const at = (tag: string, region: string): Expr => ({ op: 'tagCount', tag, args: [{ op: 'inRegion', ref: '$item', region }] });
const correct: Expr = { op: 'add', args: [at('heavy', 'bin-heavy'), at('light', 'bin-light')] };
const wrong: Expr = { op: 'add', args: [at('heavy', 'bin-light'), at('light', 'bin-heavy')] };
const meanGap: Expr = {
  op: 'div',
  args: [{
    op: 'add', args: [
      { op: 'tagSum', tag: 'heavy', args: [{ op: 'distanceToRegion', ref: '$item', region: 'bin-heavy' }] },
      { op: 'tagSum', tag: 'light', args: [{ op: 'distanceToRegion', ref: '$item', region: 'bin-light' }] },
    ],
  }, 4],
};

/**
 * Mass sorting with a PASSIVE mechanism (no motors, no sensors): identical-looking 0.22 m parcels, light (0.5 kg) and
 * heavy (4 kg), slide down a gentle 20° chute one at a time. Between the chute end and a run-out ramp there is a 1 m
 * gap over the heavy bin. Light parcels must cross the gap and run down the ramp into the far bin; heavy ones must
 * drop into the heavy bin. Doing nothing drops everything into the heavy bin; a rigid bridge sends everything to the
 * light bin — both score 2 correct and 2 wrong (sorting score 0). The intended answer is a spring-loaded trapdoor:
 * a plate pivoted at the chute end, held closed against its stop by a pre-loaded torsional spring that only a heavy
 * parcel can overcome. Friction is mass-independent, so all parcels arrive at the same speed.
 */
export const sortMass: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-sort-mass',
  title: 'Weigh-Gate Sorter',
  summary: 'Build a passive weigh gate across a gap that drops heavy parcels into the bin below and lets light ones run on to the far bin.',
  description:
    'Four identical-looking 0.22 m parcels slide down a gentle 20° chute one at a time — two light (0.5 kg) and two ' +
    'heavy (4 kg). Between the chute end and a run-out ramp is a 1 m gap above the heavy bin; the ramp leads down to ' +
    'the light bin. Left alone every parcel drops into the heavy bin; a plain bridge sends every parcel to the light ' +
    'bin. Build a purely passive sorter across the gap (no motors, no sensors; springs — pre-load allowed — ' +
    'counterweights, pivots, stops and links are allowed) anchored to the mounts, that lets light parcels cross and ' +
    'drops heavy ones, e.g. a trapdoor held shut by a pre-loaded spring that only a heavy parcel can open. Scored on the ' +
    'sorting score (+1 per parcel in its own bin, −1 per parcel in the other bin; weight 3), parcels delivered to any ' +
    'bin (weight 1) and the mean distance of each parcel from its own bin (weight 0.5). Solved when all four parcels ' +
    'end in their correct bins.',
  category: 'handling',
  tags: ['sorting', 'passive', 'balance', 'springs', 'events'],
  difficulty: 4,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A gentle wooden chute ends at a gap above a deep brown bin; beyond the gap a ramp runs down to a pale bin for light parcels.',
    camera: { center: { x: 0.9, y: 1.3 }, width: 8 },
    accent: '#7a4a2a',
  },
  world: { bounds: { min: { x: -5, y: -2 }, max: { x: 6, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ...pick(['ground', 'concrete']),
    parcel: { friction: 0.3, restitution: 0.1, density: 300, color: '#d9a441' },
    chute: { friction: 0.2, restitution: 0.05, density: 600, color: '#b0814f' },
  },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 11, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'chute', shape: { type: 'polyline', points: [{ x: X0, y: +(Y0 + 0.6).toFixed(3) }, { x: X0, y: +Y0.toFixed(3) }, { x: 0, y: Y1 }] }, material: 'chute' },
    { id: 'chute-leg', shape: { type: 'box', width: 0.15, height: 1.9 }, pose: { x: -1.2, y: 0.95, angle: 0 }, material: 'concrete' },
    { id: 'ramp', label: 'Run-out ramp', shape: { type: 'polyline', points: [LIP, RAMP_END] }, material: 'chute' },
    { id: 'ramp-leg', shape: { type: 'box', width: 0.12, height: 0.38 }, pose: { x: 2.2, y: 0.19, angle: 0 }, material: 'concrete' },
    { id: 'wall-h0', shape: { type: 'box', width: 0.1, height: 0.4 }, pose: { x: -0.45, y: 0.2, angle: 0 }, material: 'concrete' },
    { id: 'wall-h1', shape: { type: 'box', width: 0.1, height: 0.4 }, pose: { x: 1.25, y: 0.2, angle: 0 }, material: 'concrete' },
    { id: 'wall-l1', shape: { type: 'box', width: 0.1, height: 0.6 }, pose: { x: 4.4, y: 0.3, angle: 0 }, material: 'concrete' },
  ],
  objects: parcels(0.5),
  joints: [],
  regions: [
    { id: 'bin-heavy', label: 'Heavy bin', role: 'target', shape: { type: 'box', width: 1.6, height: 0.55 }, pose: { x: 0.4, y: 0.275, angle: 0 } },
    { id: 'reject', label: 'Reject zone', role: 'info', shape: { type: 'box', width: 1.55, height: 0.55 }, pose: { x: 2.075, y: 0.275, angle: 0 } },
    { id: 'bin-light', label: 'Light bin', role: 'target', shape: { type: 'box', width: 1.45, height: 0.55 }, pose: { x: 3.625, y: 0.275, angle: 0 } },
  ],
  mounts: [
    { id: 'chute-end', label: 'Chute-end pivot', on: 'ground', position: { x: 0.0, y: 1.475 }, allowedJoints: ['revolute', 'weld', 'spring', 'distance'], capacity: 3 },
    { id: 'ramp-lip', label: 'Ramp lip', on: 'ground', position: { x: LIP.x, y: +(LIP.y - 0.03).toFixed(3) }, allowedJoints: ['revolute', 'weld', 'spring', 'distance'], capacity: 3 },
    { id: 'wall-h1-top', label: 'Heavy-bin wall', on: 'ground', position: { x: 1.25, y: 0.45 }, allowedJoints: ['revolute', 'weld', 'spring', 'distance'], capacity: 3 },
  ],
  build: {
    spawn: { x: 0.5, y: 1.0, angle: 0 },
    envelope: { min: { x: -0.03, y: 0.45 }, max: { x: 1.0, y: 1.6 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ['revolute', 'weld', 'spring', 'distance'],
    allowedControllers: [],
    allowMotors: false,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 50, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 4, maxSpringStiffness: 3000, allowPreload: true },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 1 },
  events: [
    { at: 0.5, type: 'releaseObject', object: 'p1' },
    { at: 3.5, type: 'releaseObject', object: 'p2' },
    { at: 6.5, type: 'releaseObject', object: 'p3' },
    { at: 9.5, type: 'releaseObject', object: 'p4' },
  ],
  variations: {
    count: 5,
    params: [
      { path: 'events[0].at', distribution: { type: 'uniform', min: -0.4, max: 0.4 }, relative: true },
      { path: 'events[1].at', distribution: { type: 'uniform', min: -0.4, max: 0.4 }, relative: true },
      { path: 'events[2].at', distribution: { type: 'uniform', min: -0.4, max: 0.4 }, relative: true },
      { path: 'events[3].at', distribution: { type: 'uniform', min: -0.4, max: 0.4 }, relative: true },
      { path: 'objects[p1].mass', distribution: { type: 'uniform', min: -0.15, max: 0.25 }, relative: true },
      { path: 'objects[p2].mass', distribution: { type: 'uniform', min: -0.8, max: 0.8 }, relative: true },
      { path: 'objects[p3].mass', distribution: { type: 'uniform', min: -0.8, max: 0.8 }, relative: true },
      { path: 'objects[p4].mass', distribution: { type: 'uniform', min: -0.15, max: 0.25 }, relative: true },
      { path: 'materials.chute.friction', distribution: { type: 'uniform', min: 0.15, max: 0.25 } },
    ],
  },
  metrics: {
    correct: { label: 'Parcels in the correct bin', expr: correct },
    wrong: { label: 'Parcels in the wrong bin', expr: wrong },
    rejected: { label: 'Parcels in the reject zone', expr: at('parcel', 'reject') },
    meanGap: { label: 'Mean distance to own bin', unit: 'm', expr: meanGap },
  },
  objectives: [
    { id: 'sorted', label: 'Sorting score (correct − wrong)', goal: 'maximize', weight: 3, expr: { op: 'sub', args: [correct, wrong] }, normalize: { worst: 0, best: 4 } },
    { id: 'delivered', label: 'Parcels delivered to a bin', goal: 'maximize', weight: 1, expr: { op: 'add', args: [correct, wrong] }, normalize: { worst: 0, best: 4 } },
    { id: 'gap', label: 'Mean distance to own bin', unit: 'm', goal: 'minimize', weight: 0.5, expr: meanGap, normalize: { worst: 2.0, best: 0 } },
  ],
  success: { op: 'ge', args: [correct, 4] },
  penalties: [],
  disqualify: [
    {
      id: 'parcel-lost', label: 'A parcel left the world',
      when: { op: 'tagAny', tag: 'parcel', args: [{ op: 'or', args: [{ op: 'lt', args: [{ op: 'posY', ref: '$item' }, -1] }, { op: 'gt', args: [{ op: 'posX', ref: '$item' }, 5.5] }] }] },
    },
    { id: 'machine-lost', label: 'Machine left the world', when: machineOutside(-4.5, 5.5, -1, 5.5) },
  ],
  difficultyLevels: [
    { id: 'close-weights', label: 'Closer masses (light parcels 1.5 kg)', patch: { objects: parcels(1.5) } },
  ],
  reference: {
    baselineFitness: 0.278,
    targetFitness: 1.0,
    notes:
      'Redesigned 2026-12-10: gentle 20-degree chute (parcel friction 0.3), a 1 m gap over the heavy bin, a run-out ramp to the light bin, fixed release order with +-0.4 s jitter, mass and friction variations, pre-load allowed. Doing nothing (all heavy bin, 0.278) and a rigid bridge (all light bin, 0.272) both sort 2 right / 2 wrong. Reference (references.test.ts): a 0.97 m plate pivoted at the chute end, held against its stop by a torsional spring (k 10, pre-load 1.3 rad): fitness 1.0 on all 5 variations and on close-weights. challenge-lab 20 gens x 32 seed 1: 0.387 -> 0.642 (3 correct, 1 wrong), no success.',
  },
};
