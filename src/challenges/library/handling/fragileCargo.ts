import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, broken, inRegion, machineOutside, not, obj, outside, pick, posX, slow } from './shared';

/** Progress toward the dock centre (overshooting counts against it), wiped out if the crate ever broke. */
const progress: Expr = {
  op: 'if',
  args: [broken('vase'), 0, { op: 'clamp', args: [{ op: 'sub', args: [4, { op: 'abs', args: [{ op: 'sub', args: [posX('vase'), 5.0] }] }] }, 0, 4] }],
};
const delivered = and(inRegion('vase', 'dock'), slow('vase', 0.05), not(broken('vase')));

/**
 * Move a fragile crate 4 m along a corridor without exceeding 18 m/s² of
 * acceleration (averaged over 3 physics steps) or a 4 N·s contact impulse.
 * Breaking it zeroes the progress objective and costs a heavy penalty; it
 * must also come to rest inside the dock — so the machine has to ramp its
 * speed up AND down smoothly.
 */
export const fragileCargo: ChallengeSpec = {
  formatVersion: 1,
  id: 'handling-fragile-cargo',
  title: 'Fragile Delivery',
  summary: 'Move a fragile crate 4 m into the dock without ever jolting it past 18 m/s².',
  description:
    'A 3 kg crate of glassware sits on the floor just ahead of the machine. Deliver it 4 m down the corridor into the ' +
    'dock and bring it to rest there. The crate breaks if its acceleration (averaged over three physics steps) ever ' +
    'exceeds 18 m/s², or a single contact delivers more than 4 N·s of impulse — so no ramming, no dropping, no sudden ' +
    'stops. A broken crate scores no progress and costs a heavy penalty. Scored on how close the unbroken crate ends to the dock ' +
    'centre (weight 2; overshooting counts against it), the time it rests in the dock (weight 3) how quickly it first arrives (weight 1), plus a small shaping term for reaching the crate. Leaving ' +
    'the corridor disqualifies. Solved when the unbroken crate rests in the dock for 1.5 continuous seconds.',
  category: 'handling',
  tags: ['fragile', 'smooth-motion', 'mobile', 'transport'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A long, smooth warehouse corridor; a crate stencilled with wine glasses sits near the start, a painted dock at the far end.',
    camera: { center: { x: 2.8, y: 1 }, width: 10 },
    accent: '#c05050',
  },
  world: { bounds: { min: { x: -7, y: -2 }, max: { x: 10, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'cargo']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 17, height: 1 }, pose: { x: 1.5, y: -0.5, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    {
      id: 'vase', label: 'Glassware crate (3 kg, fragile)', body: 'dynamic', material: 'cargo', mass: 3,
      shapes: [{ type: 'box', width: 0.4, height: 0.4 }], pose: { x: 1.0, y: 0.2, angle: 0 },
      tags: ['cargo'], fragile: { maxAcceleration: 18, maxImpulse: 4 }, color: '#e0e6ee',
    },
  ],
  joints: [],
  regions: [
    { id: 'dock', label: 'Dock', role: 'target', shape: { type: 'box', width: 1.0, height: 0.8 }, pose: { x: 5.0, y: 0.4, angle: 0 } },
  ],
  mounts: [],
  build: {
    spawn: { x: -0.4, y: 0.6, angle: 0 },
    envelope: { min: { x: -2.2, y: 0 }, max: { x: 0.72, y: 1.8 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 80, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 10, maxPower: 800 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 1 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[vase].mass', distribution: { type: 'uniform', min: 2, max: 4.5 } },
      { path: 'materials.cargo.friction', distribution: { type: 'uniform', min: 0.35, max: 0.8 } },
      { path: 'materials.concrete.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    advance: { label: 'Closeness to dock centre (4 − |x − 5|, unbroken)', unit: 'm', expr: progress },
    broken: { label: 'Crate broken', expr: { op: 'num', args: [broken('vase')] } },
    dockTime: { label: 'Time resting in dock', unit: 's', expr: { op: 'timeWhere', args: [delivered] } },
    arrival: { label: 'First rest in dock', unit: 's', expr: { op: 'firstTime', args: [delivered] } },
    peakSpeed: { label: 'Peak crate speed', unit: 'm/s', expr: { op: 'maxOver', args: [{ op: 'speed', ref: obj('vase') }] } },
  },
  objectives: [
    { id: 'advance', label: 'Closeness to dock centre (unbroken)', unit: 'm', goal: 'maximize', weight: 2, expr: progress, normalize: { worst: 0, best: 4 } },
    { id: 'docked', label: 'Time resting in dock', unit: 's', goal: 'maximize', weight: 3, expr: { op: 'timeWhere', args: [delivered] }, normalize: { worst: 0, best: 8 } },
    {
      id: 'approach', label: 'Machine reaches the crate (shaping)', unit: 'm', goal: 'maximize', weight: 0.25,
      expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'measure', name: 'maxX' }, 0.8] }] }, normalize: { worst: 0, best: 0.8 },
    },
    { id: 'arrival', label: 'Arrival time', unit: 's', goal: 'minimize', weight: 1, expr: { op: 'firstTime', args: [delivered] }, normalize: { worst: 16, best: 5 } },
  ],
  success: { op: 'heldFor', seconds: 1.5, args: [delivered] },
  penalties: [
    { id: 'broken', label: 'Crate broken', expr: { op: 'num', args: [broken('vase')] }, weight: 0.5 },
  ],
  disqualify: [
    { id: 'crate-lost', label: 'Crate left the corridor', when: outside('vase', -6.5, 9.5, -1, 4) },
    { id: 'machine-lost', label: 'Machine left the corridor', when: machineOutside(-6.8, 9.8, -1, 5) },
  ],
  difficultyLevels: [
    { id: 'eggshell', label: 'Eggshell (10 m/s², 2 N·s)', patch: { objects: [{ id: 'vase', label: 'Glassware crate (3 kg, very fragile)', body: 'dynamic', material: 'cargo', mass: 3, shapes: [{ type: 'box', width: 0.4, height: 0.4 }], pose: { x: 1.0, y: 0.2, angle: 0 }, tags: ['cargo'], fragile: { maxAcceleration: 10, maxImpulse: 2 }, color: '#e0e6ee' }] } },
  ],
  reference: {
    baselineFitness: 0.040,
    targetFitness: 0.410,
    notes: 'GA 20 gen × 32: a slow wheeled pusher moves the crate to within 5 cm of the dock centre without breaking it (peak speed 0.9 m/s) and rests there briefly at the end of the run.',
  },
};
