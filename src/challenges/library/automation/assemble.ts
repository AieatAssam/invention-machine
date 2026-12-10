import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, and, angle, angleErr, dist, heldFor, inRegion, lt, machineOutside, min, outside, speed,
  timeWhere,
} from './kit';

const PEG = 'object:peg';
/** Angular error from vertical (a symmetric peg: period π). */
const TILT = angleErr(angle(PEG), Math.PI / 2, Math.PI);
const POS_ERR = dist(PEG, 'region:seat');
const seated: Expr = and(inRegion(PEG, 'seat'), lt(TILT, 0.12), lt(speed(PEG), 0.1));

/**
 * Peg-in-hole assembly. A 0.5 m peg lies on the bench; the socket is a
 * chamfered hole 0.17 m wide (2.5 cm clearance) 1.3 m away. The peg must be
 * stood up and inserted. Scored on the FINAL pose error (position of the peg
 * centre vs the seated position, and tilt from vertical) and time seated; the
 * tilt objective only counts while the peg is near the socket, so standing it
 * up anywhere else earns nothing.
 */
export const assemble: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-peg-in-hole',
  title: 'Peg in Hole',
  summary: 'Pick up a 0.5 m peg lying on the bench, stand it upright and insert it into a socket with 2.5 cm clearance.',
  description:
    'A 1 kg steel peg (0.12 × 0.5 m) lies flat on the assembly bench. 1.3 m to its right a socket fixture has a vertical hole 0.17 m ' +
    'wide and 0.3 m deep with chamfered lips. Build a machine that stands the peg upright and inserts it fully into the hole. ' +
    'Scoring uses the final relative pose: distance from the peg centre to its seated position, tilt from vertical (counted only when ' +
    'the peg is within 0.4 m of the seat), and the time the peg rests seated (inside the seat, tilt below 7°, still). Solved when the ' +
    'peg stays seated for 2 continuous seconds. Losing the peg or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['assembly', 'insertion', 'peg-in-hole', 'pose', 'manipulation'],
  difficulty: 4,
  ...AUTHOR,
  visual: {
    description: 'A steel peg lies on a grey bench; to the right a dark fixture block has a narrow chamfered hole waiting for it.',
    camera: { center: { x: 2.2, y: 1.0 }, width: 6 },
    accent: '#8d99a6',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 7, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: MAT.steel, fixture: { friction: 0.3, restitution: 0.05, density: 7800, color: '#3b3f46' } },
  terrain: [
    { id: 'bench', shape: { type: 'box', width: 10, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'post-l', shape: { type: 'box', width: 0.3, height: 0.3 }, pose: { x: 2.765, y: 0.15, angle: 0 }, material: 'fixture' },
    { id: 'post-r', shape: { type: 'box', width: 0.3, height: 0.3 }, pose: { x: 3.235, y: 0.15, angle: 0 }, material: 'fixture' },
    { id: 'chamfer-l', shape: { type: 'polygon', vertices: [{ x: 2.615, y: 0.3 }, { x: 2.915, y: 0.3 }, { x: 2.615, y: 0.42 }] }, material: 'fixture' },
    { id: 'chamfer-r', shape: { type: 'polygon', vertices: [{ x: 3.085, y: 0.3 }, { x: 3.385, y: 0.3 }, { x: 3.385, y: 0.42 }] }, material: 'fixture' },
  ],
  objects: [
    {
      id: 'peg', label: 'Peg (1 kg)', body: 'dynamic', material: 'steel', mass: 1,
      shapes: [{ type: 'box', width: 0.5, height: 0.12 }], pose: { x: 1.7, y: 0.06, angle: 0 }, tags: ['part'],
    },
  ],
  joints: [],
  regions: [
    { id: 'seat', label: 'Seated position', role: 'target', shape: { type: 'box', width: 0.17, height: 0.1 }, pose: { x: 3.0, y: 0.25, angle: 0 } },
    { id: 'near', label: 'Socket approach', role: 'info', shape: { type: 'circle', radius: 0.4 }, pose: { x: 3.0, y: 0.25, angle: 0 } },
  ],
  mounts: [
    { id: 'over-peg', label: 'Pivot above the peg', on: 'ground', position: { x: 1.7, y: 1.1 }, capacity: 2 },
    { id: 'over-socket', label: 'Pivot above the socket', on: 'ground', position: { x: 3.0, y: 1.3 }, capacity: 2 },
    { id: 'low-post', label: 'Low post', on: 'ground', position: { x: 2.35, y: 0.55 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 2.3, y: 1.3, angle: 0 },
    envelope: { min: { x: 0.8, y: 0.45 }, max: { x: 3.8, y: 2.4 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 14, maxJoints: 18, maxMass: 40, maxMotors: 4, maxMotorTorque: 80, maxMotorSpeed: 5, maxPower: 400, maxSprings: 4 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[peg].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.15 }, relative: true },
      { path: 'objects[peg].mass', distribution: { type: 'uniform', min: 0.7, max: 1.5 } },
      { path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.25, max: 0.55 } },
    ],
  },
  metrics: {
    posErr: { label: 'Peg centre to seat', unit: 'm', expr: POS_ERR },
    tilt: { label: 'Peg tilt from vertical', unit: 'rad', expr: TILT },
    seated: { label: 'Time seated', unit: 's', expr: timeWhere(seated) },
  },
  objectives: [
    { id: 'position', label: 'Final peg position error', unit: 'm', goal: 'minimize', weight: 2, expr: min(POS_ERR, 1.4), normalize: { worst: 1.32, best: 0 } },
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
    { id: 'tight', label: 'Tight fit (1 cm clearance)', patch: { terrain: [
      { id: 'bench', shape: { type: 'box', width: 10, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
      { id: 'post-l', shape: { type: 'box', width: 0.3, height: 0.3 }, pose: { x: 2.78, y: 0.15, angle: 0 }, material: 'fixture' },
      { id: 'post-r', shape: { type: 'box', width: 0.3, height: 0.3 }, pose: { x: 3.22, y: 0.15, angle: 0 }, material: 'fixture' },
      { id: 'chamfer-l', shape: { type: 'polygon', vertices: [{ x: 2.63, y: 0.3 }, { x: 2.93, y: 0.3 }, { x: 2.63, y: 0.42 }] }, material: 'fixture' },
      { id: 'chamfer-r', shape: { type: 'polygon', vertices: [{ x: 3.07, y: 0.3 }, { x: 3.37, y: 0.3 }, { x: 3.37, y: 0.42 }] }, material: 'fixture' },
    ] } },
  ],
  reference: {
    baselineFitness: 0.199,
    targetFitness: 0.266,
    notes:
      'Lab (nominal): gen-0 best 0.199 (a heavy random machine shoving the peg toward the socket), 10 gens x 24 also about 0.199, 30 gens x 40 reached 0.266 (peg 0.44 m from the seat, lying flat). Seating it upright needs a guided vertical stroke (prismatic joint with a motor) over the chamfer and was not found.',
  },
};
