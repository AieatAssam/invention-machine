import type { ChallengeSpec, Expr, TerrainSpec } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, and, angle, angleErr, dist, heldFor, inRegion, lt, machineOutside, min, outside, speed,
  timeWhere,
} from './kit';

const PEG = 'object:peg';
const HOLE_X = 3.0; // socket centre
const DEPTH = 0.3; // hole depth below the bench top
const CH = 0.12; // chamfer: 12 cm wide, 8 cm deep on each side
/** Angular error from vertical (a symmetric peg: period π). */
const TILT = angleErr(angle(PEG), Math.PI / 2, Math.PI);
const POS_ERR = dist(PEG, 'region:seat');
const seated: Expr = and(inRegion(PEG, 'seat'), lt(TILT, 0.2), lt(speed(PEG), 0.1));

/** Bench with a socket hole of the given width, chamfered lips; the bench top is y = 0. */
const TERRAIN = (width: number): TerrainSpec[] => {
  const l = HOLE_X - width / 2, r = HOLE_X + width / 2;
  return [
    { id: 'bench', label: 'Bench', shape: { type: 'box', width: 4.5, height: 1 }, pose: { x: -2 + 4.5 / 2, y: -0.5, angle: 0 }, material: 'ground' },
    {
      id: 'socket-l', label: 'Socket fixture', material: 'fixture',
      shape: { type: 'polygon', vertices: [{ x: 2.5, y: -1 }, { x: l, y: -1 }, { x: l, y: -0.08 }, { x: l - CH, y: 0 }, { x: 2.5, y: 0 }] },
    },
    {
      id: 'socket-r', material: 'fixture',
      shape: { type: 'polygon', vertices: [{ x: r, y: -1 }, { x: 6, y: -1 }, { x: 6, y: 0 }, { x: r + CH, y: 0 }, { x: r, y: -0.08 }] },
    },
    { id: 'hole-floor', shape: { type: 'box', width: width, height: 1 - DEPTH }, pose: { x: HOLE_X, y: -1 + (1 - DEPTH) / 2, angle: 0 }, material: 'fixture' },
  ];
};

/**
 * Peg-in-hole assembly. A 0.5 m peg stands upright on the bench, 1.1 m from a
 * socket: a vertical hole 0.17 m wide (2.5 cm clearance each side) and 0.3 m
 * deep sunk into the bench, with 45°-ish chamfered lips. The machine must move
 * the peg along the bench without toppling it and guide it down into the hole,
 * fully seated and upright. Scored on the FINAL pose error (peg centre vs the
 * seated position, tilt from vertical while near the socket) and time seated.
 */
export const assemble: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-peg-in-hole',
  title: 'Peg in Hole',
  summary: 'Slide a standing 0.5 m peg along the bench without toppling it and guide it down into a chamfered socket with 2.5 cm clearance.',
  description:
    'A 1 kg steel peg (0.12 × 0.5 m) stands upright on the assembly bench. 1.1 m to its right a socket is sunk into the bench: a ' +
    'vertical hole 0.17 m wide and 0.3 m deep whose lips are chamfered (12 cm wide, 8 cm deep). Build a machine that carries or pushes ' +
    'the peg to the socket without toppling it — a tall peg pushed high tips over, one pushed low slides — and guides it down the ' +
    'chamfer into the hole until it is fully seated and upright. A mount at the foot of the peg and one above its path are provided. ' +
    'Scoring uses the final relative pose: distance from the peg centre to its seated position, tilt from vertical (counted only when ' +
    'the peg is within 0.4 m of the seat), and the time the peg rests seated (inside the seat, tilt below 11°, still). Solved when the ' +
    'peg stays seated for 2 continuous seconds. Losing the peg or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['assembly', 'insertion', 'peg-in-hole', 'pose', 'manipulation'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A steel peg stands on a grey bench; to the right a dark socket fixture with a chamfered hole is sunk into the bench.',
    camera: { center: { x: 2.3, y: 0.3 }, width: 4.5 },
    accent: '#8d99a6',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 7, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: MAT.steel, fixture: { friction: 0.3, restitution: 0.05, density: 7800, color: '#3b3f46' } },
  terrain: TERRAIN(0.17),
  objects: [
    {
      id: 'peg', label: 'Peg (1 kg)', body: 'dynamic', material: 'steel', mass: 1,
      shapes: [{ type: 'box', width: 0.12, height: 0.5 }], pose: { x: 1.9, y: 0.25, angle: 0 }, tags: ['part'],
    },
  ],
  joints: [],
  regions: [
    { id: 'seat', label: 'Seated position', role: 'target', shape: { type: 'box', width: 0.17, height: 0.1 }, pose: { x: HOLE_X, y: 0.25 - DEPTH, angle: 0 } },
    { id: 'near', label: 'Socket approach', role: 'info', shape: { type: 'circle', radius: 0.4 }, pose: { x: HOLE_X, y: 0.25 - DEPTH, angle: 0 } },
  ],
  mounts: [
    { id: 'pusher', label: 'Mount at the foot of the peg (bench level)', on: 'ground', position: { x: 1.62, y: 0.06 }, capacity: 2 },
    { id: 'overhead', label: 'Pivot above the path', on: 'ground', position: { x: 2.3, y: 1.1 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 2.0, y: 0.6, angle: 0 },
    envelope: { min: { x: 0.9, y: 0 }, max: { x: 2.8, y: 1.3 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 14, maxJoints: 18, maxMass: 40, maxMotors: 4, maxMotorTorque: 80, maxMotorSpeed: 5, maxPower: 400, maxSprings: 4 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[peg].pose.x', distribution: { type: 'uniform', min: -0.1, max: 0.1 }, relative: true },
      { path: 'objects[peg].mass', distribution: { type: 'uniform', min: 0.7, max: 1.5 } },
      { path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.3, max: 0.5 } },
    ],
  },
  metrics: {
    posErr: { label: 'Peg centre to seat', unit: 'm', expr: POS_ERR },
    tilt: { label: 'Peg tilt from vertical', unit: 'rad', expr: TILT },
    seated: { label: 'Time seated', unit: 's', expr: timeWhere(seated) },
  },
  objectives: [
    { id: 'position', label: 'Final peg position error', unit: 'm', goal: 'minimize', weight: 2, expr: min(POS_ERR, 1.4), normalize: { worst: 1.15, best: 0 } },
    {
      id: 'tilt', label: 'Final tilt near the socket', unit: 'rad', goal: 'minimize', weight: 1,
      expr: { op: 'if', args: [inRegion(PEG, 'near'), TILT, 1.6] }, normalize: { worst: 1.57, best: 0 },
    },
    { id: 'seated', label: 'Time seated', unit: 's', goal: 'maximize', weight: 2, expr: timeWhere(seated), normalize: { worst: 0, best: 6 } },
  ],
  success: heldFor(2, seated),
  penalties: [],
  disqualify: [
    { id: 'peg-lost', label: 'Peg left the cell', when: outside(PEG, -2.5, -1, 6.5, 5.5) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1, 6.5, 5.5) },
  ],
  difficultyLevels: [
    { id: 'tight', label: 'Tight fit (1 cm clearance)', patch: { terrain: TERRAIN(0.14) } },
  ],
  reference: {
    baselineFitness: 0,
    targetFitness: 0.9,
    notes:
      'Redesigned (v2): v1 laid the peg flat 1.3 m from a socket standing on the bench with the envelope (min y 0.45) above the peg, so it had to be picked up and stood upright first (GA 0.12-0.27, no reference). Now the peg stands upright and the socket is sunk into the bench: the task is a guided slide-and-drop insertion. Hand-built reference (reference.test.ts): a tall pusher plate on a slow position-servo slider from the low mount keeps the peg upright while sliding it over the chamfer; it drops into the hole.',
  },
};
