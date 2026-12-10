import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, abs, and, fractionWhere, ge, gt, iff, lt, machineOutside, meanOver, min, posY, rms, velX, velY, omega, add, mul, maxOver,
} from '../automation/kit';

const BOX = 'object:instrument';
const TABLE_TOP = 0.6;
const HIGH = TABLE_TOP + 0.3; // instrument must ride at least 0.3 m above the table
const raised: Expr = gt(posY(BOX), HIGH);
/** Vertical vibration of the instrument; counted as 0.3 m/s whenever it is not carried high. */
const VY: Expr = iff(raised, velY(BOX), 0.3);
/** Lateral + rocking vibration (rocking weighted by the 0.2 m half-width of the box). */
const VL: Expr = iff(raised, add(abs(velX(BOX)), mul(abs(omega(BOX)), 0.2)), 0.3);
const QUIET: Expr = and(raised, lt(abs(velY(BOX)), 0.03));

const table = (amplitude: number, frequency: number) => ({
  id: 'table', label: 'Shaker table', body: 'kinematic' as const, material: 'steel',
  shapes: [
    { type: 'box' as const, width: 2.4, height: 0.2 },
    { type: 'box' as const, width: 0.08, height: 0.2, offset: { x: -1.16, y: 0.2, angle: 0 } },
    { type: 'box' as const, width: 0.08, height: 0.2, offset: { x: 1.16, y: 0.2, angle: 0 } },
  ],
  pose: { x: 0, y: TABLE_TOP - 0.1, angle: 0 },
  // slightly inclined shake axis: mostly vertical, some lateral excitation
  motion: { type: 'oscillate' as const, axis: { x: 0.28, y: 0.96 }, amplitude, frequency, phase: 0 },
});

/**
 * Vibration isolation. A shaker table vibrates at 5 Hz / 6 mm (peak velocity
 * ≈0.19 m/s). The machine stands on it and must carry a 3 kg instrument at
 * least 0.3 m above the table while transmitting as little of the vibration
 * as possible. A rigid stand copies the table motion (RMS ≈0.13 m/s), so the
 * winning designs are soft spring/damper suspensions tuned well below the
 * excitation frequency, pendulum hangers, or active cancellation.
 */
export const isolation: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-vibration-isolation',
  title: 'Vibration Isolation Mount',
  summary: 'Carry a sensitive instrument on a shaking table and keep its vibration below a sixth of the table\'s.',
  description:
    'A shaker table vibrates at about 5 Hz with a 6 mm amplitude along a slightly inclined axis (peak velocity about 0.19 m/s). ' +
    'Your machine stands on the table (no anchors) and must catch the 3 kg instrument lowered onto it, carry it at least 0.3 m above ' +
    'the table top and isolate it from the vibration. Scoring: RMS vertical velocity of the instrument, RMS lateral + rocking velocity, ' +
    'the fraction of time it is high and quiet (|vertical velocity| below 3 cm/s), and its mean height (up to 0.5 m above the table). ' +
    'Whenever the instrument is not carried high its vibration counts as 0.3 m/s, so dropping it onto the table never pays. A rigid ' +
    'stand transmits everything; an isolator must have a natural frequency well below 5 Hz (a soft spring with a little damping, or a ' +
    'pendulum hanger); springs are soft mounts (up to 1000 N/m or N·m/rad). The first 3 s (catching the instrument and letting the suspension settle under its weight) are not scored. ' +
    'Solved when the vertical RMS is below 0.02 m/s (≈15 % transmissibility) and the instrument stays high 98 % of the time; the "precise" ' +
    'level asks for 0.012 m/s. ' +
    'The instrument falling off the table or the machine leaving the table disqualifies.',
  category: 'precision',
  tags: ['vibration', 'isolation', 'springs', 'damping', 'disturbance-rejection'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A steel shaker table buzzing on a concrete floor; a grey instrument case rides on the machine above it.',
    camera: { center: { x: 0, y: 0.9 }, width: 4 },
    accent: '#16a085',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 4, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: MAT.ground, steel: { ...MAT.steel, friction: 0.8 },
    instrument: { friction: 0.7, restitution: 0.05, density: 500, color: '#7f8c8d' },
  },
  terrain: [{ id: 'floor', shape: { type: 'box', width: 8, height: 1 }, pose: { x: 0, y: -0.5, angle: 0 }, material: 'ground' }],
  objects: [
    table(0.006, 5),
    { id: 'instrument', label: 'Instrument (3 kg)', body: 'dynamic', material: 'instrument', mass: 3, shapes: [{ type: 'box', width: 0.4, height: 0.15 }], pose: { x: 0, y: 1.75, angle: 0 }, tags: ['payload'] },
  ],
  joints: [],
  regions: [],
  mounts: [],
  build: {
    spawn: { x: 0, y: 1.0, angle: 0 },
    envelope: { min: { x: -1.0, y: TABLE_TOP + 0.02 }, max: { x: 1.0, y: 1.6 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 25, maxMotors: 2, maxMotorTorque: 60, maxMotorSpeed: 8, maxPower: 200, maxSprings: 6, maxSpringStiffness: 1000 },
  },
  simulation: { duration: 10, timestep: 1 / 240, settleTime: 3.0 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[table].motion.frequency', distribution: { type: 'uniform', min: 4, max: 7 } },
      { path: 'objects[table].motion.amplitude', distribution: { type: 'uniform', min: 0.004, max: 0.008 } },
      { path: 'objects[instrument].mass', distribution: { type: 'uniform', min: 2, max: 4.5 } },
      { path: 'objects[instrument].pose.x', distribution: { type: 'uniform', min: -0.1, max: 0.1 }, relative: true },
    ],
  },
  metrics: {
    rmsVertical: { label: 'RMS vertical velocity (0.3 when not held high)', unit: 'm/s', expr: rms(VY) },
    rmsLateral: { label: 'RMS lateral + rocking velocity', unit: 'm/s', expr: rms(VL) },
    quiet: { label: 'Fraction of time high and quiet', expr: fractionWhere(QUIET) },
    held: { label: 'Fraction of time held high', expr: fractionWhere(raised) },
    peakVertical: { label: 'Peak vertical speed', unit: 'm/s', expr: maxOver(abs(velY(BOX))) },
  },
  objectives: [
    { id: 'vertical', label: 'RMS vertical velocity', unit: 'm/s', goal: 'minimize', weight: 3, expr: rms(VY), normalize: { worst: 0.14, best: 0.005 } },
    { id: 'lateral', label: 'RMS lateral + rocking velocity', unit: 'm/s', goal: 'minimize', weight: 1, expr: rms(VL), normalize: { worst: 0.1, best: 0.005 } },
    { id: 'quiet', label: 'Fraction of time high and quiet', goal: 'maximize', weight: 1, expr: fractionWhere(QUIET), normalize: { worst: 0.1, best: 0.95 } },
    { id: 'height', label: 'Mean instrument height (capped)', unit: 'm', goal: 'maximize', weight: 0.5, expr: meanOver(min(posY(BOX), TABLE_TOP + 0.5)), normalize: { worst: TABLE_TOP + 0.1, best: TABLE_TOP + 0.5 } },
  ],
  success: and(lt(rms(VY), 0.02), ge(fractionWhere(raised), 0.98)),
  penalties: [],
  disqualify: [
    { id: 'instrument-dropped', label: 'Instrument fell off the table', when: lt(posY(BOX), TABLE_TOP - 0.2) },
    { id: 'machine-lost', label: 'Machine fell off the table', when: machineOutside(-2, TABLE_TOP - 0.3, 2, 4.5) },
  ],
  difficultyLevels: [
    { id: 'precise', label: 'Precision isolation (vertical RMS < 0.012 m/s)', patch: { success: and(lt(rms(VY), 0.012), ge(fractionWhere(raised), 0.98)) } },
    { id: 'low-rumble', label: 'Low rumble (2.5 Hz, 15 mm)', patch: { objects: [table(0.015, 2.5), { id: 'instrument', label: 'Instrument (3 kg)', body: 'dynamic', material: 'instrument', mass: 3, shapes: [{ type: 'box', width: 0.4, height: 0.15 }], pose: { x: 0, y: 1.75, angle: 0 }, tags: ['payload'] }] } },
  ],
  reference: {
    baselineFitness: 0.22,
    targetFitness: 0.9,
    notes:
      "Lab (GA pop 32, seed 1, 20 gens): with stiff springs allowed and a 1 s settle the champion was a single wheel (rigid, 0.220 -> 0.308). Now springs are capped at 1000 N/m and the first 3 s (catching the instrument, sag transient) are unscored: 0.220 -> 0.633 (sprung slider linkage, vertical RMS 0.035 m/s). Default success is 0.02 m/s (0.012 kept as the 'precise' level). Hand-built reference (reference.test.ts): a guided 70 N/m deck, solved at 0.9.",
  },
};
