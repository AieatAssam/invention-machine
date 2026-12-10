import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, abs, add, and, angleErr, clamp, div, eq, fractionWhere, ge, jointPos, lt, machineOutside, max, maxOver, min, mod, mul, omega, rms, sub, time,
} from '../automation/kit';

const Q: Expr = jointPos('turret-axle');
const STEP = Math.PI / 2;
const STATIONS = 8;
const PERIOD = 1.5;
const floorOf = (e: Expr): Expr => sub(e, mod(e, 1));
/** Stations indexed so far (either direction): |q| rounded to the nearest quarter turn. */
const STEPS: Expr = floorOf(div(add(abs(Q), STEP / 2), STEP));
/** Stations due by now: one every 1.5 s starting at t = 1 s, eight in total. */
const DUE: Expr = clamp(add(floorOf(div(sub(time, 1), PERIOD)), 1), 0, STATIONS);
const LAG: Expr = abs(sub(DUE, STEPS));
/** Locked on a station: within 0.03 rad of a quarter turn and (nearly) at rest. */
const LOCKED: Expr = and(lt(angleErr(Q, 0, STEP), 0.03), lt(abs(omega('object:turret')), 0.1));
const ON_STATION: Expr = and(LOCKED, eq(LAG, 0, 0.1));

const turret = (mass: number) => ({
  id: 'turret', label: `Index turret (${mass} kg)`, body: 'dynamic' as const, material: 'steel', mass,
  shapes: [
    { type: 'circle' as const, radius: 0.3 },
    ...Array.from({ length: 4 }, (_, k) => ({ type: 'circle' as const, radius: 0.05, offset: { x: 0.36 * Math.cos(k * STEP + STEP / 2), y: 0.36 * Math.sin(k * STEP + STEP / 2) } })),
  ],
  pose: { x: 1.1, y: 0.8, angle: 0 },
});
const axle = (coulomb: number) => ({
  id: 'turret-axle', kind: 'revolute' as const, a: 'ground', b: 'turret', anchorA: { x: 1.1, y: 0.8 }, anchorB: { x: 0, y: 0 }, load: { coulomb, viscous: 0.5 },
});

/**
 * Intermittent motion. A four-peg index turret must be stepped a quarter turn
 * every 1.5 s and lie still, exactly on station, in between — what a Geneva
 * drive or a ratchet-and-pawl does. Scoring is identity-free and resists the
 * two obvious shortcuts: a turret left alone falls behind schedule (rms lag),
 * and one spun at the average rate never dwells on a station.
 */
export const indexing: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-indexing',
  title: 'Index Turret (Geneva Drive)',
  summary: 'Step a heavy turret exactly a quarter turn every 1.5 s and hold it still on each station in between.',
  description:
    'A 6 kg turret with four pegs sits on a stiff axle (about 2 N·m of friction). An assembly line needs it indexed one station (90°) every 1.5 s, ' +
    'starting at t = 1 s, eight stations in all, and parked exactly on station between moves so tools can work on it. ' +
    'Build the drive on the left: a crank that engages one peg per revolution (a Geneva or star-wheel drive), a ratchet, or a sensed stop. ' +
    'Scoring: RMS schedule lag (stations behind or ahead of the schedule), the fraction of time the turret is locked on the correct station ' +
    '(within 0.03 rad of a quarter turn and turning slower than 0.1 rad/s), and the number of stations reached. Either direction counts. ' +
    'Solved when RMS lag is below 0.6 stations, the turret is locked on station at least 45 % of the time and all eight stations are done at the end.',
  category: 'precision',
  tags: ['intermittent-motion', 'geneva', 'indexing', 'timing', 'mechanism'],
  difficulty: 4,
  ...AUTHOR,
  visual: {
    description: 'A steel turret with four round pegs on a ground axle; red station marks every 90°.',
    camera: { center: { x: 0.7, y: 0.9 }, width: 3.6 },
    accent: '#c0392b',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 4, y: 4 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: { ...MAT.steel, friction: 0.6 } },
  terrain: [{ id: 'floor', shape: { type: 'box', width: 7, height: 1 }, pose: { x: 0.5, y: -0.5, angle: 0 }, material: 'ground' }],
  objects: [turret(6)],
  joints: [axle(2)],
  regions: [],
  mounts: [
    { id: 'drive', label: 'Drive shaft', on: 'ground', position: { x: 0.55, y: 0.8 }, capacity: 2 },
    { id: 'base', label: 'Base', on: 'ground', position: { x: 0.3, y: 0.2 }, capacity: 2 },
    { id: 'upper', label: 'Upper bracket', on: 'ground', position: { x: 0.7, y: 1.45 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 0.4, y: 0.8, angle: 0 },
    envelope: { min: { x: -0.4, y: 0.05 }, max: { x: 0.78, y: 1.7 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight', 'cam'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 25, maxMotors: 2, maxMotorTorque: 60, maxMotorSpeed: 8, maxPower: 200, maxSprings: 4 },
  },
  simulation: { duration: 13, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'joints[turret-axle].load.coulomb', distribution: { type: 'uniform', min: 1.2, max: 3.5 } },
      { path: 'objects[turret].mass', distribution: { type: 'uniform', min: 4, max: 9 } },
    ],
  },
  metrics: {
    rotation: { label: 'Turret rotation', unit: 'rad', expr: Q },
    stations: { label: 'Stations indexed', expr: STEPS },
    rmsLag: { label: 'RMS schedule lag', unit: 'stations', expr: rms(LAG) },
    onStation: { label: 'Fraction locked on the right station', expr: fractionWhere(ON_STATION) },
    peakSpeed: { label: 'Peak turret speed', unit: 'rad/s', expr: maxOver(abs(omega('object:turret'))) },
  },
  objectives: [
    { id: 'schedule', label: 'RMS schedule lag', unit: 'stations', goal: 'minimize', weight: 2, expr: rms(LAG), normalize: { worst: 4.5, best: 0.2 } },
    { id: 'dwell', label: 'Fraction locked on the right station', goal: 'maximize', weight: 2, expr: fractionWhere(ON_STATION), normalize: { worst: 0.08, best: 0.6 } },
    { id: 'travel', label: 'Turret travel (max over run, capped at 8 stations)', unit: 'rad', goal: 'maximize', weight: 0.5, expr: maxOver(min(abs(Q), STATIONS * STEP)), normalize: { worst: 0, best: STATIONS * STEP } },
  ],
  success: and(lt(rms(LAG), 0.6), ge(fractionWhere(ON_STATION), 0.45), eq(STEPS, STATIONS, 0.1)),
  penalties: [
    { id: 'overrun', label: 'Turret ran more than one station ahead', weight: 0.1, expr: max(0, sub(maxOver(sub(STEPS, DUE)), 1)) },
  ],
  disqualify: [{ id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1, 3.5, 3.5) }],
  difficultyLevels: [
    { id: 'heavy', label: 'Heavy turret (14 kg, 5 N·m)', patch: { objects: [turret(14)], joints: [axle(5)] } },
  ],
  reference: {
    baselineFitness: 0.061,
    targetFitness: 0.586,
    notes:
      'Lab (nominal): 10 gens x 24 reached 0.153; 30 gens x 40 reached 0.586 (RMS lag 0.52 stations, all 8 stations, but locked on station only 15 % of the time) with a motorised arm that kicks one peg per turn (a crude star-wheel drive). Dwelling exactly on station needs a well-timed single-peg engagement or a sensed stop. ' +
      'Hand-built reference (precision/reference.test.ts, fitness 0.91, 7 of 8 variations solved): a crank on the upper bracket kicks one peg ~50° per turn and a damped, gravity-loaded frictionless detent pad pressing on the two left pegs snaps the turret onto the next station.',
  },
};
