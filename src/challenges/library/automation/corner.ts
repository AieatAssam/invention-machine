import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, and, broken, distToRegion, heldFor, iff, inRegion, lt, machineOutside, maxOver, not, outside,
  posX, posY, speed, timeWhere, touching,
} from './kit';

const P = 'object:parcel';
const intact = not(broken(P));
const resting: Expr = and(inRegion(P, 'pad'), touching(P, 'terrain'), lt(speed(P), 0.15), intact);

/**
 * Along-then-down transfer. A fragile parcel sits on a 1.2 m loading ledge;
 * it must travel 0.6 m along the ledge, round the edge and down to a pad on
 * the lower floor. Dropping it more than ~20 cm cracks it, and a cracked
 * parcel scores nothing on the delivery objectives (zero-out-failures), so
 * shoving it off the edge is worthless: it must be lowered (ramp, chute,
 * lowering arm, elevator).
 */
export const corner: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-corner',
  title: 'Round the Corner',
  summary: 'Move a fragile parcel along a 1.2 m high ledge, round the edge and gently down onto a pad on the lower floor.',
  description:
    'A 3 kg parcel sits on a loading ledge 1.2 m above the shop floor, 0.6 m back from the edge. Build a machine on the lower floor that ' +
    'brings it along the ledge, round the corner and down onto the delivery pad beside the ledge. The parcel is fragile: an impact ' +
    'impulse above 6 N·s (a free drop of only ~20 cm) cracks it, and a cracked parcel scores nothing. Scoring: final distance of the ' +
    'parcel to the pad, and the time it rests intact on the pad (inside the pad zone, on the floor, nearly still). Solved when it ' +
    'rests on the pad intact for 2 continuous seconds. Losing the parcel or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['transport', 'corner', 'lowering', 'fragile', 'ramp'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A concrete loading ledge on the left with a cardboard parcel near its edge; the shop floor and a green delivery pad lie 1.2 m below on the right.',
    camera: { center: { x: 2.2, y: 1.2 }, width: 7 },
    accent: '#5aa05a',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 8, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, concrete: MAT.concrete, cargo: MAT.cargo },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 12, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'ledge', shape: { type: 'box', width: 4, height: 1.2 }, pose: { x: 0, y: 0.6, angle: 0 }, material: 'concrete', label: 'Loading ledge' },
    { id: 'back-wall', shape: { type: 'box', width: 0.2, height: 1.2 }, pose: { x: -1.9, y: 1.8, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    {
      id: 'parcel', label: 'Parcel (3 kg, fragile)', body: 'dynamic', material: 'cargo', mass: 3,
      shapes: [{ type: 'box', width: 0.3, height: 0.24 }], pose: { x: 1.4, y: 1.32, angle: 0 }, tags: ['cargo'],
      fragile: { maxImpulse: 6 },
    },
  ],
  joints: [],
  regions: [
    { id: 'pad', label: 'Delivery pad', role: 'target', shape: { type: 'box', width: 1.0, height: 0.4 }, pose: { x: 3.4, y: 0.2, angle: 0 } },
  ],
  mounts: [
    { id: 'ledge-edge', label: 'Pivot at the ledge edge', on: 'ground', position: { x: 2.1, y: 1.35 }, capacity: 2 },
    { id: 'gantry', label: 'Overhead pivot', on: 'ground', position: { x: 1.0, y: 2.3 }, capacity: 2 },
    { id: 'tower', label: 'Tower post', on: 'ground', position: { x: 2.9, y: 1.6 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 1.8, y: 1.9, angle: 0 },
    envelope: { min: { x: 0.5, y: 1.48 }, max: { x: 3.2, y: 2.7 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 40, maxMotors: 3, maxMotorTorque: 120, maxMotorSpeed: 5, maxPower: 400, maxSprings: 4 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'objects[parcel].mass', distribution: { type: 'uniform', min: 2.4, max: 3.8 } },
      { path: 'objects[parcel].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.15 }, relative: true },
      { path: 'materials.cargo.friction', distribution: { type: 'uniform', min: 0.45, max: 0.8 } },
    ],
  },
  metrics: {
    distance: { label: 'Parcel distance to pad', unit: 'm', expr: distToRegion(P, 'pad') },
    resting: { label: 'Time resting intact on the pad', unit: 's', expr: timeWhere(resting) },
    furthestX: { label: 'Furthest parcel x', unit: 'm', expr: maxOver(posX(P)) },
    finalY: { label: 'Final parcel height', unit: 'm', expr: posY(P) },
  },
  objectives: [
    {
      id: 'delivery', label: 'Final distance to the pad (cracked = worst)', unit: 'm', goal: 'minimize', weight: 2,
      expr: iff(intact, distToRegion(P, 'pad'), 2.4), normalize: { worst: 1.8, best: 0 },
    },
    { id: 'resting', label: 'Time resting intact on the pad', unit: 's', goal: 'maximize', weight: 2, expr: timeWhere(resting), normalize: { worst: 0, best: 8 } },
  ],
  success: heldFor(2, resting),
  penalties: [],
  disqualify: [
    { id: 'parcel-lost', label: 'Parcel left the cell', when: outside(P, -3.5, -1, 7.5, 5.5) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.5, -1, 7.5, 5.5) },
  ],
  difficultyLevels: [
    { id: 'deep-shelf', label: 'Parcel 1.4 m from the edge (deep shelf)', patch: { objects: [{ id: 'parcel', label: 'Parcel (3 kg, fragile)', body: 'dynamic', material: 'cargo', mass: 3, shapes: [{ type: 'box', width: 0.3, height: 0.24 }], pose: { x: 0.6, y: 1.32, angle: 0 }, tags: ['cargo'], fragile: { maxImpulse: 6 } }] } },
    { id: 'eggshell', label: 'Eggshell parcel (3 N·s)', patch: { objects: [{ id: 'parcel', label: 'Parcel (3 kg, very fragile)', body: 'dynamic', material: 'cargo', mass: 3, shapes: [{ type: 'box', width: 0.3, height: 0.24 }], pose: { x: 1.4, y: 1.32, angle: 0 }, tags: ['cargo'], fragile: { maxImpulse: 3 } }] } },
  ],
  reference: {
    baselineFitness: 0.011,
    targetFitness: 0.124,
    notes:
      'Lab (nominal, 10 gens x 24): delivery is zeroed if the parcel cracks, so champions are slow pushers/levers that nudge the parcel off the ledge rather than flinging it; resting on the pad was not reached in short runs. ' +
      'Hand-built reference (automation/reference.test.ts, fitness 0.99): a 45° wedge slide dropped beside the ledge with a hinged run-out flap, plus a slow gantry pusher. The 6 N·s limit leaves little margin: neighbouring frictions / hinge heights make the parcel tumble and crack. Reworked after the contact tightening (PHYSICS.md §9): the flap now lies flush with the slide (it used to stand 16 mm proud, a lip the parcel squashed through under the old softer contacts) and the wedge friction is 0.8; all five variations solved (0.94-1.0).',
  },
};
