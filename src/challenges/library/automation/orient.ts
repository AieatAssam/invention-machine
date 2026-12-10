import type { ChallengeSpec, Expr, ObjectSpec } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, and, angle, angleErr, ge, inRegion, lt, machineOutside, minOver, outside, speed, tagAny, tagCount,
  tagMean,
} from './kit';

const XS = [1.2, 2.0, 2.8];
/** A bolt: shaft along +x with the head at +x. Angle 0 = head pointing right. */
const bolts: ObjectSpec[] = XS.map((x, i) => ({
  id: `bolt${i + 1}`, label: `Bolt ${i + 1}`, body: 'dynamic', material: 'steel', mass: 0.6,
  shapes: [
    { type: 'box', width: 0.4, height: 0.08 },
    { type: 'box', width: 0.07, height: 0.2, offset: { x: 0.2, y: 0, angle: 0 } },
  ],
  pose: { x, y: 0.11, angle: Math.PI }, tags: ['bolt'], color: '#8d99a6',
}));

const ERR = (ref: string): Expr => angleErr(angle(ref), 0, 2 * Math.PI);
const oriented = and(inRegion('$item', 'tray'), lt(ERR('$item'), 0.35), lt(speed('$item'), 0.1));

/**
 * Orientation station (the job of a vibratory bowl feeder's tooling). Three
 * head-heavy bolts lie on the tray pointing the wrong way; every bolt must end
 * lying in the tray with its head to the RIGHT. Variations randomise each
 * bolt's starting direction, so a fixed sequence of flips does not
 * generalise: the tooling must flip wrong bolts and leave right ones alone.
 */
export const orient: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-orient',
  title: 'Bolt Orienter',
  summary: 'Three bolts lie in a tray pointing the wrong way; turn every bolt so its head points right, and keep it in the tray.',
  description:
    'Three 0.6 kg bolts (0.4 m shaft, heavy head) lie on the orientation tray with their heads pointing left. Downstream tooling ' +
    'needs every bolt head-right. Build a machine that turns each wrong bolt end-for-end (a flip-over of half a turn) and leaves it ' +
    'lying in the tray. In the robustness variations each bolt starts head-left or head-right at random, so bolts that are already ' +
    'right must not be disturbed. Scoring: number of bolts lying still in the tray with their head right (within 20°), plus the ' +
    'final mean heading error of all bolts, and (minor) the best mean heading reached at any moment, as gradients. Solved when all three bolts are oriented. Losing a bolt or the machine out of the ' +
    'cell disqualifies.',
  category: 'automation',
  tags: ['orientation', 'feeder', 'flipping', 'parts-handling'],
  difficulty: 4,
  ...AUTHOR,
  visual: {
    description: 'A long grey tray holding three steel bolts, all pointing left; the machine works above the tray.',
    camera: { center: { x: 2, y: 1.0 }, width: 6 },
    accent: '#8d99a6',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 7, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: MAT.steel },
  terrain: [
    { id: 'tray-floor', shape: { type: 'box', width: 10, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'tray-l', shape: { type: 'box', width: 0.08, height: 0.25 }, pose: { x: 0.36, y: 0.125, angle: 0 }, material: 'steel' },
    { id: 'tray-r', shape: { type: 'box', width: 0.08, height: 0.25 }, pose: { x: 3.64, y: 0.125, angle: 0 }, material: 'steel' },
  ],
  objects: bolts,
  joints: [],
  regions: [
    { id: 'tray', label: 'Orientation tray', role: 'target', shape: { type: 'box', width: 3.2, height: 0.5 }, pose: { x: 2, y: 0.25, angle: 0 } },
  ],
  mounts: [
    { id: 'pivot-1', label: 'Pivot over bolt 1', on: 'ground', position: { x: 1.2, y: 0.75 }, capacity: 2 },
    { id: 'pivot-2', label: 'Pivot over bolt 2', on: 'ground', position: { x: 2.0, y: 0.75 }, capacity: 2 },
    { id: 'pivot-3', label: 'Pivot over bolt 3', on: 'ground', position: { x: 2.8, y: 0.75 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 2, y: 1.2, angle: 0 },
    envelope: { min: { x: 0.5, y: 0.45 }, max: { x: 3.5, y: 2.3 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 14, maxJoints: 18, maxMass: 35, maxMotors: 4, maxMotorTorque: 60, maxMotorSpeed: 8, maxPower: 400, maxSprings: 4 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 6,
    params: [
      ...bolts.map((b) => ({ path: `objects[${b.id}].pose.angle`, distribution: { type: 'choice' as const, values: [0, Math.PI] } })),
      ...bolts.map((b) => ({ path: `objects[${b.id}].pose.x`, distribution: { type: 'uniform' as const, min: -0.12, max: 0.12 }, relative: true })),
    ],
  },
  metrics: {
    oriented: { label: 'Bolts oriented head-right', expr: tagCount('bolt', oriented) },
    meanErr: { label: 'Mean heading error', unit: 'rad', expr: tagMean('bolt', ERR('$item')) },
    inTray: { label: 'Bolts in the tray', expr: tagCount('bolt', inRegion('$item', 'tray')) },
  },
  objectives: [
    { id: 'oriented', label: 'Bolts oriented head-right', goal: 'maximize', weight: 3, expr: tagCount('bolt', oriented), normalize: { worst: 0, best: 3 } },
    { id: 'heading', label: 'Final mean heading error', unit: 'rad', goal: 'minimize', weight: 1, expr: tagMean('bolt', ERR('$item')), normalize: { worst: 3.0, best: 0.1 } },
    {
      id: 'turning', label: 'Best mean heading reached during the run', unit: 'rad', goal: 'minimize', weight: 0.5,
      expr: minOver(tagMean('bolt', ERR('$item'))), normalize: { worst: 3.0, best: 0.1 },
    },
  ],
  success: ge(tagCount('bolt', oriented), 3),
  penalties: [],
  disqualify: [
    { id: 'bolt-lost', label: 'A bolt left the cell', when: tagAny('bolt', outside('$item', -2.5, -1, 6.5, 5.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1, 6.5, 5.5) },
  ],
  reference: {
    baselineFitness: 0.002,
    targetFitness: 0.719,
    notes:
      'Lab (nominal): 10 gens x 24 reached 0.064; 30 gens x 40 reached 0.719 (2 of 3 bolts turned head-right) with a multi-link machine that uses two motorised sliders and a revolute flipper to tip each bolt over end-for-end. A tipping ramp or rotating cradle that handles all three bolts is the intended full solution.',
  },
};
