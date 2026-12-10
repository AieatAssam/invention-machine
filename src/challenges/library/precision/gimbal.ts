import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_JOINTS, AUTHOR, MAT, abs, and, angle, angleErr, fractionWhere, ge, gt, iff, lt, machineOutside, posY, rms, speed, ALL_CONTROLLERS, maxOver, meanOver, min,
} from '../automation/kit';

const TRAY = 'object:tray';
const HIGH = 0.85; // tray must ride at least 0.3 m above the deck surface
const raised: Expr = gt(posY(TRAY), HIGH);
/** Tilt of the tray, counted as 0.3 rad whenever it is not held up (so dropping it onto the deck never pays). */
const TILT: Expr = iff(raised, angleErr(angle(TRAY), 0, 2 * Math.PI), 0.3);

/**
 * Stabilise a payload on a moving platform. A ship's-deck rocks ±7° at
 * 0.5 Hz; the machine stands on the deck and must carry a tray 0.3 m or more
 * above it, keeping the tray level. Classic answers are a pendulous gimbal or
 * an actively levelled table with a tilt sensor. Tilt only counts while the
 * tray is held high, otherwise it is scored as 0.3 rad (worse than the deck).
 */
export const gimbal: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-level-platform',
  title: 'Ship\'s Gimbal',
  summary: 'Stand on a rocking deck and carry a tray at least 0.3 m above it, keeping the tray level to within a degree.',
  description:
    'A 2.6 m deck rocks about its centre (about ±7° at 0.5 Hz), driven by two cables from a crosshead. Your machine stands on the deck (no anchors) and must ' +
    'catch the 2 kg tray that is lowered onto it at the start, carry it at least 0.3 m above the deck surface and keep it LEVEL. ' +
    'Scoring: RMS tray tilt over the run (tilt counts as 0.3 rad whenever the tray is not held high), the fraction of time the tray is ' +
    'high and within 1° of level, and the mean tray height (up to 0.5 m above the deck). A rigid tower only copies the deck\'s rocking: use a pendulous ' +
    'gimbal, a counter-rotating linkage or an active levelling loop (tilt sensors allowed). Solved when the RMS tilt is below 0.02 rad. ' +
    'Dropping the tray off the deck or the machine falling off disqualifies.',
  category: 'precision',
  tags: ['stabilisation', 'gimbal', 'levelling', 'disturbance-rejection', 'sensors'],
  difficulty: 4,
  ...AUTHOR,
  visual: {
    description: 'A wooden ship\'s deck pivoted in the middle, rocked by a pushrod from below; a white tray rides on the machine above it.',
    camera: { center: { x: 0, y: 1.0 }, width: 5 },
    accent: '#2980b9',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 4, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, wood: { ...MAT.wood, friction: 0.9 }, steel: MAT.steel, tray: { friction: 0.8, restitution: 0.05, density: 300, color: '#ecf0f1' } },
  terrain: [{ id: 'floor', shape: { type: 'box', width: 8, height: 1 }, pose: { x: 0, y: -0.7, angle: 0 }, material: 'ground' }],
  objects: [
    {
      id: 'deck', label: 'Rocking deck', body: 'dynamic', material: 'wood', mass: 30,
      shapes: [
        { type: 'box', width: 2.6, height: 0.1 },
        { type: 'box', width: 0.08, height: 0.3, offset: { x: -1.27, y: 0.2, angle: 0 } },
        { type: 'box', width: 0.08, height: 0.3, offset: { x: 1.27, y: 0.2, angle: 0 } },
      ],
      pose: { x: 0, y: 0.5, angle: 0 },
    },
    {
      id: 'pusher', label: 'Pushrod crosshead', body: 'kinematic', material: 'steel', shapes: [{ type: 'box', width: 0.12, height: 0.12 }],
      pose: { x: 1.2, y: 0.0, angle: 0 }, motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.15, frequency: 0.5, phase: 0 }, collidesWithMachine: false,
    },
    {
      id: 'puller', label: 'Upper crosshead', body: 'kinematic', material: 'steel', shapes: [{ type: 'box', width: 0.12, height: 0.12 }],
      pose: { x: 1.2, y: 3.0, angle: 0 }, motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.15, frequency: 0.5, phase: 0 }, collidesWithMachine: false,
    },
    { id: 'tray', label: 'Tray (2 kg)', body: 'dynamic', material: 'tray', mass: 2, shapes: [{ type: 'box', width: 0.6, height: 0.05 }], pose: { x: 0, y: 1.75, angle: 0 }, tags: ['payload'] },
  ],
  joints: [
    { id: 'deck-pivot', kind: 'revolute', a: 'ground', b: 'deck', anchorA: { x: 0, y: 0.5 }, anchorB: { x: 0, y: 0 } },
    // Two taut cables (lower and upper crosshead moving together) rock the deck in both directions.
    { id: 'cable-low', kind: 'distance', a: 'pusher', b: 'deck', anchorA: { x: 0, y: 0 }, anchorB: { x: 1.2, y: -0.05 }, length: 0.45, rope: true },
    { id: 'cable-high', kind: 'distance', a: 'puller', b: 'deck', anchorA: { x: 0, y: 0 }, anchorB: { x: 1.2, y: 0.05 }, length: 2.45, rope: true },
  ],
  regions: [],
  mounts: [],
  build: {
    spawn: { x: 0, y: 1.0, angle: 0 },
    envelope: { min: { x: -0.9, y: 0.57 }, max: { x: 0.9, y: 1.65 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 25, maxMotors: 2, maxMotorTorque: 60, maxMotorSpeed: 6, maxPower: 200, maxSprings: 4 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 1.0 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[tray].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.15 }, relative: true },
      { path: 'objects[deck].mass', distribution: { type: 'uniform', min: 20, max: 45 } },
      { path: 'objects[tray].mass', distribution: { type: 'uniform', min: 1.2, max: 3.5 } },
    ],
  },
  metrics: {
    rmsTilt: { label: 'RMS tray tilt (0.3 rad when not held high)', unit: 'rad', expr: rms(TILT) },
    level: { label: 'Fraction of time high and within 1°', expr: fractionWhere(and(raised, lt(TILT, 0.0175))) },
    held: { label: 'Fraction of time held high', expr: fractionWhere(raised) },
    deckTilt: { label: 'Peak deck tilt', unit: 'rad', expr: maxOver(abs(angle('object:deck'))) },
    traySpeed: { label: 'Peak tray speed', unit: 'm/s', expr: maxOver(speed(TRAY)) },
  },
  objectives: [
    { id: 'tilt', label: 'RMS tray tilt', unit: 'rad', goal: 'minimize', weight: 3, expr: rms(TILT), normalize: { worst: 0.1, best: 0.005 } },
    { id: 'level', label: 'Fraction of time high and within 1°', goal: 'maximize', weight: 1, expr: fractionWhere(and(raised, lt(TILT, 0.0175))), normalize: { worst: 0, best: 0.95 } },
    { id: 'height', label: 'Mean tray height (capped at 1.05 m)', unit: 'm', goal: 'maximize', weight: 1, expr: meanOver(min(posY(TRAY), 1.05)), normalize: { worst: 0.58, best: 1.05 } },
  ],
  success: and(lt(rms(TILT), 0.02), ge(fractionWhere(raised), 0.98)),
  penalties: [],
  disqualify: [
    { id: 'tray-dropped', label: 'Tray fell off the deck', when: lt(posY(TRAY), 0.2) },
    { id: 'machine-lost', label: 'Machine fell off the deck', when: machineOutside(-3.5, 0.15, 3.5, 4.5) },
  ],
  difficultyLevels: [
    { id: 'storm', label: 'Storm (±12°, 0.8 Hz)', patch: { objects: [
      { id: 'deck', label: 'Rocking deck', body: 'dynamic', material: 'wood', mass: 30, shapes: [{ type: 'box', width: 2.6, height: 0.1 }, { type: 'box', width: 0.08, height: 0.3, offset: { x: -1.27, y: 0.2, angle: 0 } }, { type: 'box', width: 0.08, height: 0.3, offset: { x: 1.27, y: 0.2, angle: 0 } }], pose: { x: 0, y: 0.5, angle: 0 } },
      { id: 'pusher', label: 'Pushrod crosshead', body: 'kinematic', material: 'steel', shapes: [{ type: 'box', width: 0.12, height: 0.12 }], pose: { x: 1.2, y: 0.0, angle: 0 }, motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.25, frequency: 0.8, phase: 0 }, collidesWithMachine: false },
      { id: 'puller', label: 'Upper crosshead', body: 'kinematic', material: 'steel', shapes: [{ type: 'box', width: 0.12, height: 0.12 }], pose: { x: 1.2, y: 3.0, angle: 0 }, motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.25, frequency: 0.8, phase: 0 }, collidesWithMachine: false },
      { id: 'tray', label: 'Tray (2 kg)', body: 'dynamic', material: 'tray', mass: 2, shapes: [{ type: 'box', width: 0.6, height: 0.05 }], pose: { x: 0, y: 1.75, angle: 0 }, tags: ['payload'] },
    ] } },
  ],
  reference: {
    baselineFitness: 0.167,
    targetFitness: 0.259,
    notes:
      'Lab (nominal): a rigid tower copies the deck rocking (tilt RMS about 0.1 rad, scored 0). 10 gens x 24 reached 0.225; 30 gens x 40 reached 0.259 (tilt RMS 0.081 rad, level 10 % of the time) with a sprung slider and motorised pivots under the tray that partly cancel the rocking. A pendulous gimbal or an active levelling loop on a tilt sensor is the intended answer.',
  },
};
