import type { ChallengeSpec, Expr, ObjectSpec, RegionSpec, TerrainSpec } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, and, angle, angleErr, ge, inRegion, lt, machineOutside, minOver, or, outside, speed, tagAny,
  tagCount, tagMean,
} from './kit';

/** Fence x positions (centre of each 6 cm fence post); one bay per fence, 1 m apart. */
const FENCES = [1.3, 2.3, 3.3];
const BL = 0.4; // blank length
const BT = 0.1; // blank thickness
/** Lever pivot of each bay: in the bench slot, one blank thickness (plus clearance) in front of the fence. */
const pivotX = (f: number) => f - 0.155;
/** A blank lies flat with its right end 7 cm short of the slot pivot. */
const blankX = (f: number) => pivotX(f) - 0.07 - BL / 2;

const blanks: ObjectSpec[] = FENCES.map((f, i) => ({
  id: `blank${i + 1}`, label: `Blank ${i + 1}`, body: 'dynamic', material: 'steel', mass: 0.6,
  shapes: [{ type: 'box', width: BL, height: BT }], pose: { x: blankX(f), y: BT / 2, angle: 0 }, tags: ['blank'], color: '#8d99a6',
}));

const terrain: TerrainSpec[] = [
  { id: 'bench', shape: { type: 'box', width: 10, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
  ...FENCES.map((f, i): TerrainSpec => (
    { id: `fence${i + 1}`, label: `Fence ${i + 1}`, shape: { type: 'box', width: 0.06, height: 0.5 }, pose: { x: f, y: 0.25, angle: 0 }, material: 'steel' }
  )),
];

/** Standing pocket in front of each fence: where an upright blank ends. */
const regions: RegionSpec[] = FENCES.map((f, i) => ({
  id: `stand${i + 1}`, label: `Standing pocket ${i + 1}`, role: 'target' as const,
  shape: { type: 'box' as const, width: 0.3, height: 0.3 }, pose: { x: f - 0.16, y: 0.2, angle: 0 },
}));

/** Tilt from upright (a symmetric blank: period π). 0 = standing, π/2 = lying flat. */
const ERR = (ref: string): Expr => angleErr(angle(ref), Math.PI / 2, Math.PI);
const inPocket = (ref: string): Expr => or(...FENCES.map((_, i) => inRegion(ref, `stand${i + 1}`)));
const standing = and(inPocket('$item'), lt(ERR('$item'), 0.25), lt(speed('$item'), 0.1));
const STANDING: Expr = tagCount('blank', standing);
const MEAN_ERR: Expr = tagMean('blank', ERR('$item'));

/**
 * Orientation station: stand the blanks up. Three flat steel blanks lie on the
 * bench, each in its own bay in front of a fence. Downstream tooling picks them
 * standing on end, so each blank must be tipped from lying flat to standing
 * upright against its fence. Each bay has a pivot mount in a slot in the bench,
 * right beside the blank's end: a lever on it can swing up through the slot
 * (parts jointed to a ground mount pass through the bench) under the blank and
 * tip it up against the fence.
 */
export const orient: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-orient',
  title: 'Blank Orienter',
  summary: 'Three flat blanks lie on the bench; tip each one up so it stands on end against its fence, and leave it standing.',
  description:
    'Three 0.6 kg steel blanks (0.4 × 0.1 m) lie flat on the bench, one per bay, each in front of a 0.5 m fence. Downstream tooling ' +
    'needs them standing on end. Build tooling that tips every blank from lying to standing upright against its fence. Each bay has a ' +
    'pivot mount in a slot in the bench, 7 cm beyond the end of the blank and one blank-thickness in front of the fence; a lever on it ' +
    'passes through the bench (parts jointed directly to a ground mount do not collide with terrain), so it can swing up under the ' +
    'blank and lift it. A blank counts as oriented while it stands in the pocket in front of a fence, within 14° of vertical, and is ' +
    'at rest. Scoring: blanks oriented at the end (main), the final mean tilt from upright, and (minor) the best mean tilt reached ' +
    'during the run, as gradients. Variations shift each blank by up to 4 cm and change friction and mass. Solved when all three ' +
    'blanks stand. Losing a blank or the machine out of the cell disqualifies.',
  category: 'automation',
  tags: ['orientation', 'feeder', 'tipping', 'parts-handling'],
  difficulty: 2,
  ...AUTHOR,
  visual: {
    description: 'A grey bench with three steel fences; a flat steel blank lies in front of each, waiting to be stood on end.',
    camera: { center: { x: 2.1, y: 0.6 }, width: 5 },
    accent: '#8d99a6',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 7, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: MAT.steel },
  terrain,
  objects: blanks,
  joints: [],
  regions,
  mounts: FENCES.map((f, i) => ({
    id: `slot-${i + 1}`, label: `Pivot in the bench slot, bay ${i + 1}`, on: 'ground' as const, position: { x: pivotX(f), y: 0.01 }, capacity: 2,
  })),
  build: {
    spawn: { x: 2.0, y: 0.6, angle: 0 },
    envelope: { min: { x: 0.55, y: 0 }, max: { x: 3.27, y: 1.4 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 14, maxJoints: 18, maxMass: 35, maxMotors: 4, maxMotorTorque: 60, maxMotorSpeed: 8, maxPower: 400, maxSprings: 4 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 6,
    params: [
      ...blanks.map((b) => ({ path: `objects[${b.id}].pose.x`, distribution: { type: 'uniform' as const, min: -0.04, max: 0.04 }, relative: true })),
      { path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.3, max: 0.5 } },
      { path: 'objects[blank2].mass', distribution: { type: 'uniform', min: 0.45, max: 0.8 } },
    ],
  },
  metrics: {
    oriented: { label: 'Blanks standing', expr: STANDING },
    meanErr: { label: 'Mean tilt from upright', unit: 'rad', expr: MEAN_ERR },
    bestMeanErr: { label: 'Best mean tilt during the run', unit: 'rad', expr: minOver(MEAN_ERR) },
  },
  objectives: [
    { id: 'oriented', label: 'Blanks standing upright', goal: 'maximize', weight: 3, expr: STANDING, normalize: { worst: 0, best: 3 } },
    { id: 'tilt', label: 'Final mean tilt from upright', unit: 'rad', goal: 'minimize', weight: 1, expr: MEAN_ERR, normalize: { worst: 1.571, best: 0.1 } },
    {
      id: 'turning', label: 'Best mean tilt reached during the run', unit: 'rad', goal: 'minimize', weight: 0.5,
      expr: minOver(MEAN_ERR), normalize: { worst: 1.571, best: 0.1 },
    },
  ],
  success: ge(STANDING, 3),
  penalties: [],
  disqualify: [
    { id: 'blank-lost', label: 'A blank left the cell', when: tagAny('blank', outside('$item', -2.5, -1, 6.5, 5.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1, 6.5, 5.5) },
  ],
  reference: {
    baselineFitness: 0,
    targetFitness: 0.95,
    notes:
      'Redesigned (v2): the v1 bolt end-for-end flip was not achievable by sweeping paddles (they slide the bolts) and the envelope sat above the work. Now each blank must be tipped from lying to standing against a fence (a lying blank pushed endwise into a fence jams: it needs > 22° of tilt before a vertical face can lift it, so the bays have slot pivots instead). Hand-built reference (reference.test.ts): one 0.4 m lever per slot pivot on a velocity motor (1.5 rad/s, 10 N·m, constant −1) turns clockwise, comes up through the slot under the blank, stands it against the fence and stalls there holding it; solves all 6 variations.',
  },
};
