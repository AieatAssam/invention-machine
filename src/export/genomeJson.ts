/**
 * Genome JSON export / strict import of untrusted genome files.
 *
 * `importGenomeJson` never throws. It parses with size/depth caps, strips
 * prototype-polluting keys, then rebuilds a fresh Genome from known fields
 * only (unknown fields are dropped with a warning), checking types, finite
 * numbers, GENOME_LIMITS, id uniqueness and reference integrity.
 */
import {
  CONTROLLER_KINDS, GENOME_FORMAT_VERSION, GENOME_LIMITS, JOINT_KINDS, PART_KINDS,
  type BodyRef, type ControllerGene, type GearCoupling, type Genome, type JointGene, type Lineage,
  type MotorGene, type PartGene, type SensorGene, type ValidationIssue, type Vec2,
} from '../core';
import { DISCLAIMER_SHORT } from './disclaimer';
import { DANGEROUS_KEYS, isFiniteNumber, isPlainObject, safeJsonParse } from './util';

export const GENOME_FILE_KIND = 'invention-machine/genome';
export const GENOME_JSON_MAX_BYTES = 1024 * 1024;
export const GENOME_STRING_LIMITS = { id: 128, name: 200, operator: 200, metaKeys: 64, metaString: 2000, parents: 64 } as const;
/** Absolute coordinate bound for poses and anchors (m). */
export const GENOME_MAX_COORD = 1000;

export interface GenomeImportResult {
  ok: boolean;
  genome: Genome | null;
  issues: ValidationIssue[];
}

export interface GenomeFileEnvelope {
  kind: typeof GENOME_FILE_KIND;
  version: 1;
  exportedAt?: string;
  disclaimer: string;
  genome: Genome;
}

/** Serialise a genome. `wrap` (default true) adds a small envelope with a disclaimer; import accepts both forms. */
export function exportGenomeJson(genome: Genome, opts: { wrap?: boolean; pretty?: boolean; exportedAt?: string } = {}): string {
  const pretty = opts.pretty ?? true;
  const payload = opts.wrap === false
    ? genome
    : { kind: GENOME_FILE_KIND, version: 1, exportedAt: opts.exportedAt, disclaimer: DISCLAIMER_SHORT, genome } satisfies GenomeFileEnvelope;
  return JSON.stringify(payload, null, pretty ? 2 : undefined);
}

/** Parse + validate genome JSON text (bare genome or envelope). Never throws. */
export function importGenomeJson(text: unknown, opts: { maxBytes?: number } = {}): GenomeImportResult {
  try {
    const parsed = safeJsonParse(text, { maxBytes: opts.maxBytes ?? GENOME_JSON_MAX_BYTES, maxDepth: 32, maxNodes: 100_000, maxStringLength: 10_000 });
    if (!parsed.ok) return { ok: false, genome: null, issues: parsed.issues };
    let v = parsed.value;
    if (isPlainObject(v) && v.kind === GENOME_FILE_KIND) {
      if (v.version !== 1) {
        return { ok: false, genome: null, issues: [...parsed.issues, err('unsupported-version', `Unsupported genome file version ${String(v.version)}.`, 'version')] };
      }
      v = v.genome;
    }
    const res = validateGenomeStructure(v);
    return { ...res, issues: [...parsed.issues, ...res.issues] };
  } catch (e) {
    return { ok: false, genome: null, issues: [err('internal', 'Unexpected error while importing: ' + String(e))] };
  }
}

function err(code: string, message: string, path?: string): ValidationIssue { return { severity: 'error', code, message, path }; }
function warn(code: string, message: string, path?: string): ValidationIssue { return { severity: 'warning', code, message, path }; }

class Ctx {
  issues: ValidationIssue[] = [];
  error(path: string, code: string, message: string) { this.issues.push(err(code, message, path)); }
  warning(path: string, code: string, message: string) { this.issues.push(warn(code, message, path)); }
  get failed() { return this.issues.some((i) => i.severity === 'error'); }

  obj(v: unknown, path: string, known: readonly string[]): Record<string, unknown> | null {
    if (!isPlainObject(v)) { this.error(path, 'type', `${path || 'value'} must be an object.`); return null; }
    for (const k of Object.keys(v)) {
      if (DANGEROUS_KEYS.has(k)) { this.warning(`${path}.${k}`, 'dangerous-key', `Removed key "${k}".`); continue; }
      if (!known.includes(k)) this.warning(path ? `${path}.${k}` : k, 'unknown-field', `Unknown field "${k}" dropped.`);
    }
    return v;
  }
  num(v: unknown, path: string, min = -Infinity, max = Infinity): number {
    if (!isFiniteNumber(v)) { this.error(path, 'not-finite', `${path} must be a finite number.`); return 0; }
    if (v < min || v > max) { this.error(path, 'out-of-range', `${path} = ${v} is outside [${min}, ${max}].`); return Math.min(max, Math.max(min, v)); }
    return v;
  }
  optNum(v: unknown, path: string, min = -Infinity, max = Infinity): number | undefined {
    return v === undefined ? undefined : this.num(v, path, min, max);
  }
  int(v: unknown, path: string, min: number, max: number): number {
    const n = this.num(v, path, min, max);
    if (!Number.isInteger(n)) { this.error(path, 'not-integer', `${path} must be an integer.`); return Math.round(n); }
    return n;
  }
  str(v: unknown, path: string, maxLen: number, allowEmpty = false): string {
    if (typeof v !== 'string') { this.error(path, 'type', `${path} must be a string.`); return ''; }
    if (!allowEmpty && v.length === 0) { this.error(path, 'empty', `${path} must not be empty.`); return ''; }
    if (v.length > maxLen) { this.error(path, 'too-long', `${path} exceeds ${maxLen} characters.`); return v.slice(0, maxLen); }
    return v;
  }
  bool(v: unknown, path: string): boolean {
    if (typeof v !== 'boolean') { this.error(path, 'type', `${path} must be a boolean.`); return false; }
    return v;
  }
  arr(v: unknown, path: string, max: number): unknown[] {
    if (!Array.isArray(v)) { this.error(path, 'type', `${path} must be an array.`); return []; }
    if (v.length > max) { this.error(path, 'too-many', `${path} has ${v.length} entries (max ${max}).`); return v.slice(0, max); }
    return v;
  }
  vec(v: unknown, path: string, bound = GENOME_MAX_COORD): Vec2 {
    const o = this.obj(v, path, ['x', 'y']);
    if (!o) return { x: 0, y: 0 };
    return { x: this.num(o.x, `${path}.x`, -bound, bound), y: this.num(o.y, `${path}.y`, -bound, bound) };
  }
  oneOf<T extends string>(v: unknown, path: string, allowed: readonly T[]): T {
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
      this.error(path, 'bad-enum', `${path} must be one of ${allowed.join(', ')}.`);
      return allowed[0];
    }
    return v as T;
  }
  unique(seen: Set<string>, id: string, path: string) {
    if (seen.has(id)) this.error(path, 'duplicate-id', `Duplicate id "${id}".`);
    seen.add(id);
  }
}

const L = GENOME_LIMITS;
const PART_COMMON = ['id', 'kind', 'x', 'y', 'angle', 'density', 'friction', 'restitution', 'layer'] as const;
const PART_EXTRA: Record<string, readonly string[]> = {
  beam: ['length', 'thickness'], plate: ['width', 'height'], wheel: ['radius'], gear: ['radius', 'teeth'],
  cam: ['baseRadius', 'lobeRadius', 'eccentricity'], weight: ['radius'], polygon: ['vertices'],
};
const MAX_ANGLE = 1000; // rad — generous bound; angles are normally wrapped
const MAX_GEAR_TEETH = 400;

/** Structural validation of an untrusted value (already JSON-parsed). Never throws. */
export function validateGenomeStructure(v: unknown): GenomeImportResult {
  const c = new Ctx();
  try {
    const g = buildGenome(c, v);
    if (c.failed || !g) return { ok: false, genome: null, issues: c.issues };
    return { ok: true, genome: g, issues: c.issues };
  } catch (e) {
    c.error('', 'internal', 'Unexpected error during validation: ' + String(e));
    return { ok: false, genome: null, issues: c.issues };
  }
}

function buildGenome(c: Ctx, v: unknown): Genome | null {
  const o = c.obj(v, '', ['formatVersion', 'id', 'name', 'parts', 'joints', 'gears', 'sensors', 'controllers', 'lineage', 'meta']);
  if (!o) return null;
  if (o.formatVersion !== GENOME_FORMAT_VERSION) c.error('formatVersion', 'unsupported-version', `formatVersion must be ${GENOME_FORMAT_VERSION}.`);
  const id = c.str(o.id, 'id', GENOME_STRING_LIMITS.id);
  const name = o.name === undefined ? undefined : c.str(o.name, 'name', GENOME_STRING_LIMITS.name, true);

  const partIds = new Set<string>();
  const parts: PartGene[] = c.arr(o.parts, 'parts', L.maxParts).map((p, i) => buildPart(c, p, `parts[${i}]`, partIds));

  const controllerIdsDeclared = new Set<string>();
  const sensorIdsDeclared = new Set<string>();
  const rawControllers = c.arr(o.controllers, 'controllers', L.maxControllers);
  const rawSensors = c.arr(o.sensors, 'sensors', L.maxSensors);
  for (const rc of rawControllers) if (isPlainObject(rc) && typeof rc.id === 'string') controllerIdsDeclared.add(rc.id);
  for (const rs of rawSensors) if (isPlainObject(rs) && typeof rs.id === 'string') sensorIdsDeclared.add(rs.id);

  const jointIds = new Set<string>();
  const joints: JointGene[] = c.arr(o.joints, 'joints', L.maxJoints).map((j, i) => buildJoint(c, j, `joints[${i}]`, jointIds, partIds, controllerIdsDeclared));
  const revolute = new Set(joints.filter((j) => j.kind === 'revolute').map((j) => j.id));

  const gearIds = new Set<string>();
  const gears: GearCoupling[] = c.arr(o.gears, 'gears', L.maxGears).map((gv, i) => {
    const path = `gears[${i}]`;
    const go = c.obj(gv, path, ['id', 'jointA', 'jointB', 'ratio']);
    if (!go) return { id: '', jointA: '', jointB: '', ratio: 1 };
    const gid = c.str(go.id, `${path}.id`, GENOME_STRING_LIMITS.id);
    c.unique(gearIds, gid, `${path}.id`);
    const jointA = c.str(go.jointA, `${path}.jointA`, GENOME_STRING_LIMITS.id);
    const jointB = c.str(go.jointB, `${path}.jointB`, GENOME_STRING_LIMITS.id);
    if (jointA && !revolute.has(jointA)) c.error(`${path}.jointA`, 'bad-reference', `Gear references "${jointA}", which is not a revolute joint.`);
    if (jointB && !revolute.has(jointB)) c.error(`${path}.jointB`, 'bad-reference', `Gear references "${jointB}", which is not a revolute joint.`);
    if (jointA && jointA === jointB) c.error(path, 'self-reference', 'Gear couples a joint to itself.');
    const ratio = c.num(go.ratio, `${path}.ratio`, -L.maxGearRatio, L.maxGearRatio);
    if (ratio === 0 || Math.abs(ratio) < 1 / L.maxGearRatio) c.error(`${path}.ratio`, 'out-of-range', `|ratio| must be within [1/${L.maxGearRatio}, ${L.maxGearRatio}].`);
    return { id: gid, jointA, jointB, ratio };
  });

  const sensorIds = new Set<string>();
  const sensors: SensorGene[] = rawSensors.map((s, i) => buildSensor(c, s, `sensors[${i}]`, sensorIds, partIds, jointIds));
  const controllerIds = new Set<string>();
  const controllers: ControllerGene[] = rawControllers.map((s, i) => buildController(c, s, `controllers[${i}]`, controllerIds, sensorIdsDeclared));

  const lineage = buildLineage(c, o.lineage);
  let meta: Record<string, string | number | boolean> | undefined;
  if (o.meta !== undefined) {
    if (!isPlainObject(o.meta)) c.error('meta', 'type', 'meta must be an object.');
    else {
      meta = {};
      const keys = Object.keys(o.meta);
      if (keys.length > GENOME_STRING_LIMITS.metaKeys) c.error('meta', 'too-many', `meta has more than ${GENOME_STRING_LIMITS.metaKeys} keys.`);
      for (const k of keys.slice(0, GENOME_STRING_LIMITS.metaKeys)) {
        if (DANGEROUS_KEYS.has(k)) { c.warning(`meta.${k}`, 'dangerous-key', `Removed key "${k}".`); continue; }
        if (k.length > GENOME_STRING_LIMITS.id) { c.error('meta', 'too-long', 'meta key too long.'); continue; }
        const mv = o.meta[k];
        if (typeof mv === 'string') { if (mv.length > GENOME_STRING_LIMITS.metaString) c.error(`meta.${k}`, 'too-long', 'meta value too long.'); else meta[k] = mv; }
        else if (typeof mv === 'boolean') meta[k] = mv;
        else if (isFiniteNumber(mv)) meta[k] = mv;
        else c.error(`meta.${k}`, 'type', 'meta values must be strings, finite numbers or booleans.');
      }
    }
  }
  const g: Genome = { formatVersion: GENOME_FORMAT_VERSION, id, parts, joints, gears, sensors, controllers, lineage };
  if (name !== undefined) g.name = name;
  if (meta !== undefined) g.meta = meta;
  return g;
}

function buildPart(c: Ctx, v: unknown, path: string, ids: Set<string>): PartGene {
  const kind = isPlainObject(v) ? c.oneOf(v.kind, `${path}.kind`, PART_KINDS) : 'beam';
  const o = c.obj(v, path, [...PART_COMMON, ...(PART_EXTRA[kind] ?? [])]);
  if (!o) return { id: '', kind: 'beam', x: 0, y: 0, angle: 0, density: L.minDensity, friction: 0, restitution: 0, layer: 0, length: L.minDimension, thickness: L.minDimension };
  const id = c.str(o.id, `${path}.id`, GENOME_STRING_LIMITS.id);
  c.unique(ids, id, `${path}.id`);
  const dim = (k: string) => c.num(o[k], `${path}.${k}`, L.minDimension, L.maxDimension);
  const base = {
    id,
    x: c.num(o.x, `${path}.x`, -GENOME_MAX_COORD, GENOME_MAX_COORD),
    y: c.num(o.y, `${path}.y`, -GENOME_MAX_COORD, GENOME_MAX_COORD),
    angle: c.num(o.angle, `${path}.angle`, -MAX_ANGLE, MAX_ANGLE),
    density: c.num(o.density, `${path}.density`, L.minDensity, L.maxDensity),
    friction: c.num(o.friction, `${path}.friction`, 0, L.maxFriction),
    restitution: c.num(o.restitution, `${path}.restitution`, 0, L.maxRestitution),
    layer: c.int(o.layer, `${path}.layer`, 0, L.maxLayers - 1),
  };
  switch (kind) {
    case 'beam': return { ...base, kind, length: dim('length'), thickness: dim('thickness') };
    case 'plate': return { ...base, kind, width: dim('width'), height: dim('height') };
    case 'wheel': return { ...base, kind, radius: dim('radius') };
    case 'weight': return { ...base, kind, radius: dim('radius') };
    case 'gear': return { ...base, kind, radius: dim('radius'), teeth: c.int(o.teeth, `${path}.teeth`, 3, MAX_GEAR_TEETH) };
    case 'cam': {
      const baseRadius = dim('baseRadius');
      const lobeRadius = c.num(o.lobeRadius, `${path}.lobeRadius`, 0, L.maxDimension);
      const eccentricity = c.num(o.eccentricity, `${path}.eccentricity`, -L.maxDimension, L.maxDimension);
      return { ...base, kind, baseRadius, lobeRadius, eccentricity };
    }
    case 'polygon': {
      const raw = c.arr(o.vertices, `${path}.vertices`, L.maxPolygonVertices);
      if (raw.length < 3) c.error(`${path}.vertices`, 'too-few', 'A polygon needs at least 3 vertices.');
      const vertices = raw.map((p, i) => c.vec(p, `${path}.vertices[${i}]`, L.maxDimension));
      let a = 0;
      for (let i = 0; i < vertices.length; i++) { const p = vertices[i], q = vertices[(i + 1) % vertices.length]; a += p.x * q.y - q.x * p.y; }
      if (vertices.length >= 3 && !(Math.abs(a / 2) >= L.minDimension * L.minDimension * 0.01)) c.error(`${path}.vertices`, 'degenerate', 'Polygon has (near) zero area.');
      else if (a < 0) c.warning(`${path}.vertices`, 'winding', 'Polygon vertices are clockwise (expected counter-clockwise).');
      return { ...base, kind, vertices };
    }
  }
}

function buildBodyRef(c: Ctx, v: unknown, path: string, partIds: Set<string>): BodyRef {
  if (isPlainObject(v) && 'part' in v) {
    c.obj(v, path, ['part']);
    const p = c.str(v.part, `${path}.part`, GENOME_STRING_LIMITS.id);
    if (p && !partIds.has(p)) c.error(`${path}.part`, 'bad-reference', `Unknown part "${p}".`);
    return { part: p };
  }
  if (isPlainObject(v) && 'mount' in v) {
    c.obj(v, path, ['mount']);
    return { mount: c.str(v.mount, `${path}.mount`, GENOME_STRING_LIMITS.id) };
  }
  c.error(path, 'type', `${path} must be {part} or {mount}.`);
  return { part: '' };
}

function buildMotor(c: Ctx, v: unknown, path: string, controllers: Set<string>): MotorGene | null {
  if (v === null || v === undefined) return null;
  const o = c.obj(v, path, ['mode', 'maxTorque', 'maxSpeed', 'controller']);
  if (!o) return null;
  const controller = c.str(o.controller, `${path}.controller`, GENOME_STRING_LIMITS.id);
  if (controller && !controllers.has(controller)) c.error(`${path}.controller`, 'bad-reference', `Unknown controller "${controller}".`);
  return {
    mode: c.oneOf(o.mode, `${path}.mode`, ['velocity', 'position'] as const),
    maxTorque: c.num(o.maxTorque, `${path}.maxTorque`, 0, L.maxMotorTorque),
    maxSpeed: c.num(o.maxSpeed, `${path}.maxSpeed`, 0, L.maxMotorSpeed),
    controller,
  };
}

function buildLimits(c: Ctx, v: unknown, path: string, bound: number): [number, number] {
  const a = c.arr(v, path, 2);
  if (a.length !== 2) { c.error(path, 'type', `${path} must be [min, max].`); return [0, 0]; }
  const lo = c.num(a[0], `${path}[0]`, -bound, bound), hi = c.num(a[1], `${path}[1]`, -bound, bound);
  if (lo > hi) c.error(path, 'bad-range', `${path}: min > max.`);
  return [lo, hi];
}

function buildJoint(c: Ctx, v: unknown, path: string, ids: Set<string>, partIds: Set<string>, controllers: Set<string>): JointGene {
  const kind = isPlainObject(v) ? c.oneOf(v.kind, `${path}.kind`, JOINT_KINDS) : 'weld';
  const common = ['id', 'kind', 'a', 'b', 'anchorA', 'anchorB', 'breakForce'];
  const extra: Record<string, string[]> = {
    revolute: ['limits', 'motor', 'stiffness', 'damping', 'restAngle'],
    prismatic: ['axis', 'limits', 'motor', 'stiffness', 'damping', 'restPosition'],
    weld: [], spring: ['restLength', 'stiffness', 'damping'], distance: ['length', 'rope'],
  };
  const o = c.obj(v, path, [...common, ...extra[kind]]);
  if (!o) return { id: '', kind: 'weld', a: { part: '' }, b: { part: '' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 } };
  const id = c.str(o.id, `${path}.id`, GENOME_STRING_LIMITS.id);
  c.unique(ids, id, `${path}.id`);
  const a = buildBodyRef(c, o.a, `${path}.a`, partIds);
  const b = buildBodyRef(c, o.b, `${path}.b`, partIds);
  if ('part' in a && 'part' in b && a.part && a.part === b.part) c.error(path, 'self-joint', 'Joint connects a part to itself.');
  if ('mount' in a && 'mount' in b) c.error(path, 'mount-to-mount', 'Joint connects two mounts.');
  const base: { id: string; a: BodyRef; b: BodyRef; anchorA: Vec2; anchorB: Vec2; breakForce?: number | null } = {
    id, a, b, anchorA: c.vec(o.anchorA, `${path}.anchorA`), anchorB: c.vec(o.anchorB, `${path}.anchorB`),
  };
  if (o.breakForce === null) base.breakForce = null;
  else if (o.breakForce !== undefined) base.breakForce = c.num(o.breakForce, `${path}.breakForce`, 0, 1e9);
  const optStiff = (k: string, max: number) => c.optNum(o[k], `${path}.${k}`, 0, max);
  switch (kind) {
    case 'revolute': {
      const j: JointGene = { ...base, kind };
      if (o.limits === null) j.limits = null;
      else if (o.limits !== undefined) j.limits = buildLimits(c, o.limits, `${path}.limits`, 4 * Math.PI);
      if (o.motor !== undefined) j.motor = buildMotor(c, o.motor, `${path}.motor`, controllers);
      const s = optStiff('stiffness', L.maxSpringStiffness); if (s !== undefined) j.stiffness = s;
      const d = optStiff('damping', L.maxSpringDamping); if (d !== undefined) j.damping = d;
      const r = c.optNum(o.restAngle, `${path}.restAngle`, -4 * Math.PI, 4 * Math.PI); if (r !== undefined) j.restAngle = r;
      return j;
    }
    case 'prismatic': {
      const axis = c.vec(o.axis, `${path}.axis`, 10);
      if (Math.hypot(axis.x, axis.y) < 1e-6) c.error(`${path}.axis`, 'degenerate', 'Prismatic axis must be non-zero.');
      const j: JointGene = { ...base, kind, axis, limits: buildLimits(c, o.limits, `${path}.limits`, 2 * L.maxDimension) };
      if (o.motor !== undefined) j.motor = buildMotor(c, o.motor, `${path}.motor`, controllers);
      const s = optStiff('stiffness', L.maxSpringStiffness); if (s !== undefined) j.stiffness = s;
      const d = optStiff('damping', L.maxSpringDamping); if (d !== undefined) j.damping = d;
      const r = c.optNum(o.restPosition, `${path}.restPosition`, -2 * L.maxDimension, 2 * L.maxDimension); if (r !== undefined) j.restPosition = r;
      return j;
    }
    case 'weld': return { ...base, kind };
    case 'spring': return {
      ...base, kind,
      restLength: c.num(o.restLength, `${path}.restLength`, 0, 4 * L.maxDimension),
      stiffness: c.num(o.stiffness, `${path}.stiffness`, 0, L.maxSpringStiffness),
      damping: c.num(o.damping, `${path}.damping`, 0, L.maxSpringDamping),
    };
    case 'distance': {
      const j: JointGene = { ...base, kind, length: c.num(o.length, `${path}.length`, 1e-4, 4 * L.maxDimension) };
      if (o.rope !== undefined) j.rope = c.bool(o.rope, `${path}.rope`);
      return j;
    }
  }
}

function buildSensor(c: Ctx, v: unknown, path: string, ids: Set<string>, parts: Set<string>, joints: Set<string>): SensorGene {
  const kind = isPlainObject(v) ? c.oneOf(v.kind, `${path}.kind`, ['contact', 'distance', 'jointAngle', 'tilt', 'speed'] as const) : 'contact';
  const extra: Record<string, string[]> = { contact: ['part'], distance: ['part', 'origin', 'direction', 'range'], jointAngle: ['joint'], tilt: ['part'], speed: ['part'] };
  const o = c.obj(v, path, ['id', 'kind', ...extra[kind]]);
  if (!o) return { id: '', kind: 'contact', part: '' };
  const id = c.str(o.id, `${path}.id`, GENOME_STRING_LIMITS.id);
  c.unique(ids, id, `${path}.id`);
  const partRef = () => {
    const p = c.str(o.part, `${path}.part`, GENOME_STRING_LIMITS.id);
    if (p && !parts.has(p)) c.error(`${path}.part`, 'bad-reference', `Unknown part "${p}".`);
    return p;
  };
  switch (kind) {
    case 'contact': return { id, kind, part: partRef() };
    case 'tilt': return { id, kind, part: partRef() };
    case 'speed': return { id, kind, part: partRef() };
    case 'distance': return {
      id, kind, part: partRef(), origin: c.vec(o.origin, `${path}.origin`, L.maxDimension),
      direction: c.num(o.direction, `${path}.direction`, -MAX_ANGLE, MAX_ANGLE),
      range: c.num(o.range, `${path}.range`, 1e-3, 100),
    };
    case 'jointAngle': {
      const j = c.str(o.joint, `${path}.joint`, GENOME_STRING_LIMITS.id);
      if (j && !joints.has(j)) c.error(`${path}.joint`, 'bad-reference', `Unknown joint "${j}".`);
      return { id, kind, joint: j };
    }
  }
}

function buildController(c: Ctx, v: unknown, path: string, ids: Set<string>, sensors: Set<string>): ControllerGene {
  const kind = isPlainObject(v) ? c.oneOf(v.kind, `${path}.kind`, CONTROLLER_KINDS) : 'constant';
  const extra: Record<string, string[]> = {
    constant: ['value'], oscillator: ['waveform', 'amplitude', 'frequency', 'phase', 'offset'],
    neuron: ['inputs', 'bias', 'tau'], threshold: ['sensor', 'threshold', 'hysteresis', 'low', 'high'], sequence: ['steps', 'loop'],
  };
  const o = c.obj(v, path, ['id', 'kind', ...extra[kind]]);
  if (!o) return { id: '', kind: 'constant', value: 0 };
  const id = c.str(o.id, `${path}.id`, GENOME_STRING_LIMITS.id);
  c.unique(ids, id, `${path}.id`);
  const sensorRef = (sv: unknown, p: string) => {
    const s = c.str(sv, p, GENOME_STRING_LIMITS.id);
    if (s && !sensors.has(s)) c.error(p, 'bad-reference', `Unknown sensor "${s}".`);
    return s;
  };
  const sig = (k: string) => c.num(o[k], `${path}.${k}`, -1, 1);
  switch (kind) {
    case 'constant': return { id, kind, value: sig('value') };
    case 'oscillator': return {
      id, kind, waveform: c.oneOf(o.waveform, `${path}.waveform`, ['sine', 'square', 'triangle'] as const),
      amplitude: c.num(o.amplitude, `${path}.amplitude`, 0, 1), frequency: c.num(o.frequency, `${path}.frequency`, 0, L.maxFrequency),
      phase: c.num(o.phase, `${path}.phase`, -MAX_ANGLE, MAX_ANGLE), offset: sig('offset'),
    };
    case 'neuron': {
      const inputs = c.arr(o.inputs, `${path}.inputs`, L.maxNeuronInputs).map((iv, i) => {
        const ip = `${path}.inputs[${i}]`;
        const io = c.obj(iv, ip, ['sensor', 'weight']);
        if (!io) return { sensor: '', weight: 0 };
        return { sensor: sensorRef(io.sensor, `${ip}.sensor`), weight: c.num(io.weight, `${ip}.weight`, -100, 100) };
      });
      const n: ControllerGene = { id, kind, inputs, bias: c.num(o.bias, `${path}.bias`, -100, 100) };
      const tau = c.optNum(o.tau, `${path}.tau`, 0, 100); if (tau !== undefined) n.tau = tau;
      return n;
    }
    case 'threshold': return {
      id, kind, sensor: sensorRef(o.sensor, `${path}.sensor`), threshold: c.num(o.threshold, `${path}.threshold`, -10, 10),
      hysteresis: c.num(o.hysteresis, `${path}.hysteresis`, 0, 10), low: sig('low'), high: sig('high'),
    };
    case 'sequence': {
      const steps = c.arr(o.steps, `${path}.steps`, L.maxSequenceSteps).map((sv, i) => {
        const sp = `${path}.steps[${i}]`;
        const so = c.obj(sv, sp, ['duration', 'value']);
        if (!so) return { duration: 1, value: 0 };
        return { duration: c.num(so.duration, `${sp}.duration`, 1e-3, 600), value: c.num(so.value, `${sp}.value`, -1, 1) };
      });
      if (steps.length === 0) c.error(`${path}.steps`, 'too-few', 'A sequence needs at least one step.');
      return { id, kind, steps, loop: c.bool(o.loop, `${path}.loop`) };
    }
  }
}

function buildLineage(c: Ctx, v: unknown): Lineage {
  const o = c.obj(v, 'lineage', ['parents', 'generation', 'operator', 'experiment']);
  if (!o) return { parents: [], generation: 0, operator: 'import' };
  const parents = c.arr(o.parents, 'lineage.parents', GENOME_STRING_LIMITS.parents).map((p, i) => c.str(p, `lineage.parents[${i}]`, GENOME_STRING_LIMITS.id));
  const l: Lineage = {
    parents,
    generation: c.int(o.generation, 'lineage.generation', 0, 1e9),
    operator: c.str(o.operator, 'lineage.operator', GENOME_STRING_LIMITS.operator, true),
  };
  if (o.experiment !== undefined) l.experiment = c.str(o.experiment, 'lineage.experiment', GENOME_STRING_LIMITS.operator, true);
  return l;
}
