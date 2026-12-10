import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_JOINTS, AUTHOR, OPEN_LOOP, add, mul, sub, and, ge, lt, machineOutside, opp, pathLength } from '../automation/kit';

const CIRCLE = { type: 'circle', center: { x: 0, y: 0 }, radius: 0.12 };
const EIGHT = { type: 'lissajous', center: { x: 0, y: 0 }, ax: 0.15, ay: 0.08, a: 1, b: 2 };
const err = (path: object): Expr => opp('trackingError', { ref: 'machine', path });
const cov = (path: object, tolerance: number): Expr => opp('pathCoverage', { ref: 'machine', path, tolerance, bins: 32 });
/** Shape error plus an uncovered-fraction term, so a centre of mass parked on the curve is not "accurate". */
const accuracy = (path: object, scale: number): Expr => add(err(path), mul(scale, sub(1, cov(path, 0.03))));

/**
 * Shaking-force synthesis: the invention's own centre of mass is the "pen".
 * On a horizontal table (no gravity) the machine is anchored at the hub and
 * must move its masses so that its overall centre of mass traces a 0.12 m
 * circle around the hub (or, on the harder level, a figure-eight, which needs
 * two harmonics in a 1:2 ratio). Shape error is paired with coverage so a
 * centre of mass parked on the curve scores nothing on coverage.
 */
export const comTrace: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-com-trace',
  title: 'Harmonic Tracer',
  summary: 'Make the machine\'s own centre of mass trace a 0.12 m circle around its hub — accurately and all the way round.',
  description:
    'Seen from above (no gravity), your machine is pinned to a hub at the centre of the table. Its combined centre of mass is the pen: ' +
    'arrange cranks, counterweights and linkages so that the centre of mass traces a circle of radius 0.12 m centred on the hub. This is ' +
    'the inverse of machine balancing — the shaking force of a rotating mechanism is exactly the motion of its centre of mass. ' +
    'Scoring: a tracing error (mean distance of the centre of mass from the circle — trackingError, shape mode — plus 0.12 m times the fraction of the circle never visited) and the fraction of the circle visited ' +
    'within 3 cm (pathCoverage, 32 checkpoints), so parking on one point of the circle does not pay. The harder level asks for a ' +
    'figure-eight (Lissajous 1:2), which needs two harmonics — gears make that easy. Solved when the mean error is below 1.5 cm and 90 % ' +
    'of the curve is covered. Drifting off the table disqualifies.',
  category: 'precision',
  tags: ['trace', 'balancing', 'centre-of-mass', 'linkage', 'harmonics'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A white drawing table seen from above; a faint target circle around a steel hub, and a dot marking the machine\'s centre of mass.',
    camera: { center: { x: 0, y: 0 }, width: 3 },
    accent: '#d04a7a',
  },
  world: { bounds: { min: { x: -3, y: -3 }, max: { x: 3, y: 3 } }, gravity: { x: 0, y: 0 }, airDrag: 0.3 },
  materials: {},
  terrain: [],
  objects: [],
  joints: [],
  regions: [{ id: 'table', label: 'Table', role: 'info', shape: { type: 'box', width: 4, height: 4 }, pose: { x: 0, y: 0, angle: 0 } }],
  mounts: [
    { id: 'hub', label: 'Hub', on: 'ground', position: { x: 0, y: 0 }, allowedJoints: ['revolute', 'weld'], capacity: 3 },
    { id: 'aux', label: 'Auxiliary bearing', on: 'ground', position: { x: 0.45, y: 0 }, allowedJoints: ['revolute', 'weld'], capacity: 2 },
  ],
  build: {
    spawn: { x: 0, y: 0, angle: 0 },
    envelope: { min: { x: -0.8, y: -0.8 }, max: { x: 0.8, y: 0.8 } },
    allowedParts: ['beam', 'plate', 'wheel', 'gear', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: OPEN_LOOP,
    allowMotors: true,
    allowSensors: false,
    allowGears: true,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 20, maxMotors: 2, maxMotorTorque: 30, maxMotorSpeed: 8, maxPower: 150, maxSprings: 2 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 0.3 },
  events: [],
  variations: { count: 0, params: [] },
  metrics: {
    error: { label: 'Mean distance from the circle', unit: 'm', expr: err(CIRCLE) },
    worst: { label: 'Worst distance from the circle', unit: 'm', expr: opp('trackingError', { ref: 'machine', path: CIRCLE, metric: 'max' }) },
    coverage: { label: 'Circle covered', expr: cov(CIRCLE, 0.03) },
    travel: { label: 'Centre-of-mass travel', unit: 'm', expr: pathLength('machine') },
  },
  objectives: [
    { id: 'accuracy', label: 'Tracing error (mean distance + 0.12 m × uncovered fraction)', unit: 'm', goal: 'minimize', weight: 2, expr: accuracy(CIRCLE, 0.12), normalize: { worst: 0.2, best: 0.005 } },
    { id: 'coverage', label: 'Circle covered (±3 cm)', goal: 'maximize', weight: 2, expr: cov(CIRCLE, 0.03), normalize: { worst: 0, best: 1 } },
  ],
  success: and(lt(err(CIRCLE), 0.015), ge(cov(CIRCLE, 0.03), 0.9)),
  penalties: [],
  disqualify: [{ id: 'off-table', label: 'Machine drifted off the table', when: machineOutside(-2, -2, 2, 2) }],
  difficultyLevels: [
    {
      id: 'figure-eight', label: 'Figure-eight (Lissajous 1:2)', patch: {
        metrics: {
          error: null, worst: null, coverage: null,
          error8: { label: 'Mean distance from the figure-eight', unit: 'm', expr: err(EIGHT) },
          worst8: { label: 'Worst distance from the figure-eight', unit: 'm', expr: opp('trackingError', { ref: 'machine', path: EIGHT, metric: 'max' }) },
          coverage8: { label: 'Figure-eight covered', expr: cov(EIGHT, 0.03) },
        },
        objectives: [
          { id: 'accuracy', label: 'Tracing error (mean distance + 0.12 m × uncovered fraction)', unit: 'm', goal: 'minimize', weight: 2, expr: accuracy(EIGHT, 0.12), normalize: { worst: 0.2, best: 0.005 } },
          { id: 'coverage', label: 'Figure-eight covered (±3 cm)', goal: 'maximize', weight: 2, expr: cov(EIGHT, 0.03), normalize: { worst: 0, best: 1 } },
        ],
        success: and(lt(err(EIGHT), 0.015), ge(cov(EIGHT, 0.03), 0.9)),
      },
    },
  ],
  reference: {
    baselineFitness: 0.263,
    targetFitness: 0.489,
    notes:
      'Lab (nominal, 10 gens x 24): zero gravity, so the machine COM moves only through internal motion. Champions are two-body linkages on the hub with an oscillating motor; true circles need two phase-shifted oscillators.',
  },
};
