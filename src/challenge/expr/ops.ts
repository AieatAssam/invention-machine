/**
 * OPERATOR REGISTRY of the challenge expression language.
 *
 * An expression is a number, a boolean, or a node `{ "op": name, "args": [...], ...params }`.
 * Rule: `args` holds sub-expressions; every other key is a static parameter
 * (entity reference, region id, measure name, target path data…) checked
 * against the descriptors below. This table is the single source of truth for
 * the structural validator, the type checker, the compiler, the JSON Schema
 * and the operator reference in docs/CHALLENGE_FORMAT.md.
 */
import type { MachineMeasure } from '../../core';
import { arr, bool, int, num, obj, oneOfStr, ref, str, tagged, type S } from '../dsl';

export type ValType = 'number' | 'boolean';
export type ArgType = ValType | 'any';
export type RefKind = 'machine' | 'object' | 'tag' | 'region' | 'joint' | 'mount' | 'terrain' | 'item';
export type OpCategory = 'arithmetic' | 'logic' | 'world' | 'aggregate' | 'temporal';

export interface ParamDef {
  s: S;
  optional?: boolean;
  /** Semantic kind for reference checking. */
  sem?: 'ref' | 'region' | 'joint' | 'tag';
  /** For sem 'ref': which entity kinds are accepted. */
  refKinds?: readonly RefKind[];
  doc: string;
}

export interface OpDef {
  op: string;
  category: OpCategory;
  /** Fixed positional argument types. */
  args: readonly ArgType[];
  /** Alternatively: variable number of args of one type. */
  variadic?: { type: ValType; min: number; max: number };
  /** Result type; 'same' = type of the second argument (if/then/else). */
  result: ValType | 'same';
  params: Record<string, ParamDef>;
  /** Accumulates over the scored run (stateful). */
  temporal?: boolean;
  /** Iterates over the objects of a tag, binding "$item". */
  aggregate?: boolean;
  summary: string;
  example: unknown;
}

export const MACHINE_MEASURES = [
  'mass', 'partCount', 'jointCount', 'motorCount', 'springCount', 'materialArea', 'complexity',
  'energyUsed', 'workDone', 'power', 'peakPower', 'kineticEnergy', 'potentialEnergy', 'elasticEnergy',
  'maxSpeed', 'maxAcceleration', 'comX', 'comY', 'comVx', 'comVy', 'minX', 'maxX', 'minY', 'maxY',
  'uprightness', 'brokenJoints', 'activeMotors', 'peakJointForce', 'groundContacts', 'maxPenetration',
  'driveWork', 'drivePower',
] as const satisfies readonly MachineMeasure[];
// Compile-time exhaustiveness: every MachineMeasure must be listed.
type _MissingMeasure = Exclude<MachineMeasure, (typeof MACHINE_MEASURES)[number]>;
const _measureCheck: [_MissingMeasure] extends [never] ? true : never = true;
void _measureCheck;

/** Compile-time constants available through {op:"const", name}. */
export const CONSTANT_NAMES = [
  'gravityX', 'gravityY', 'gravity', 'duration', 'timestep', 'settleTime',
  'boundsMinX', 'boundsMinY', 'boundsMaxX', 'boundsMaxY', 'pi',
] as const;

export const REF_PATTERN = /^(machine|terrain|\$item|(object|tag|region|joint|mount):[A-Za-z0-9_][A-Za-z0-9_-]{0,63})$/;

const refS: S = str(80, {
  pattern: REF_PATTERN,
  patternHint: 'Entity references look like "machine", "object:<id>", "tag:<tag>", "region:<id>", "mount:<id>", "joint:<id>", "terrain" or "$item".',
  doc: 'Entity reference (EntityRef).',
});
const idS: S = str(64, { pattern: /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/, patternHint: 'Use the bare id, e.g. "goal" (letters, digits, _ and -).' });

const POS: readonly RefKind[] = ['machine', 'object', 'region', 'mount', 'item'];
const BODY: readonly RefKind[] = ['machine', 'object', 'item'];
const CONTACT: readonly RefKind[] = ['machine', 'object', 'tag', 'terrain', 'item'];

const p = {
  ref: (kinds: readonly RefKind[], doc = 'Entity to measure.'): ParamDef => ({ s: refS, sem: 'ref', refKinds: kinds, doc }),
  region: (): ParamDef => ({ s: idS, sem: 'region', doc: 'Region id (bare, without "region:").' }),
  joint: (): ParamDef => ({ s: idS, sem: 'joint', doc: 'World joint id (bare).' }),
  tag: (): ParamDef => ({ s: idS, sem: 'tag', doc: 'Object tag to aggregate over.' }),
};

const vec2: S = ref('vec2');
/** Target path data for trackingError / pathCoverage. Parametrised by u ∈ [0,1]. */
export const TARGET_PATH_S: S = tagged('type', {
  line: obj({ type: { k: 'const', value: 'line' }, from: vec2, to: vec2 }, ['type', 'from', 'to'], 'Straight segment from → to.'),
  circle: obj({ type: { k: 'const', value: 'circle' }, center: vec2, radius: num({ gt: 0, max: 400 }), phase: num({ min: -100, max: 100 }) },
    ['type', 'center', 'radius'], 'Circle, traversed counter-clockwise starting at angle `phase`.'),
  polyline: obj({ type: { k: 'const', value: 'polyline' }, points: arr(vec2, 128, { min: 2 }), closed: bool() },
    ['type', 'points'], 'Polyline (closed → returns to the first point).'),
  lissajous: obj({
    type: { k: 'const', value: 'lissajous' }, center: vec2,
    ax: num({ min: 0, max: 400 }), ay: num({ min: 0, max: 400 }),
    a: int({ min: 1, max: 10 }), b: int({ min: 1, max: 10 }), phase: num({ min: -100, max: 100 }),
  }, ['type', 'center', 'ax', 'ay', 'a', 'b'], 'x = cx + ax·sin(a·2πu + phase), y = cy + ay·sin(b·2πu).'),
}, 'Target path (data, not code).');

const NUM1: readonly ArgType[] = ['number'];
const NUM2: readonly ArgType[] = ['number', 'number'];
const NUM3: readonly ArgType[] = ['number', 'number', 'number'];
const BOOL1: readonly ArgType[] = ['boolean'];

const defs: OpDef[] = [
  // ── arithmetic ──
  { op: 'add', category: 'arithmetic', args: [], variadic: { type: 'number', min: 2, max: 16 }, result: 'number', params: {}, summary: 'Sum of 2–16 numbers.', example: { op: 'add', args: [1, 2] } },
  { op: 'sub', category: 'arithmetic', args: NUM2, result: 'number', params: {}, summary: 'a − b.', example: { op: 'sub', args: [5, 3] } },
  { op: 'mul', category: 'arithmetic', args: [], variadic: { type: 'number', min: 2, max: 16 }, result: 'number', params: {}, summary: 'Product of 2–16 numbers.', example: { op: 'mul', args: [2, 3] } },
  { op: 'div', category: 'arithmetic', args: NUM2, result: 'number', params: { ifZero: { s: num({ min: -1e9, max: 1e9 }), optional: true, doc: 'Result when |b| < 1e-12 (default 0).' } }, summary: 'Safe division a / b (returns `ifZero`, default 0, when b ≈ 0).', example: { op: 'div', args: [6, 3] } },
  { op: 'neg', category: 'arithmetic', args: NUM1, result: 'number', params: {}, summary: '−a.', example: { op: 'neg', args: [2] } },
  { op: 'abs', category: 'arithmetic', args: NUM1, result: 'number', params: {}, summary: '|a|.', example: { op: 'abs', args: [-2] } },
  { op: 'min', category: 'arithmetic', args: [], variadic: { type: 'number', min: 1, max: 16 }, result: 'number', params: {}, summary: 'Smallest of 1–16 numbers.', example: { op: 'min', args: [1, 2] } },
  { op: 'max', category: 'arithmetic', args: [], variadic: { type: 'number', min: 1, max: 16 }, result: 'number', params: {}, summary: 'Largest of 1–16 numbers.', example: { op: 'max', args: [1, 2] } },
  { op: 'clamp', category: 'arithmetic', args: NUM3, result: 'number', params: {}, summary: 'clamp(x, lo, hi).', example: { op: 'clamp', args: [5, 0, 1] } },
  { op: 'pow', category: 'arithmetic', args: NUM2, result: 'number', params: {}, summary: 'Bounded power: exponent clamped to [−16, 16], result to ±1e12; negative base with fractional exponent → 0.', example: { op: 'pow', args: [2, 3] } },
  { op: 'sqrt', category: 'arithmetic', args: NUM1, result: 'number', params: {}, summary: '√max(0, a).', example: { op: 'sqrt', args: [9] } },
  { op: 'sign', category: 'arithmetic', args: NUM1, result: 'number', params: {}, summary: '−1, 0 or 1.', example: { op: 'sign', args: [-3] } },
  { op: 'lerp', category: 'arithmetic', args: NUM3, result: 'number', params: {}, summary: 'a + (b − a)·t (t not clamped).', example: { op: 'lerp', args: [0, 10, 0.5] } },
  { op: 'mod', category: 'arithmetic', args: NUM2, result: 'number', params: {}, summary: 'Floored modulo (result has the sign of b); b = 0 → 0.', example: { op: 'mod', args: [7, 3] } },
  { op: 'hypot', category: 'arithmetic', args: NUM2, result: 'number', params: {}, summary: '√(a² + b²).', example: { op: 'hypot', args: [3, 4] } },
  { op: 'num', category: 'arithmetic', args: BOOL1, result: 'number', params: {}, summary: 'Boolean → 1 or 0.', example: { op: 'num', args: [true] } },
  // ── comparisons & logic ──
  { op: 'lt', category: 'logic', args: NUM2, result: 'boolean', params: {}, summary: 'a < b.', example: { op: 'lt', args: [1, 2] } },
  { op: 'le', category: 'logic', args: NUM2, result: 'boolean', params: {}, summary: 'a ≤ b.', example: { op: 'le', args: [1, 2] } },
  { op: 'gt', category: 'logic', args: NUM2, result: 'boolean', params: {}, summary: 'a > b.', example: { op: 'gt', args: [2, 1] } },
  { op: 'ge', category: 'logic', args: NUM2, result: 'boolean', params: {}, summary: 'a ≥ b.', example: { op: 'ge', args: [2, 1] } },
  { op: 'eq', category: 'logic', args: NUM2, result: 'boolean', params: { tol: { s: num({ min: 0, max: 1e9 }), optional: true, doc: 'Absolute tolerance (default 1e-9).' } }, summary: '|a − b| ≤ tol.', example: { op: 'eq', args: [1, 1.05], tol: 0.1 } },
  { op: 'ne', category: 'logic', args: NUM2, result: 'boolean', params: { tol: { s: num({ min: 0, max: 1e9 }), optional: true, doc: 'Absolute tolerance (default 1e-9).' } }, summary: '|a − b| > tol.', example: { op: 'ne', args: [1, 2] } },
  { op: 'between', category: 'logic', args: NUM3, result: 'boolean', params: {}, summary: 'lo ≤ x ≤ hi.', example: { op: 'between', args: [0.5, 0, 1] } },
  { op: 'and', category: 'logic', args: [], variadic: { type: 'boolean', min: 1, max: 16 }, result: 'boolean', params: {}, summary: 'All true (short-circuit).', example: { op: 'and', args: [true, false] } },
  { op: 'or', category: 'logic', args: [], variadic: { type: 'boolean', min: 1, max: 16 }, result: 'boolean', params: {}, summary: 'Any true (short-circuit).', example: { op: 'or', args: [true, false] } },
  { op: 'not', category: 'logic', args: BOOL1, result: 'boolean', params: {}, summary: 'Negation.', example: { op: 'not', args: [false] } },
  { op: 'if', category: 'logic', args: ['boolean', 'any', 'any'], result: 'same', params: {}, summary: 'if(cond, then, else); both branches must have the same type.', example: { op: 'if', args: [true, 1, 0] } },
  // ── world queries ──
  { op: 'time', category: 'world', args: [], result: 'number', params: {}, summary: 'Scored time in seconds.', example: { op: 'time' } },
  { op: 'const', category: 'world', args: [], result: 'number', params: { name: { s: oneOfStr(CONSTANT_NAMES), doc: 'Constant name.' } }, summary: 'Challenge constant (from the spec): gravityX/Y, gravity (magnitude), duration, timestep, settleTime, boundsMinX/MinY/MaxX/MaxY, pi.', example: { op: 'const', name: 'gravity' } },
  { op: 'posX', category: 'world', args: [], result: 'number', params: { ref: p.ref(POS) }, summary: 'x position (machine → centre of mass).', example: { op: 'posX', ref: 'machine' } },
  { op: 'posY', category: 'world', args: [], result: 'number', params: { ref: p.ref(POS) }, summary: 'y position.', example: { op: 'posY', ref: 'object:crate' } },
  { op: 'angle', category: 'world', args: [], result: 'number', params: { ref: p.ref(POS) }, summary: 'Orientation (rad).', example: { op: 'angle', ref: 'object:door' } },
  { op: 'velX', category: 'world', args: [], result: 'number', params: { ref: p.ref(POS) }, summary: 'x velocity (m/s).', example: { op: 'velX', ref: 'machine' } },
  { op: 'velY', category: 'world', args: [], result: 'number', params: { ref: p.ref(POS) }, summary: 'y velocity (m/s).', example: { op: 'velY', ref: 'machine' } },
  { op: 'speed', category: 'world', args: [], result: 'number', params: { ref: p.ref(POS) }, summary: 'Linear speed |v| (m/s).', example: { op: 'speed', ref: 'object:ball' } },
  { op: 'omega', category: 'world', args: [], result: 'number', params: { ref: p.ref(POS) }, summary: 'Angular velocity (rad/s).', example: { op: 'omega', ref: 'object:wheel' } },
  { op: 'mass', category: 'world', args: [], result: 'number', params: { ref: p.ref(BODY) }, summary: 'Mass in kg.', example: { op: 'mass', ref: 'machine' } },
  { op: 'bounds', category: 'world', args: [], result: 'number', params: { ref: p.ref(BODY), side: { s: oneOfStr(['minX', 'minY', 'maxX', 'maxY', 'width', 'height']), doc: 'Which extent.' } }, summary: 'Axis-aligned bounds of the machine or an object.', example: { op: 'bounds', ref: 'machine', side: 'minX' } },
  { op: 'distance', category: 'world', args: [], result: 'number', params: { a: p.ref(POS, 'First entity.'), b: p.ref(POS, 'Second entity.'), axis: { s: oneOfStr(['xy', 'x', 'y']), optional: true, doc: '"xy" (Euclidean, default), "x" or "y" (absolute difference).' } }, summary: 'Distance between two entity centres.', example: { op: 'distance', a: 'object:ball', b: 'region:goal' } },
  { op: 'distanceToRegion', category: 'world', args: [], result: 'number', params: { ref: p.ref(['machine', 'object', 'mount', 'item']), region: p.region() }, summary: 'Distance from the entity centre to the region boundary (0 when inside).', example: { op: 'distanceToRegion', ref: 'object:crate', region: 'deck' } },
  { op: 'inRegion', category: 'world', args: [], result: 'boolean', params: { ref: p.ref(BODY), region: p.region() }, summary: 'Is the entity centre (machine: COM) inside the region?', example: { op: 'inRegion', ref: 'object:crate', region: 'deck' } },
  { op: 'fractionInRegion', category: 'world', args: [], result: 'number', params: { ref: p.ref(BODY), region: p.region() }, summary: 'Fraction of machine parts inside the region (objects: 0 or 1).', example: { op: 'fractionInRegion', ref: 'machine', region: 'finish' } },
  { op: 'touching', category: 'world', args: [], result: 'boolean', params: { a: p.ref(CONTACT, 'First entity.'), b: p.ref(CONTACT, 'Second entity.') }, summary: 'Are a and b in contact?', example: { op: 'touching', a: 'object:crate', b: 'object:platform' } },
  { op: 'contactForce', category: 'world', args: [], result: 'number', params: { a: p.ref(CONTACT, 'First entity.'), b: p.ref(CONTACT, 'Second entity.') }, summary: 'Total normal contact force between a and b this step (N).', example: { op: 'contactForce', a: 'object:egg', b: 'machine' } },
  { op: 'jointPosition', category: 'world', args: [], result: 'number', params: { joint: p.joint() }, summary: 'World-joint coordinate (rad, cumulative; or m).', example: { op: 'jointPosition', joint: 'crank' } },
  { op: 'jointSpeed', category: 'world', args: [], result: 'number', params: { joint: p.joint() }, summary: 'World-joint speed (rad/s or m/s).', example: { op: 'jointSpeed', joint: 'crank' } },
  { op: 'broken', category: 'world', args: [], result: 'boolean', params: { ref: p.ref(['object', 'tag', 'item']) }, summary: 'Has a fragile object broken (tag: any of them)?', example: { op: 'broken', ref: 'object:egg' } },
  { op: 'measure', category: 'world', args: [], result: 'number', params: { name: { s: oneOfStr(MACHINE_MEASURES), doc: 'MachineMeasure name.' } }, summary: 'Machine-level measurement (see MachineMeasure).', example: { op: 'measure', name: 'energyUsed' } },
  // ── tag aggregation ($item = each object with the tag) ──
  { op: 'tagCount', category: 'aggregate', aggregate: true, args: [], variadic: { type: 'boolean', min: 0, max: 1 }, result: 'number', params: { tag: p.tag() }, summary: 'Number of tagged objects (optionally only those where the boolean arg is true).', example: { op: 'tagCount', tag: 'cargo', args: [{ op: 'inRegion', ref: '$item', region: 'bin' }] } },
  { op: 'tagSum', category: 'aggregate', aggregate: true, args: NUM1, result: 'number', params: { tag: p.tag() }, summary: 'Sum of the arg over tagged objects.', example: { op: 'tagSum', tag: 'cargo', args: [{ op: 'posY', ref: '$item' }] } },
  { op: 'tagMean', category: 'aggregate', aggregate: true, args: NUM1, result: 'number', params: { tag: p.tag() }, summary: 'Mean of the arg (0 if none).', example: { op: 'tagMean', tag: 'cargo', args: [{ op: 'posX', ref: '$item' }] } },
  { op: 'tagMin', category: 'aggregate', aggregate: true, args: NUM1, result: 'number', params: { tag: p.tag() }, summary: 'Minimum of the arg (0 if none).', example: { op: 'tagMin', tag: 'cargo', args: [{ op: 'posX', ref: '$item' }] } },
  { op: 'tagMax', category: 'aggregate', aggregate: true, args: NUM1, result: 'number', params: { tag: p.tag() }, summary: 'Maximum of the arg (0 if none).', example: { op: 'tagMax', tag: 'cargo', args: [{ op: 'posX', ref: '$item' }] } },
  { op: 'tagAll', category: 'aggregate', aggregate: true, args: BOOL1, result: 'boolean', params: { tag: p.tag() }, summary: 'Arg true for every tagged object (false when there are none).', example: { op: 'tagAll', tag: 'cargo', args: [{ op: 'inRegion', ref: '$item', region: 'bin' }] } },
  { op: 'tagAny', category: 'aggregate', aggregate: true, args: BOOL1, result: 'boolean', params: { tag: p.tag() }, summary: 'Arg true for at least one tagged object.', example: { op: 'tagAny', tag: 'cargo', args: [{ op: 'broken', ref: '$item' }] } },
  // ── temporal (over the scored run) ──
  { op: 'final', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: 'Value at the last scored step (same as the bare expression at the end).', example: { op: 'final', args: [{ op: 'posX', ref: 'machine' }] } },
  { op: 'initial', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: 'Value at the first scored step.', example: { op: 'initial', args: [{ op: 'posX', ref: 'machine' }] } },
  { op: 'delta', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: 'final − initial.', example: { op: 'delta', args: [{ op: 'measure', name: 'minX' }] } },
  { op: 'maxOver', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: 'Maximum over time.', example: { op: 'maxOver', args: [{ op: 'posY', ref: 'object:ball' }] } },
  { op: 'minOver', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: 'Minimum over time.', example: { op: 'minOver', args: [{ op: 'posY', ref: 'object:ball' }] } },
  { op: 'meanOver', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: 'Time average.', example: { op: 'meanOver', args: [{ op: 'measure', name: 'uprightness' }] } },
  { op: 'integral', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: '∫ value dt.', example: { op: 'integral', args: [{ op: 'measure', name: 'power' }] } },
  { op: 'rms', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: 'Root mean square over time.', example: { op: 'rms', args: [{ op: 'velY', ref: 'object:cup' }] } },
  { op: 'variance', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: 'Population variance over time.', example: { op: 'variance', args: [{ op: 'posY', ref: 'object:cup' }] } },
  { op: 'std', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: {}, summary: 'Standard deviation over time (vibration).', example: { op: 'std', args: [{ op: 'posY', ref: 'object:cup' }] } },
  { op: 'valueAt', category: 'temporal', temporal: true, args: NUM1, result: 'number', params: { t: { s: num({ min: 0, max: 60 }), doc: 'Scored time (s).' } }, summary: 'Value at the first step with time ≥ t (final value if never reached).', example: { op: 'valueAt', t: 5, args: [{ op: 'posX', ref: 'machine' }] } },
  { op: 'timeWhere', category: 'temporal', temporal: true, args: BOOL1, result: 'number', params: {}, summary: 'Total seconds during which cond was true.', example: { op: 'timeWhere', args: [{ op: 'inRegion', ref: 'object:ball', region: 'goal' }] } },
  { op: 'fractionWhere', category: 'temporal', temporal: true, args: BOOL1, result: 'number', params: {}, summary: 'Fraction (0..1) of scored steps where cond was true.', example: { op: 'fractionWhere', args: [{ op: 'touching', a: 'machine', b: 'terrain' }] } },
  { op: 'firstTime', category: 'temporal', temporal: true, args: BOOL1, result: 'number', params: { never: { s: num({ min: -1e9, max: 1e9 }), optional: true, doc: 'Result if cond never held (default: simulation duration).' } }, summary: 'Time when cond first became true.', example: { op: 'firstTime', args: [{ op: 'inRegion', ref: 'machine', region: 'finish' }] } },
  { op: 'lastTime', category: 'temporal', temporal: true, args: BOOL1, result: 'number', params: { never: { s: num({ min: -1e9, max: 1e9 }), optional: true, doc: 'Result if cond never held (default 0).' } }, summary: 'Last time cond was true.', example: { op: 'lastTime', args: [{ op: 'touching', a: 'machine', b: 'object:ball' }] } },
  { op: 'heldFor', category: 'temporal', temporal: true, args: BOOL1, result: 'boolean', params: { seconds: { s: num({ gt: 0, max: 60 }), doc: 'Required continuous duration (s).' } }, summary: 'Was cond continuously true for at least `seconds` at some point?', example: { op: 'heldFor', seconds: 2, args: [{ op: 'inRegion', ref: 'object:crate', region: 'deck' }] } },
  { op: 'longestStreak', category: 'temporal', temporal: true, args: BOOL1, result: 'number', params: {}, summary: 'Longest continuous duration (s) cond was true.', example: { op: 'longestStreak', args: [{ op: 'gt', args: [{ op: 'measure', name: 'uprightness' }, 0.9] }] } },
  { op: 'eventCount', category: 'temporal', temporal: true, args: BOOL1, result: 'number', params: {}, summary: 'Number of rising edges (false → true) of cond; the first step only sets the baseline.', example: { op: 'eventCount', args: [{ op: 'inRegion', ref: 'object:ball', region: 'hoop' }] } },
  { op: 'ever', category: 'temporal', temporal: true, args: BOOL1, result: 'boolean', params: {}, summary: 'Was cond true at any scored step?', example: { op: 'ever', args: [{ op: 'broken', ref: 'object:egg' }] } },
  { op: 'always', category: 'temporal', temporal: true, args: BOOL1, result: 'boolean', params: {}, summary: 'Was cond true at every scored step (false if no steps)?', example: { op: 'always', args: [{ op: 'gt', args: [{ op: 'posY', ref: 'object:cup' }, 0.5] }] } },
  { op: 'sequence', category: 'temporal', temporal: true, args: [], variadic: { type: 'boolean', min: 2, max: 8 }, result: 'boolean', params: {}, summary: 'Did the conditions become true in this order (each at a strictly later step than the previous)?', example: { op: 'sequence', args: [{ op: 'inRegion', ref: 'object:ball', region: 'a' }, { op: 'inRegion', ref: 'object:ball', region: 'b' }] } },
  { op: 'pathLength', category: 'temporal', temporal: true, args: [], result: 'number', params: { ref: p.ref(['machine', 'object', 'region', 'mount']) }, summary: 'Distance travelled by the entity centre (m).', example: { op: 'pathLength', ref: 'object:ball' } },
  {
    op: 'trackingError', category: 'temporal', temporal: true, args: [], result: 'number',
    params: {
      ref: p.ref(['machine', 'object', 'mount']),
      path: { s: ref('targetPath'), doc: 'Target path data.' },
      mode: { s: oneOfStr(['shape', 'timed']), optional: true, doc: '"shape": distance to the nearest point of the path (default). "timed": distance to the moving target point at u = t/period.' },
      metric: { s: oneOfStr(['mean', 'rms', 'max']), optional: true, doc: 'Aggregate of the per-step error (default mean).' },
      period: { s: num({ gt: 0, max: 600 }), optional: true, doc: 'Timed mode: seconds per traversal (default: simulation duration).' },
      loop: { s: bool(), optional: true, doc: 'Timed mode: repeat traversals (default true) or stop at the end.' },
    },
    summary: 'Error between the entity position and a target path (trace-a-shape).',
    example: { op: 'trackingError', ref: 'object:pen', path: { type: 'circle', center: { x: 0, y: 2 }, radius: 1 } },
  },
  {
    op: 'pathCoverage', category: 'temporal', temporal: true, args: [], result: 'number',
    params: {
      ref: p.ref(['machine', 'object', 'mount']),
      path: { s: ref('targetPath'), doc: 'Target path data.' },
      tolerance: { s: num({ gt: 0, max: 100 }), doc: 'Visit radius (m).' },
      bins: { s: int({ min: 2, max: 256 }), optional: true, doc: 'Number of equally spaced checkpoints along the path (default 32).' },
    },
    summary: 'Fraction (0..1) of path checkpoints the entity has come within `tolerance` of. Combine with trackingError so sitting on one spot of the path does not score.',
    example: { op: 'pathCoverage', ref: 'object:pen', tolerance: 0.1, path: { type: 'circle', center: { x: 0, y: 2 }, radius: 1 } },
  },
];

export const OPS: ReadonlyMap<string, OpDef> = new Map(defs.map((d) => [d.op, d]));
export const OP_NAMES: readonly string[] = defs.map((d) => d.op);
export const OP_LIST: readonly OpDef[] = defs;

/** Number of args accepted: [min, max]. */
export function arity(d: OpDef): [number, number] {
  return d.variadic ? [d.variadic.min, d.variadic.max] : [d.args.length, d.args.length];
}
export function argType(d: OpDef, i: number): ArgType {
  return d.variadic ? d.variadic.type : d.args[i];
}
