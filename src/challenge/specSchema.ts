/**
 * Structural description of ChallengeSpec / ChallengePack (format version 1).
 * Drives the runtime validator and the published JSON Schema.
 */
import { CHALLENGE_CATEGORIES, CHALLENGE_LIMITS, CONTROLLER_KINDS, GENOME_LIMITS, JOINT_KINDS, PART_KINDS } from '../core';
import { alt, arr, bool, expr, int, json, lit, num, obj, oneOfStr, rec, ref, str, tagged, type ObjS, type S, type StrS } from './dsl';
import { TARGET_PATH_S } from './expr/ops';
import { FORBIDDEN_KEYS, ID_PATTERN, RESERVED_IDS } from './util';

const L = CHALLENGE_LIMITS;

/**
 * Event targets (impulse / force) may also address the k-th part of the evolved machine as `part:#k`
 * (challenges cannot know part ids). k is a plain decimal index 0 … GENOME_LIMITS.maxParts − 1.
 */
export const PART_INDEX_TARGET_PREFIX = 'part:#';
/** Matches `part:#k` for 0 ≤ k ≤ 39 = GENOME_LIMITS.maxParts − 1 (no leading zeros, no sign); a literal on purpose
 *  (no RegExp construction from data — see security.test.ts); validate.test.ts pins it to GENOME_LIMITS.maxParts. */
export const PART_INDEX_TARGET_PATTERN = /^part:#(?:[0-9]|[1-3][0-9])$/;
/** Event target: an id (object id or "machine") or `part:#k`. */
export const EVENT_TARGET_PATTERN = /^(?:[A-Za-z0-9_][A-Za-z0-9_-]{0,63}|part:#(?:[0-9]|[1-3][0-9]))$/;
/** Part index of a `part:#k` event target, or -1. */
export function partIndexTarget(target: string): number {
  return PART_INDEX_TARGET_PATTERN.test(target) ? Number(target.slice(PART_INDEX_TARGET_PREFIX.length)) : -1;
}
const eventTargetS = str(64, {
  min: 1, pattern: EVENT_TARGET_PATTERN,
  doc: `Object id, "machine" (every part, in proportion to its mass), or "part:#k" (the k-th part of the evolved machine, 0 ≤ k < ${GENOME_LIMITS.maxParts}).`,
  patternHint: `Use an object id (e.g. "crate"), "machine", or "part:#k" with 0 ≤ k < ${GENOME_LIMITS.maxParts} (e.g. "part:#0").`,
});
/** Magnitude cap for coordinates (m). */
export const COORD_MAX = 10000;

export const idS = (doc?: string): StrS => str(64, {
  min: 1, pattern: ID_PATTERN, notIn: RESERVED_IDS, doc,
  patternHint: 'Ids use letters, digits, "_" and "-" (max 64 chars, no dots, colons or spaces), e.g. "crate-1".',
});
/** Record key (material names, metric ids). */
const keyS = (): StrS => str(64, { min: 1, pattern: ID_PATTERN, notIn: FORBIDDEN_KEYS, patternHint: 'Names use letters, digits, "_" and "-" (max 64 chars).' });
/** Reference to an id (reserved words allowed where they have meaning, e.g. "ground"). */
const idRefS = (doc?: string): StrS => str(64, { min: 1, pattern: ID_PATTERN, doc, patternHint: 'Use the bare id, e.g. "crate".' });
const text = (max: number, doc?: string, min?: number): StrS => str(max, { doc, min });
const colorS = str(7, { pattern: /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, patternHint: 'Colours are hex strings like "#3a7bd5" or "#fff".', doc: 'Hex colour.' });
const tagS = str(32, { min: 1, pattern: /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/, patternHint: 'Tags use letters, digits, "_" and "-" (max 32 chars).' });

const coord = (doc?: string) => num({ min: -COORD_MAX, max: COORD_MAX, doc });
const size = (doc?: string) => num({ gt: 0, max: L.maxWorldExtent, doc });
const angle = (doc = 'Angle in radians.') => num({ min: -1000, max: 1000, doc });

const vec2 = ref('vec2');
const pose = ref('pose');

const vec2S = obj({ x: coord(), y: coord() }, ['x', 'y'], '2D vector (m, or m/s, N… depending on context).');
const poseS = obj({ x: coord(), y: coord(), angle: angle() }, ['x', 'y', 'angle'], 'Position (m) and orientation (rad).');

const shapeS = tagged('type', {
  box: obj({ type: lit('box'), width: size('m'), height: size('m'), offset: pose }, ['type', 'width', 'height'], 'Rectangle centred on the body origin (plus optional offset).'),
  circle: obj({ type: lit('circle'), radius: size('m'), offset: vec2 }, ['type', 'radius'], 'Circle.'),
  polygon: obj({ type: lit('polygon'), vertices: arr(vec2, 12, { min: 3 }) }, ['type', 'vertices'], 'Convex polygon, 3–12 vertices, counter-clockwise.'),
  polyline: obj({ type: lit('polyline'), points: arr(vec2, L.maxPolylinePoints, { min: 2 }) }, ['type', 'points'], 'Open chain of segments (terrain only).'),
  heightfield: obj({ type: lit('heightfield'), heights: arr(coord(), L.maxHeightfieldSamples, { min: 2 }), spacing: size('m between samples') }, ['type', 'heights', 'spacing'], 'Evenly spaced heights from local x = 0 (terrain only).'),
}, 'Collision shape in the body frame.');

const motionS = tagged('type', {
  oscillate: obj({ type: lit('oscillate'), axis: vec2, amplitude: num({ min: 0, max: 100 }), frequency: num({ min: 0, max: 20 }), phase: angle() }, ['type', 'axis', 'amplitude', 'frequency'], 'pose(t) = pose0 + amplitude·sin(2π·f·t + phase) along axis.'),
  linear: obj({ type: lit('linear'), velocity: vec2, wrapDistance: size() }, ['type', 'velocity'], 'Constant velocity, optionally wrapping back.'),
  rotate: obj({ type: lit('rotate'), angularVelocity: num({ min: -100, max: 100 }) }, ['type', 'angularVelocity'], 'Constant angular velocity (rad/s).'),
  path: obj({ type: lit('path'), points: arr(vec2, 64, { min: 2 }), speed: num({ gt: 0, max: 100 }), loop: bool() }, ['type', 'points', 'speed'], 'Waypoints at constant speed.'),
}, 'Scripted motion of a kinematic object.');

const materialS = obj({
  friction: num({ min: 0, max: 5 }), restitution: num({ min: 0, max: 1 }),
  density: num({ gt: 0, max: 100000, doc: 'kg/m² (areal).' }), color: colorS,
}, ['friction', 'restitution', 'density']);

const terrainS = obj({ id: idS(), shape: ref('shape'), pose, material: idRefS('Material name.'), label: text(200) }, ['id', 'shape', 'material'], 'Immovable scenery.');

const objectS = obj({
  id: idS(), label: text(200),
  body: oneOfStr(['dynamic', 'kinematic', 'static']),
  shapes: arr(ref('shape'), L.maxShapesPerObject, { min: 1 }),
  pose, material: idRefS('Material name.'),
  mass: num({ gt: 0, max: 100000, doc: 'Total mass in kg (overrides density).' }),
  motion: ref('motion'),
  velocity: obj({ x: num({ min: -1000, max: 1000 }), y: num({ min: -1000, max: 1000 }), angular: num({ min: -1000, max: 1000 }) }, ['x', 'y']),
  tags: arr(tagS, 16, { unique: true }),
  fragile: obj({ maxAcceleration: num({ gt: 0, max: 1e7 }), maxImpulse: num({ gt: 0, max: 1e7 }) }, []),
  sensor: bool(), collidesWithMachine: bool(), color: colorS,
}, ['id', 'body', 'shapes', 'pose', 'material'], 'A body placed by the challenge.');

const jointS = obj({
  id: idS(), kind: oneOfStr(JOINT_KINDS),
  a: idRefS('Object id or "ground".'), b: idRefS('Object id or "ground".'),
  anchorA: vec2, anchorB: vec2, axis: vec2,
  limits: arr(num({ min: -1e4, max: 1e4 }), 2, { min: 2 }),
  stiffness: num({ min: 0, max: 1e7 }), damping: num({ min: 0, max: 1e6 }), rest: num({ min: -1e4, max: 1e4 }),
  length: size(), rope: bool(),
  drive: obj({ speed: num({ min: -100, max: 100 }), maxTorque: num({ min: 0, max: 1e6 }), onTime: num({ gt: 0, max: 60 }), offTime: num({ min: 0, max: 60 }) }, ['speed', 'maxTorque']),
  load: obj({ viscous: num({ min: 0, max: 1e6 }), coulomb: num({ min: 0, max: 1e6 }) }, []),
  breakForce: num({ gt: 0, max: 1e9 }),
}, ['id', 'kind', 'a', 'b', 'anchorA', 'anchorB'], 'Joint defined by the challenge between objects / ground.');

const regionS = obj({
  id: idS(), label: text(200), role: oneOfStr(['start', 'target', 'forbidden', 'checkpoint', 'info']),
  shape: tagged('type', {
    box: obj({ type: lit('box'), width: size(), height: size() }, ['type', 'width', 'height']),
    circle: obj({ type: lit('circle'), radius: size() }, ['type', 'radius']),
  }),
  pose, attachedTo: idRefS('Object id the region rides along with.'),
}, ['id', 'role', 'shape', 'pose'], 'Named area.');

const mountS = obj({
  id: idS(), label: text(200), on: idRefS('"ground" or an object id.'), position: vec2,
  allowedJoints: arr(oneOfStr(JOINT_KINDS), 5, { unique: true }),
  capacity: int({ min: 1, max: 16 }),
}, ['id', 'on', 'position'], 'Attachment point for the invention.');

const buildS = obj({
  spawn: pose,
  envelope: obj({ min: vec2, max: vec2 }, ['min', 'max'], 'Construction boundary in world coordinates.'),
  allowedParts: arr(oneOfStr(PART_KINDS), PART_KINDS.length, { min: 1, unique: true }),
  allowedJoints: arr(oneOfStr(JOINT_KINDS), JOINT_KINDS.length, { unique: true }),
  allowedControllers: arr(oneOfStr(CONTROLLER_KINDS), CONTROLLER_KINDS.length, { unique: true }),
  allowMotors: bool(), allowSensors: bool(), allowGears: bool(),
  limits: obj({
    maxParts: int({ min: 1, max: GENOME_LIMITS.maxParts }),
    maxJoints: int({ min: 0, max: GENOME_LIMITS.maxJoints }),
    maxMass: num({ gt: 0, max: 100000 }),
    minMass: num({ min: 0, max: 100000 }),
    maxMotors: int({ min: 0, max: GENOME_LIMITS.maxJoints }),
    maxMotorTorque: num({ min: 0, max: GENOME_LIMITS.maxMotorTorque }),
    maxMotorSpeed: num({ min: 0, max: GENOME_LIMITS.maxMotorSpeed }),
    maxPower: num({ gt: 0, max: 1e7 }),
    energyBudget: num({ gt: 0, max: 1e9 }),
    maxSprings: int({ min: 0, max: GENOME_LIMITS.maxJoints }),
    maxSpringStiffness: num({ min: 0, max: GENOME_LIMITS.maxSpringStiffness }),
    allowPreload: bool(),
    maxMaterialArea: num({ gt: 0, max: 10000 }),
  }, ['maxParts', 'maxJoints', 'maxMass', 'maxMotors', 'maxMotorTorque', 'maxMotorSpeed']),
}, ['spawn', 'envelope', 'allowedParts', 'allowedJoints', 'allowedControllers', 'allowMotors', 'allowSensors', 'allowGears', 'limits'], 'Build rules.');

const at = num({ min: 0, max: L.maxDuration, doc: 'Scored time (s).' });
const force = obj({ x: num({ min: -1e6, max: 1e6 }), y: num({ min: -1e6, max: 1e6 }) }, ['x', 'y']);
const eventS = tagged('type', {
  impulse: obj({ at, type: lit('impulse'), target: eventTargetS, impulse: force, jitter: num({ min: 0, max: Math.PI }) }, ['at', 'type', 'target', 'impulse']),
  force: obj({ at, type: lit('force'), target: eventTargetS, force, duration: num({ gt: 0, max: L.maxDuration }) }, ['at', 'type', 'target', 'force', 'duration']),
  disableMotor: obj({ at, type: lit('disableMotor'), motor: alt('a motor index or "random"', [int({ min: 0, max: 79 }), lit('random')]) }, ['at', 'type', 'motor']),
  breakJoint: obj({ at, type: lit('breakJoint'), joint: alt('a joint index or "random"', [int({ min: 0, max: 79 }), lit('random')]) }, ['at', 'type', 'joint']),
  setGravity: obj({ at, type: lit('setGravity'), gravity: obj({ x: num({ min: -100, max: 100 }), y: num({ min: -100, max: 100 }) }, ['x', 'y']) }, ['at', 'type', 'gravity']),
  setWind: obj({ at, type: lit('setWind'), wind: obj({ x: num({ min: -100, max: 100 }), y: num({ min: -100, max: 100 }) }, ['x', 'y']) }, ['at', 'type', 'wind']),
  removeObject: obj({ at, type: lit('removeObject'), object: idRefS() }, ['at', 'type', 'object']),
  releaseObject: obj({ at, type: lit('releaseObject'), object: idRefS() }, ['at', 'type', 'object']),
  setMotion: obj({ at, type: lit('setMotion'), object: idRefS(), motion: alt('a motion object or null', [ref('motion'), lit(null)]) }, ['at', 'type', 'object', 'motion']),
}, 'Scheduled event.');

const variationS = obj({
  path: str(200, { min: 1, doc: 'Path into the spec, e.g. "objects[0].pose.x", "objects[crate].mass", "materials.ice.friction".' }),
  distribution: tagged('type', {
    uniform: obj({ type: lit('uniform'), min: num({ min: -1e6, max: 1e6 }), max: num({ min: -1e6, max: 1e6 }) }, ['type', 'min', 'max']),
    normal: obj({ type: lit('normal'), mean: num({ min: -1e6, max: 1e6 }), sd: num({ min: 0, max: 1e6 }), min: num({ min: -1e6, max: 1e6 }), max: num({ min: -1e6, max: 1e6 }) }, ['type', 'mean', 'sd']),
    choice: obj({ type: lit('choice'), values: arr(num({ min: -1e6, max: 1e6 }), 32, { min: 1 }) }, ['type', 'values']),
  }),
  relative: bool('Add the sample to the current value instead of replacing it.'),
}, ['path', 'distribution']);

const objectiveS = obj({
  id: idS(), label: text(200, undefined, 1), expr: expr('Number-valued expression.'),
  goal: oneOfStr(['maximize', 'minimize']),
  weight: num({ min: 0, max: 1000 }),
  unit: text(32),
  normalize: obj({ worst: num({ min: -1e9, max: 1e9 }), best: num({ min: -1e9, max: 1e9 }) }, ['worst', 'best'], 'worst → 0, best → 1 (clamped).'),
}, ['id', 'label', 'expr', 'goal', 'weight', 'normalize']);

export const CHALLENGE_SPEC_S: ObjS = obj({
  formatVersion: lit(1),
  id: idS('Unique challenge id.'),
  title: text(200, undefined, 1),
  summary: text(500, 'One sentence.'),
  description: text(L.maxStringLength, 'Full brief.'),
  category: oneOfStr(CHALLENGE_CATEGORIES),
  tags: arr(tagS, 16, { unique: true }),
  difficulty: int({ min: 1, max: 5 }),
  author: text(200), license: text(100),
  visual: obj({ description: text(L.maxStringLength), camera: obj({ center: vec2, width: size() }, ['center', 'width']), accent: colorS }, ['description']),
  world: obj({
    bounds: obj({ min: vec2, max: vec2 }, ['min', 'max']),
    gravity: obj({ x: num({ min: -100, max: 100 }), y: num({ min: -100, max: 100 }) }, ['x', 'y']),
    airDrag: num({ min: 0, max: 10 }),
    wind: obj({ x: num({ min: -100, max: 100 }), y: num({ min: -100, max: 100 }) }, ['x', 'y']),
  }, ['bounds', 'gravity']),
  materials: rec(keyS(), materialS, 32, 'Named materials.'),
  terrain: arr(terrainS, L.maxTerrain),
  objects: arr(objectS, L.maxObjects),
  joints: arr(jointS, L.maxJoints),
  regions: arr(regionS, L.maxRegions),
  mounts: arr(mountS, L.maxMounts),
  build: buildS,
  simulation: obj({
    duration: num({ gt: 0, max: L.maxDuration }),
    timestep: num({ gt: 0, max: 0.1, doc: '1/60, 1/120 or 1/240.' }),
    settleTime: num({ min: 0, max: 10 }),
  }, ['duration', 'timestep', 'settleTime']),
  events: arr(eventS, L.maxEvents),
  variations: obj({ count: int({ min: 0, max: L.maxVariationCount }), params: arr(variationS, L.maxVariationParams) }, ['count', 'params']),
  metrics: rec(keyS(), obj({ label: text(200, undefined, 1), unit: text(32), expr: expr() }, ['label', 'expr']), L.maxMetrics),
  objectives: arr(objectiveS, L.maxObjectives, { min: 1 }),
  success: expr('Boolean expression: solved?'),
  penalties: arr(obj({ id: idS(), label: text(200, undefined, 1), expr: expr(), weight: num({ min: 0, max: 1e6 }) }, ['id', 'label', 'expr', 'weight']), 16),
  disqualify: arr(obj({ id: idS(), label: text(200, undefined, 1), when: expr() }, ['id', 'label', 'when']), 16),
  difficultyLevels: arr(obj({ id: idS(), label: text(200, undefined, 1), patch: json('object', 32, 20000, 'RFC 7386 JSON merge patch.') }, ['id', 'label', 'patch']), 8),
  reference: obj({
    notes: text(L.maxStringLength),
    genomes: arr(json('object', 32, 50000), 8),
    baselineFitness: num({ min: -1e7, max: 1e7 }),
    targetFitness: num({ min: -1e7, max: 1e7 }),
  }, []),
}, ['formatVersion', 'id', 'title', 'summary', 'description', 'category', 'tags', 'difficulty', 'visual', 'world', 'materials',
  'terrain', 'objects', 'joints', 'regions', 'mounts', 'build', 'simulation', 'events', 'variations', 'metrics', 'objectives',
  'success', 'penalties', 'disqualify'], 'Invention Machine challenge (format version 1).');

/** Pack: challenges validated individually (see validatePack). */
export const PACK_MAX_CHALLENGES = L.maxPackChallenges;
export const CHALLENGE_PACK_HEAD_S: ObjS = obj({
  packFormatVersion: lit(1), id: idS(), title: text(200, undefined, 1), description: text(L.maxStringLength), author: text(200),
  challenges: arr(json('object', 64, 200000), PACK_MAX_CHALLENGES),
}, ['packFormatVersion', 'id', 'title', 'challenges']);

export const DEFS: Record<string, S> = {
  vec2: vec2S,
  pose: poseS,
  shape: shapeS,
  motion: motionS,
  targetPath: TARGET_PATH_S,
};
