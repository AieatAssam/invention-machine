/**
 * Genome validation: structural (types, finiteness, ids, references,
 * GENOME_LIMITS, geometry sanity) and challenge context (allowed kinds,
 * budgets, envelope, mounts, joint geometric consistency, connectivity).
 * Never throws.
 */
import { CONTROLLER_KINDS, GENOME_FORMAT_VERSION, GENOME_LIMITS, JOINT_KINDS, PART_KINDS } from '../core';
import type {
  ControllerGene, Genome, GenomeContext, JointGene, MotorGene, PartGene, SensorGene, ValidationIssue, Vec2,
} from '../core';
import {
  ANCHOR_TOLERANCE, JOINT_TOLERANCE, MAX_DIM, MAX_RADIUS, MAX_TEETH, MIN_DIM, MIN_POLY_EDGE, MIN_TEETH, MOUNT_ANCHOR_TOLERANCE,
  genomeMass, genomeMaterialArea, isConvexCCW, partAABB, partArea, partBoundingRadius, pointPartDistance, polygonCentroid,
  partWorldOutline,
} from './geometry';
import { boxesOverlap, convexHull, cross, dist, isNum, len, sub } from './math';
import { sceneryViolations } from './mountGeom';
import {
  type GenomeContextExt, ID_RE, anchorBuild, effectiveLimits, isCoincident, isMountRef, isPartRef, mountAllows,
  mountCapacity, mountMap, partComponents,
} from './util';

const L = GENOME_LIMITS;
export const MAX_COORD = 1000;
export const MAX_SENSOR_RANGE = 50;
export const MAX_BREAK_FORCE = 1e8;
export const MAX_META_KEYS = 64;
export const MAX_STRING = 256;
export const SENSOR_KINDS = ['contact', 'distance', 'jointAngle', 'tilt', 'speed'] as const;
export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

type Issues = ValidationIssue[];
const E = (out: Issues, code: string, message: string, path?: string) => out.push({ severity: 'error', code, message, ...(path ? { path } : {}) });
const W = (out: Issues, code: string, message: string, path?: string) => out.push({ severity: 'warning', code, message, ...(path ? { path } : {}) });

const inRange = (x: unknown, lo: number, hi: number): x is number => isNum(x) && x >= lo && x <= hi;
const isVec = (v: unknown): v is Vec2 => !!v && typeof v === 'object' && isNum((v as Vec2).x) && isNum((v as Vec2).y);

function checkNum(out: Issues, x: unknown, lo: number, hi: number, path: string, code = 'range'): boolean {
  if (!isNum(x)) { E(out, 'not-finite', `${path} must be a finite number`, path); return false; }
  if (x < lo || x > hi) { E(out, code, `${path}=${x} outside [${lo}, ${hi}]`, path); return false; }
  return true;
}

// ───────────────────────── parts ─────────────────────────

function validatePart(out: Issues, p: PartGene, i: number): void {
  const path = `parts[${i}]`;
  if (!p || typeof p !== 'object') { E(out, 'type', `${path} must be an object`, path); return; }
  if (!(PART_KINDS as readonly string[]).includes(p.kind)) { E(out, 'part-kind', `${path}.kind '${String(p.kind)}' unknown`, `${path}.kind`); return; }
  checkNum(out, p.x, -MAX_COORD, MAX_COORD, `${path}.x`);
  checkNum(out, p.y, -MAX_COORD, MAX_COORD, `${path}.y`);
  checkNum(out, p.angle, -MAX_COORD, MAX_COORD, `${path}.angle`);
  checkNum(out, p.density, L.minDensity, L.maxDensity, `${path}.density`);
  checkNum(out, p.friction, 0, L.maxFriction, `${path}.friction`);
  checkNum(out, p.restitution, 0, L.maxRestitution, `${path}.restitution`);
  if (!Number.isInteger(p.layer) || p.layer < 0 || p.layer >= L.maxLayers) E(out, 'layer', `${path}.layer must be an integer 0..${L.maxLayers - 1}`, `${path}.layer`);
  switch (p.kind) {
    case 'beam': checkNum(out, p.length, MIN_DIM, MAX_DIM, `${path}.length`, 'dimension'); checkNum(out, p.thickness, MIN_DIM, MAX_DIM, `${path}.thickness`, 'dimension'); break;
    case 'plate': checkNum(out, p.width, MIN_DIM, MAX_DIM, `${path}.width`, 'dimension'); checkNum(out, p.height, MIN_DIM, MAX_DIM, `${path}.height`, 'dimension'); break;
    case 'wheel': case 'weight': checkNum(out, p.radius, MIN_DIM, MAX_RADIUS, `${path}.radius`, 'dimension'); break;
    case 'gear':
      checkNum(out, p.radius, MIN_DIM, MAX_RADIUS, `${path}.radius`, 'dimension');
      if (!Number.isInteger(p.teeth) || p.teeth < MIN_TEETH || p.teeth > MAX_TEETH) E(out, 'teeth', `${path}.teeth must be an integer ${MIN_TEETH}..${MAX_TEETH}`, `${path}.teeth`);
      break;
    case 'cam':
      if (checkNum(out, p.baseRadius, MIN_DIM, MAX_RADIUS, `${path}.baseRadius`, 'dimension')) {
        checkNum(out, p.lobeRadius, MIN_DIM, p.baseRadius, `${path}.lobeRadius`, 'dimension');
        checkNum(out, p.eccentricity, 0, p.baseRadius, `${path}.eccentricity`, 'dimension');
      }
      break;
    case 'polygon': {
      const vs = p.vertices;
      if (!Array.isArray(vs) || vs.length < 3 || vs.length > L.maxPolygonVertices) { E(out, 'polygon-vertices', `${path}.vertices must have 3..${L.maxPolygonVertices} points`, `${path}.vertices`); break; }
      if (!vs.every(isVec)) { E(out, 'not-finite', `${path}.vertices must be finite points`, `${path}.vertices`); break; }
      if (!isConvexCCW(vs)) { E(out, 'polygon-convex', `${path} must be strictly convex and counter-clockwise`, `${path}.vertices`); break; }
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const v of vs) { minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y); }
      if (maxX - minX < MIN_DIM || maxY - minY < MIN_DIM || maxX - minX > MAX_DIM || maxY - minY > MAX_DIM) E(out, 'dimension', `${path} extents must be within [${MIN_DIM}, ${MAX_DIM}] m`, `${path}.vertices`);
      for (let k = 0; k < vs.length; k++) if (dist(vs[k], vs[(k + 1) % vs.length]) < MIN_POLY_EDGE) { E(out, 'polygon-edge', `${path} has a degenerate edge`, `${path}.vertices`); break; }
      const c = polygonCentroid(vs);
      if (len(c) > 1e-3 + 1e-3 * partBoundingRadius(p)) E(out, 'polygon-centroid', `${path} vertices must be expressed about the centroid`, `${path}.vertices`);
      break;
    }
  }
}

// ───────────────────────── joints ─────────────────────────

function validateMotor(out: Issues, m: MotorGene, path: string, controllers: Set<string>, hasLimits: boolean): void {
  if (!m || typeof m !== 'object') { E(out, 'type', `${path} must be an object`, path); return; }
  if (m.mode !== 'velocity' && m.mode !== 'position') E(out, 'motor-mode', `${path}.mode invalid`, `${path}.mode`);
  if (m.mode === 'position' && !hasLimits) E(out, 'motor-position-limits', `${path}: position mode needs joint limits`, `${path}.mode`);
  if (!isNum(m.maxTorque) || m.maxTorque <= 0 || m.maxTorque > L.maxMotorTorque) E(out, 'motor-torque', `${path}.maxTorque must be in (0, ${L.maxMotorTorque}]`, `${path}.maxTorque`);
  if (!isNum(m.maxSpeed) || m.maxSpeed <= 0 || m.maxSpeed > L.maxMotorSpeed) E(out, 'motor-speed', `${path}.maxSpeed must be in (0, ${L.maxMotorSpeed}]`, `${path}.maxSpeed`);
  if (typeof m.controller !== 'string' || !controllers.has(m.controller)) E(out, 'ref', `${path}.controller '${String(m.controller)}' does not exist`, `${path}.controller`);
}

function validateJoint(out: Issues, j: JointGene, i: number, parts: Map<string, PartGene>, controllers: Set<string>): void {
  const path = `joints[${i}]`;
  if (!j || typeof j !== 'object') { E(out, 'type', `${path} must be an object`, path); return; }
  if (!(JOINT_KINDS as readonly string[]).includes(j.kind)) { E(out, 'joint-kind', `${path}.kind '${String(j.kind)}' unknown`, `${path}.kind`); return; }
  for (const side of ['a', 'b'] as const) {
    const r = j[side];
    if (!r || typeof r !== 'object' || (!isPartRef(r) && !isMountRef(r))) { E(out, 'ref', `${path}.${side} must be {part} or {mount}`, `${path}.${side}`); continue; }
    if (isPartRef(r) && !parts.has(r.part)) E(out, 'ref', `${path}.${side} references missing part '${r.part}'`, `${path}.${side}`);
  }
  if (j.a && j.b) {
    if (isMountRef(j.a) && isMountRef(j.b)) E(out, 'joint-mounts', `${path} joins two mounts`, path);
    if (isPartRef(j.a) && isPartRef(j.b) && j.a.part === j.b.part) E(out, 'joint-self', `${path} joins a part to itself`, path);
  }
  for (const side of ['anchorA', 'anchorB'] as const) {
    const v = j[side];
    if (!isVec(v)) { E(out, 'not-finite', `${path}.${side} must be a finite point`, `${path}.${side}`); continue; }
    if (len(v) > 2 * MAX_DIM) E(out, 'anchor-range', `${path}.${side} too far from body origin`, `${path}.${side}`);
    const ref = side === 'anchorA' ? j.a : j.b;
    if (ref && isPartRef(ref)) {
      const p = parts.get(ref.part);
      if (p && pointPartDistance(p, v) > ANCHOR_TOLERANCE) E(out, 'anchor-outside', `${path}.${side} lies outside part '${p.id}'`, `${path}.${side}`);
    } else if (ref && isMountRef(ref) && len(v) > MOUNT_ANCHOR_TOLERANCE) {
      E(out, 'anchor-mount', `${path}.${side} must be within ${MOUNT_ANCHOR_TOLERANCE} m of the mount point`, `${path}.${side}`);
    }
  }
  if (j.breakForce !== undefined && j.breakForce !== null && !(isNum(j.breakForce) && j.breakForce > 0 && j.breakForce <= MAX_BREAK_FORCE)) {
    E(out, 'range', `${path}.breakForce must be null or in (0, ${MAX_BREAK_FORCE}]`, `${path}.breakForce`);
  }
  const optRange = (x: unknown, lo: number, hi: number, p: string) => { if (x !== undefined) checkNum(out, x, lo, hi, p); };
  switch (j.kind) {
    case 'revolute': {
      const lim = j.limits;
      const hasLimits = lim !== undefined && lim !== null;
      if (hasLimits) {
        if (!Array.isArray(lim) || lim.length !== 2 || !inRange(lim[0], -Math.PI, 0) || !inRange(lim[1], 0, Math.PI)) {
          E(out, 'limits', `${path}.limits must be [lo, hi] with -π ≤ lo ≤ 0 ≤ hi ≤ π`, `${path}.limits`);
        }
      }
      optRange(j.stiffness, 0, L.maxSpringStiffness, `${path}.stiffness`);
      optRange(j.damping, 0, L.maxSpringDamping, `${path}.damping`);
      optRange(j.restAngle, -Math.PI, Math.PI, `${path}.restAngle`);
      if (j.motor !== undefined && j.motor !== null) validateMotor(out, j.motor, `${path}.motor`, controllers, hasLimits);
      break;
    }
    case 'prismatic': {
      if (!isVec(j.axis) || Math.abs(len(j.axis) - 1) > 1e-3) E(out, 'axis', `${path}.axis must be a unit vector`, `${path}.axis`);
      const lim = j.limits;
      if (!Array.isArray(lim) || lim.length !== 2 || !inRange(lim[0], -MAX_DIM, 0) || !inRange(lim[1], 0, MAX_DIM)) {
        E(out, 'limits', `${path}.limits must be [lo, hi] with -${MAX_DIM} ≤ lo ≤ 0 ≤ hi ≤ ${MAX_DIM}`, `${path}.limits`);
      }
      optRange(j.stiffness, 0, L.maxSpringStiffness, `${path}.stiffness`);
      optRange(j.damping, 0, L.maxSpringDamping, `${path}.damping`);
      optRange(j.restPosition, -MAX_DIM, MAX_DIM, `${path}.restPosition`);
      if (j.motor !== undefined && j.motor !== null) validateMotor(out, j.motor, `${path}.motor`, controllers, true);
      break;
    }
    case 'weld': break;
    case 'spring':
      checkNum(out, j.restLength, 0, 2 * MAX_DIM, `${path}.restLength`);
      checkNum(out, j.stiffness, 0, L.maxSpringStiffness, `${path}.stiffness`);
      checkNum(out, j.damping, 0, L.maxSpringDamping, `${path}.damping`);
      if (isNum(j.stiffness) && isNum(j.damping) && j.stiffness <= 0 && j.damping <= 0) E(out, 'spring-inert', `${path} has neither stiffness nor damping`, path);
      break;
    case 'distance':
      checkNum(out, j.length, 0, 2 * MAX_DIM, `${path}.length`);
      if (j.rope !== undefined && typeof j.rope !== 'boolean') E(out, 'type', `${path}.rope must be boolean`, `${path}.rope`);
      break;
  }
}

// ───────────────────────── sensors & controllers ─────────────────────────

function validateSensor(out: Issues, s: SensorGene, i: number, parts: Map<string, PartGene>, joints: Set<string>): void {
  const path = `sensors[${i}]`;
  if (!s || typeof s !== 'object') { E(out, 'type', `${path} must be an object`, path); return; }
  if (!(SENSOR_KINDS as readonly string[]).includes(s.kind)) { E(out, 'sensor-kind', `${path}.kind unknown`, `${path}.kind`); return; }
  if (s.kind === 'jointAngle') {
    if (typeof s.joint !== 'string' || !joints.has(s.joint)) E(out, 'ref', `${path}.joint references a missing joint`, `${path}.joint`);
    return;
  }
  const p = typeof s.part === 'string' ? parts.get(s.part) : undefined;
  if (!p) { E(out, 'ref', `${path}.part references a missing part`, `${path}.part`); }
  if (s.kind === 'distance') {
    if (!isVec(s.origin)) E(out, 'not-finite', `${path}.origin must be a finite point`, `${path}.origin`);
    else if (p && pointPartDistance(p, s.origin) > ANCHOR_TOLERANCE) E(out, 'anchor-outside', `${path}.origin lies outside its part`, `${path}.origin`);
    checkNum(out, s.direction, -MAX_COORD, MAX_COORD, `${path}.direction`);
    if (!isNum(s.range) || s.range <= 0 || s.range > MAX_SENSOR_RANGE) E(out, 'range', `${path}.range must be in (0, ${MAX_SENSOR_RANGE}]`, `${path}.range`);
  }
}

function validateController(out: Issues, c: ControllerGene, i: number, sensors: Set<string>): void {
  const path = `controllers[${i}]`;
  if (!c || typeof c !== 'object') { E(out, 'type', `${path} must be an object`, path); return; }
  switch (c.kind) {
    case 'constant': checkNum(out, c.value, -1, 1, `${path}.value`); break;
    case 'oscillator':
      if (c.waveform !== 'sine' && c.waveform !== 'square' && c.waveform !== 'triangle') E(out, 'waveform', `${path}.waveform invalid`, `${path}.waveform`);
      checkNum(out, c.amplitude, 0, 1, `${path}.amplitude`);
      if (!isNum(c.frequency) || c.frequency <= 0 || c.frequency > L.maxFrequency) E(out, 'range', `${path}.frequency must be in (0, ${L.maxFrequency}]`, `${path}.frequency`);
      checkNum(out, c.phase, -MAX_COORD, MAX_COORD, `${path}.phase`);
      checkNum(out, c.offset, -1, 1, `${path}.offset`);
      break;
    case 'neuron':
      if (!Array.isArray(c.inputs) || c.inputs.length > L.maxNeuronInputs) { E(out, 'neuron-inputs', `${path}.inputs must have ≤ ${L.maxNeuronInputs} entries`, `${path}.inputs`); break; }
      c.inputs.forEach((inp, k) => {
        if (!inp || typeof inp !== 'object' || typeof inp.sensor !== 'string' || !sensors.has(inp.sensor)) E(out, 'ref', `${path}.inputs[${k}].sensor missing`, `${path}.inputs[${k}]`);
        else checkNum(out, inp.weight, -5, 5, `${path}.inputs[${k}].weight`);
      });
      checkNum(out, c.bias, -5, 5, `${path}.bias`);
      if (c.tau !== undefined) checkNum(out, c.tau, 0, 10, `${path}.tau`);
      break;
    case 'threshold':
      if (typeof c.sensor !== 'string' || !sensors.has(c.sensor)) E(out, 'ref', `${path}.sensor missing`, `${path}.sensor`);
      checkNum(out, c.threshold, -1, 1, `${path}.threshold`);
      checkNum(out, c.hysteresis, 0, 1, `${path}.hysteresis`);
      checkNum(out, c.low, -1, 1, `${path}.low`);
      checkNum(out, c.high, -1, 1, `${path}.high`);
      break;
    case 'sequence':
      if (!Array.isArray(c.steps) || c.steps.length < 1 || c.steps.length > L.maxSequenceSteps) { E(out, 'sequence-steps', `${path}.steps must have 1..${L.maxSequenceSteps} entries`, `${path}.steps`); break; }
      c.steps.forEach((st, k) => {
        if (!st || typeof st !== 'object') { E(out, 'type', `${path}.steps[${k}] must be an object`, `${path}.steps[${k}]`); return; }
        checkNum(out, st.duration, 0.02, 30, `${path}.steps[${k}].duration`);
        checkNum(out, st.value, -1, 1, `${path}.steps[${k}].value`);
      });
      if (typeof c.loop !== 'boolean') E(out, 'type', `${path}.loop must be boolean`, `${path}.loop`);
      break;
    default: E(out, 'controller-kind', `${path}.kind unknown`, `${path}.kind`);
  }
}

// ───────────────────────── structure ─────────────────────────

/** Context-free validation: shape, finiteness, ids, references, GENOME_LIMITS. */
export function validateStructure(g: Genome): ValidationIssue[] {
  const out: Issues = [];
  try {
    if (!g || typeof g !== 'object') { E(out, 'type', 'genome must be an object'); return out; }
    if (g.formatVersion !== GENOME_FORMAT_VERSION) E(out, 'format-version', `formatVersion must be ${GENOME_FORMAT_VERSION}`, 'formatVersion');
    if (typeof g.id !== 'string' || !ID_RE.test(g.id)) E(out, 'id', 'genome id must match [A-Za-z0-9_.-]{1,64}', 'id');
    if (g.name !== undefined && (typeof g.name !== 'string' || g.name.length > MAX_STRING)) E(out, 'name', `name must be a string ≤ ${MAX_STRING} chars`, 'name');
    const arrays: [keyof Genome, number][] = [['parts', L.maxParts], ['joints', L.maxJoints], ['gears', L.maxGears], ['sensors', L.maxSensors], ['controllers', L.maxControllers]];
    let ok = true;
    for (const [k, max] of arrays) {
      const a = g[k];
      if (!Array.isArray(a)) { E(out, 'type', `${k} must be an array`, k); ok = false; }
      else if (a.length > max) { E(out, 'limit', `${k}: ${a.length} > ${max}`, k); ok = false; }
    }
    const lin = g.lineage;
    if (!lin || typeof lin !== 'object') E(out, 'lineage', 'lineage must be an object', 'lineage');
    else {
      if (!Array.isArray(lin.parents) || lin.parents.length > 16 || !lin.parents.every((p) => typeof p === 'string' && p.length <= 64)) E(out, 'lineage', 'lineage.parents must be ≤16 id strings', 'lineage.parents');
      if (!Number.isInteger(lin.generation) || lin.generation < 0) E(out, 'lineage', 'lineage.generation must be a non-negative integer', 'lineage.generation');
      if (typeof lin.operator !== 'string' || lin.operator.length > MAX_STRING) E(out, 'lineage', 'lineage.operator must be a string', 'lineage.operator');
      if (lin.experiment !== undefined && (typeof lin.experiment !== 'string' || lin.experiment.length > MAX_STRING)) E(out, 'lineage', 'lineage.experiment must be a string', 'lineage.experiment');
    }
    if (g.meta !== undefined) {
      if (!g.meta || typeof g.meta !== 'object' || Array.isArray(g.meta)) E(out, 'meta', 'meta must be an object', 'meta');
      else {
        const keys = Object.keys(g.meta);
        if (keys.length > MAX_META_KEYS) E(out, 'meta', `meta has more than ${MAX_META_KEYS} keys`, 'meta');
        for (const k of keys.slice(0, MAX_META_KEYS)) {
          const v = (g.meta as Record<string, unknown>)[k];
          if (FORBIDDEN_KEYS.has(k) || k.length > 64) E(out, 'meta', `meta key '${k}' not allowed`, `meta.${k}`);
          else if (!(typeof v === 'boolean' || isNum(v) || (typeof v === 'string' && v.length <= MAX_STRING))) E(out, 'meta', `meta.${k} must be a finite number, boolean or short string`, `meta.${k}`);
        }
      }
    }
    if (!ok) return out;

    // ids
    const seen = new Set<string>();
    const checkIds = (arr: { id: string }[], k: string) => arr.forEach((x, i) => {
      if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !ID_RE.test(x.id)) { E(out, 'id', `${k}[${i}].id invalid`, `${k}[${i}].id`); return; }
      if (seen.has(x.id)) E(out, 'duplicate-id', `${k}[${i}].id '${x.id}' is not unique`, `${k}[${i}].id`);
      seen.add(x.id);
    });
    checkIds(g.parts, 'parts'); checkIds(g.joints, 'joints'); checkIds(g.gears, 'gears'); checkIds(g.sensors, 'sensors'); checkIds(g.controllers, 'controllers');

    const parts = new Map<string, PartGene>();
    for (const p of g.parts) if (p && typeof p.id === 'string' && !parts.has(p.id)) parts.set(p.id, p);
    const controllers = new Set(g.controllers.filter((c) => c && typeof c.id === 'string').map((c) => c.id));
    const sensors = new Set(g.sensors.filter((s) => s && typeof s.id === 'string').map((s) => s.id));
    const jointById = new Map<string, JointGene>();
    for (const j of g.joints) if (j && typeof j.id === 'string' && !jointById.has(j.id)) jointById.set(j.id, j);

    g.parts.forEach((p, i) => validatePart(out, p, i));
    g.joints.forEach((j, i) => validateJoint(out, j, i, parts, controllers));
    const pairs = new Set<string>();
    g.gears.forEach((c, i) => {
      const path = `gears[${i}]`;
      if (!c || typeof c !== 'object') { E(out, 'type', `${path} must be an object`, path); return; }
      const ja = jointById.get(c.jointA), jb = jointById.get(c.jointB);
      if (!ja || ja.kind !== 'revolute') E(out, 'gear-ref', `${path}.jointA must reference a revolute joint`, `${path}.jointA`);
      if (!jb || jb.kind !== 'revolute') E(out, 'gear-ref', `${path}.jointB must reference a revolute joint`, `${path}.jointB`);
      if (c.jointA === c.jointB) E(out, 'gear-ref', `${path} couples a joint to itself`, path);
      const key = [c.jointA, c.jointB].sort().join('|');
      if (pairs.has(key)) E(out, 'gear-duplicate', `${path} duplicates another coupling`, path);
      pairs.add(key);
      if (!isNum(c.ratio) || Math.abs(c.ratio) < 1 / L.maxGearRatio || Math.abs(c.ratio) > L.maxGearRatio) E(out, 'gear-ratio', `${path}.ratio magnitude must be in [1/${L.maxGearRatio}, ${L.maxGearRatio}]`, `${path}.ratio`);
    });
    for (const c of gearLoopConflicts(g.gears)) {
      W(out, 'gear-loop', `gears[${c.index}] closes an inconsistent gear loop: the ratios around the cycle multiply to ${c.product.toPrecision(4)} instead of 1, so the train locks up`, `gears[${c.index}]`);
    }
    g.sensors.forEach((s, i) => validateSensor(out, s, i, parts, new Set(jointById.keys())));
    g.controllers.forEach((c, i) => validateController(out, c, i, sensors));
  } catch (e) {
    E(out, 'exception', `validation failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return out;
}

// ───────────────────────── gear loops ─────────────────────────

/** Relative tolerance on the ratio product of a gear cycle. */
export const GEAR_LOOP_TOLERANCE = 1e-3;

/**
 * Kinematic consistency of gear couplings (ω_B = ratio · ω_A). Couplings are
 * added in `order` (default: array order) to a weighted union-find over joints;
 * a coupling whose joints are already linked must agree with the ratio implied
 * by the existing chain, i.e. the ratios around every cycle must multiply to 1
 * (within GEAR_LOOP_TOLERANCE). Returns the couplings that close an
 * inconsistent cycle, with the cycle's ratio product. Malformed entries are skipped.
 */
export function gearLoopConflicts(
  gears: readonly unknown[], order?: readonly number[],
): { index: number; product: number }[] {
  const parent = new Map<string, string>();
  const logRel = new Map<string, number>(); // log|ω_j / ω_parent|
  const sgnRel = new Map<string, number>(); // sign(ω_j / ω_parent)
  const find = (j: string): { root: string; log: number; sign: number } => {
    let log = 0, sign = 1, cur = j;
    for (let guard = 0; guard < 1000; guard++) {
      const p = parent.get(cur);
      if (p === undefined || p === cur) break;
      log += logRel.get(cur)!; sign *= sgnRel.get(cur)!;
      cur = p;
    }
    return { root: cur, log, sign };
  };
  const out: { index: number; product: number }[] = [];
  const idx = order ?? gears.map((_, i) => i);
  for (const i of idx) {
    const c = gears[i] as { jointA?: unknown; jointB?: unknown; ratio?: unknown } | null;
    if (!c || typeof c !== 'object' || typeof c.jointA !== 'string' || typeof c.jointB !== 'string' || c.jointA === c.jointB) continue;
    const r = c.ratio;
    if (!isNum(r) || r === 0) continue;
    for (const j of [c.jointA, c.jointB]) if (!parent.has(j)) { parent.set(j, j); logRel.set(j, 0); sgnRel.set(j, 1); }
    const A = find(c.jointA), B = find(c.jointB);
    const lr = Math.log(Math.abs(r)), sr = Math.sign(r);
    if (A.root === B.root) {
      // implied ω_B/ω_A by the existing chain vs the coupling's own ratio
      const logDiff = lr + A.log - B.log;
      const sameSign = sr * A.sign === B.sign;
      if (!sameSign || Math.abs(logDiff) > GEAR_LOOP_TOLERANCE) out.push({ index: i, product: sr * A.sign * B.sign * Math.exp(logDiff) });
      continue;
    }
    // attach B's root under A's root: ω_rootB = (r·ω_A / (sB·e^{lB})) …
    parent.set(B.root, A.root);
    logRel.set(B.root, lr + A.log - B.log);
    sgnRel.set(B.root, sr * A.sign * B.sign);
  }
  return out;
}

// ───────────────────────── context ─────────────────────────

/** Full validation against a challenge context. */
export function validate(g: Genome, ctxIn: GenomeContext): ValidationIssue[] {
  const out = validateStructure(g);
  if (out.some((i) => i.severity === 'error' && (i.code === 'type' || i.code === 'limit' || i.code === 'exception'))) return out;
  try {
    validateContext(out, g, ctxIn as GenomeContextExt);
  } catch (e) {
    E(out, 'exception', `validation failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return out;
}

function validateContext(out: Issues, g: Genome, ctx: GenomeContextExt): void {
  const lim = effectiveLimits(ctx);
  const b = ctx.build;
  const mounts = mountMap(ctx);
  const parts = new Map<string, PartGene>();
  for (const p of g.parts) if (!parts.has(p.id)) parts.set(p.id, p);
  const structuralOk = !out.some((i) => i.severity === 'error');

  if (g.parts.length === 0) E(out, 'empty', 'genome has no parts', 'parts');
  if (g.parts.length > lim.maxParts) E(out, 'max-parts', `${g.parts.length} parts > ${lim.maxParts}`, 'parts');
  if (g.joints.length > lim.maxJoints) E(out, 'max-joints', `${g.joints.length} joints > ${lim.maxJoints}`, 'joints');

  g.parts.forEach((p, i) => { if (!b.allowedParts.includes(p.kind)) E(out, 'part-not-allowed', `part kind '${p.kind}' not allowed`, `parts[${i}].kind`); });

  let motors = 0, springs = 0;
  const mountUse = new Map<string, number>();
  g.joints.forEach((j, i) => {
    const path = `joints[${i}]`;
    if (!b.allowedJoints.includes(j.kind)) E(out, 'joint-not-allowed', `joint kind '${j.kind}' not allowed`, `${path}.kind`);
    if (j.kind === 'spring') {
      springs++;
      if (j.stiffness > lim.maxSpringStiffness) E(out, 'spring-stiffness', `${path}.stiffness exceeds ${lim.maxSpringStiffness}`, `${path}.stiffness`);
    }
    if ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor) {
      motors++;
      if (!b.allowMotors) E(out, 'motor-not-allowed', 'motors are not allowed', `${path}.motor`);
      if (j.motor.maxTorque > lim.maxTorque) E(out, 'motor-torque', `${path}.motor.maxTorque exceeds ${lim.maxTorque}`, `${path}.motor.maxTorque`);
      if (j.motor.maxSpeed > lim.maxSpeed) E(out, 'motor-speed', `${path}.motor.maxSpeed exceeds ${lim.maxSpeed}`, `${path}.motor.maxSpeed`);
    }
    for (const side of ['a', 'b'] as const) {
      const r = j[side];
      if (!isMountRef(r)) continue;
      const m = mounts.get(r.mount);
      if (!m) { E(out, 'mount-missing', `${path}.${side} references unknown mount '${r.mount}'`, `${path}.${side}`); continue; }
      if (!mountAllows(m, j.kind)) E(out, 'mount-joint', `mount '${m.id}' does not allow ${j.kind} joints`, `${path}.kind`);
      const n = (mountUse.get(m.id) ?? 0) + 1;
      mountUse.set(m.id, n);
      if (n > mountCapacity(m)) E(out, 'mount-capacity', `mount '${m.id}' capacity ${mountCapacity(m)} exceeded`, `${path}.${side}`);
      if (m.on !== 'ground' && !ctx.objectPoses?.[m.on]) W(out, 'mount-unverified', `joint onto object mount '${m.id}' cannot be geometrically verified`, `${path}.${side}`);
    }
  });
  if (motors > lim.maxMotors) E(out, 'max-motors', `${motors} motors > ${lim.maxMotors}`, 'joints');
  if (springs > lim.maxSprings) E(out, 'max-springs', `${springs} springs > ${lim.maxSprings}`, 'joints');

  if (!b.allowGears && g.gears.length) E(out, 'gears-not-allowed', 'gear couplings are not allowed', 'gears');
  if (!b.allowSensors && g.sensors.length) E(out, 'sensors-not-allowed', 'sensors are not allowed', 'sensors');
  g.controllers.forEach((c, i) => { if (!b.allowedControllers.includes(c.kind)) E(out, 'controller-not-allowed', `controller kind '${c.kind}' not allowed`, `controllers[${i}].kind`); });

  if (!structuralOk) return; // geometry below assumes sane numbers

  const mass = genomeMass(g);
  if (mass > lim.maxMass * (1 + 1e-9)) E(out, 'max-mass', `mass ${mass.toFixed(3)} kg > ${lim.maxMass} kg`, 'parts');
  if (mass < lim.minMass * (1 - 1e-9)) E(out, 'min-mass', `mass ${mass.toFixed(3)} kg < ${lim.minMass} kg`, 'parts');
  const area = genomeMaterialArea(g);
  if (area > lim.maxArea * (1 + 1e-9)) E(out, 'max-area', `material area ${area.toFixed(4)} m² > ${lim.maxArea} m²`, 'parts');

  // envelope
  const env = b.envelope;
  const eps = 1e-6;
  g.parts.forEach((p, i) => {
    const bb = partAABB(p, b.spawn);
    if (bb.min.x < env.min.x - eps || bb.min.y < env.min.y - eps || bb.max.x > env.max.x + eps || bb.max.y > env.max.y + eps) {
      E(out, 'envelope', `part '${p.id}' is outside the build envelope`, `parts[${i}]`);
    }
  });

  // scenery keep-out (warning only: the boxes are conservative AABBs; physics makes the final call)
  for (const v of sceneryViolations(g, ctx, 1)) {
    W(out, 'scenery-overlap', `part '${v.part.id}' starts ${v.depth.toFixed(3)} m inside a scenery keep-out box (physics tolerates ${v.limit.toFixed(3)} m)`, `parts[${v.index}]`);
  }

  // geometric consistency
  g.joints.forEach((j, i) => {
    const path = `joints[${i}]`;
    const wa = anchorBuild(ctx, parts, mounts, j.a, j.anchorA);
    const wb = anchorBuild(ctx, parts, mounts, j.b, j.anchorB);
    if (!wa || !wb) return;
    const d = dist(wa, wb);
    if (isCoincident(j.kind)) {
      if (d > JOINT_TOLERANCE) E(out, 'joint-mismatch', `${path} anchors are ${d.toFixed(4)} m apart in the build frame (must coincide)`, path);
    } else if (j.kind === 'spring') {
      if (!lim.allowPreload && Math.abs(j.restLength - d) > Math.max(JOINT_TOLERANCE, 0.01 * d)) E(out, 'spring-preload', `${path}.restLength must equal the built length ${d.toFixed(4)} (preload not allowed)`, `${path}.restLength`);
    } else if (j.kind === 'distance') {
      if (j.rope ? j.length < d - JOINT_TOLERANCE : Math.abs(j.length - d) > JOINT_TOLERANCE) E(out, 'distance-length', `${path}.length inconsistent with the built distance ${d.toFixed(4)}`, `${path}.length`);
    }
  });

  // connectivity
  if (g.parts.length > 1) {
    const comps = partComponents(g, mounts);
    if (comps.length > 1) E(out, 'disconnected', `machine has ${comps.length} disconnected assemblies`, 'joints');
  }

  // overlaps (warning only — physics will resolve them, but they waste energy)
  const n = g.parts.length;
  if (n <= 40) {
    const adj = new Set<string>();
    for (const j of g.joints) if (isPartRef(j.a) && isPartRef(j.b)) { adj.add(`${j.a.part}|${j.b.part}`); adj.add(`${j.b.part}|${j.a.part}`); }
    for (let x = 0; x < n; x++) for (let y = x + 1; y < n; y++) {
      const p = g.parts[x], q = g.parts[y];
      if (p.layer !== q.layer || adj.has(`${p.id}|${q.id}`)) continue;
      if (partsOverlap(p, q)) W(out, 'overlap', `parts '${p.id}' and '${q.id}' overlap on layer ${p.layer}`, `parts[${y}]`);
    }
  }
}

/** Conservative-ish overlap test between two parts in the build frame (SAT on convex hulls of outlines). */
export function partsOverlap(p: PartGene, q: PartGene, margin = 0.002): boolean {
  if (!boxesOverlap(partAABB(p), partAABB(q), margin)) return false;
  const A = convexHull(partWorldOutline(p, 16)), B = convexHull(partWorldOutline(q, 16));
  if (A.length < 3 || B.length < 3) return false;
  for (const poly of [A, B]) {
    for (let i = 0; i < poly.length; i++) {
      const e = sub(poly[(i + 1) % poly.length], poly[i]);
      const nrm = { x: -e.y, y: e.x };
      const l = Math.hypot(nrm.x, nrm.y) || 1;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of A) { const d = (v.x * nrm.x + v.y * nrm.y) / l; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (const v of B) { const d = (v.x * nrm.x + v.y * nrm.y) / l; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      if (a1 <= b0 + margin || b1 <= a0 + margin) return false;
    }
  }
  return true;
}

export const hasErrors = (issues: ValidationIssue[]) => issues.some((i) => i.severity === 'error');
