/**
 * Repair: turns any structurally-typed (possibly garbage) genome into one that
 * passes `validate(·, ctx)` with zero errors, or returns null when nothing is
 * salvageable. Deterministic for a given rng state. Never mutates its input.
 */
import { CONTROLLER_KINDS, GENOME_FORMAT_VERSION, GENOME_LIMITS, JOINT_KINDS, PART_KINDS } from '../core';
import type {
  BodyRef, ControllerGene, ControllerKind, Genome, GenomeContext, JointGene, JointKind, MotorGene, MountSpec, PartGene,
  PartKind, Rng, SensorGene, ValidationIssue, Vec2,
} from '../core';
import {
  ANCHOR_TOLERANCE, MAX_DIM, MAX_RADIUS, MAX_TEETH, MIN_DIM, MIN_POLY_EDGE, MIN_TEETH, MOUNT_ANCHOR_TOLERANCE, JOINT_TOLERANCE,
  attachmentPoints, genomeBounds, partAABB, genomeMass, genomeMaterialArea, isConvexCCW, partArea, partOutline, partSize,
  pointPartDistance, polygonCentroid, polygonSignedArea, projectOntoPart,
} from './geometry';
import { add, clamp, convexHull, cross, dist, isNum, len, mul, normalize, num, rot, sub, toLocal, toWorld, wrapAngle } from './math';
import {
  type GenomeContextExt, ID_RE, DSU, allIds, anchorBuild, cloneGenome, createEmptyGenome, effectiveLimits, freshId,
  isCoincident, isMountRef, isPartRef, mountAllows, mountBuildPos, mountCapacity, mountMap, partComponents, partMap, refNode,
} from './util';
import { mountAnchorAt, sceneryViolations } from './mountGeom';
import { FORBIDDEN_KEYS, MAX_BREAK_FORCE, MAX_COORD, MAX_SENSOR_RANGE, MAX_STRING, SENSOR_KINDS, gearLoopConflicts, hasErrors, partsOverlap, validate } from './validate';

const L = GENOME_LIMITS;
type Any = Record<string, unknown>;
const obj = (x: unknown): x is Any => !!x && typeof x === 'object' && !Array.isArray(x);
const vecOf = (v: unknown, lim = 2 * MAX_DIM): Vec2 => (obj(v) ? { x: num(v.x, 0, -lim, lim), y: num(v.y, 0, -lim, lim) } : { x: 0, y: 0 });

// ───────────────────────── polygons ─────────────────────────

export function regularPolygon(n: number, r: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + Math.PI / 2; out.push({ x: r * Math.cos(a), y: r * Math.sin(a) }); }
  return out;
}

/** Make vertices a valid convex CCW polygon about its centroid. Returns the centroid shift (local) that was removed. */
export function fixPolygon(raw: unknown): { vertices: Vec2[]; shift: Vec2 } {
  const pts = Array.isArray(raw) ? raw.slice(0, 64).filter(obj).map((v) => vecOf(v, MAX_DIM)) : [];
  let hull = convexHull(pts);
  const triArea = (a: Vec2, b: Vec2, c: Vec2) => Math.abs(cross(sub(b, a), sub(c, a))) / 2;
  while (hull.length > L.maxPolygonVertices) {
    let bi = 0, ba = Infinity;
    for (let i = 0; i < hull.length; i++) {
      const a = triArea(hull[(i - 1 + hull.length) % hull.length], hull[i], hull[(i + 1) % hull.length]);
      if (a < ba) { ba = a; bi = i; }
    }
    hull.splice(bi, 1);
  }
  for (let guard = 0; guard < 16 && hull.length > 3; guard++) {
    const i = hull.findIndex((v, k) => dist(v, hull[(k + 1) % hull.length]) < MIN_POLY_EDGE * 1.5);
    if (i < 0) break;
    hull.splice(i, 1);
  }
  if (hull.length < 3 || polygonSignedArea(hull) < MIN_DIM * MIN_DIM * 0.5) hull = regularPolygon(5, 0.1);
  const c = polygonCentroid(hull);
  let vs = hull.map((v) => sub(v, c));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const v of vs) { minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y); }
  const w = maxX - minX, h = maxY - minY;
  const sx = w > MAX_DIM ? (MAX_DIM * 0.99) / w : w < MIN_DIM ? (MIN_DIM * 1.05) / Math.max(w, 1e-9) : 1;
  const sy = h > MAX_DIM ? (MAX_DIM * 0.99) / h : h < MIN_DIM ? (MIN_DIM * 1.05) / Math.max(h, 1e-9) : 1;
  if (sx !== 1 || sy !== 1) vs = vs.map((v) => ({ x: v.x * sx, y: v.y * sy }));
  const c2 = polygonCentroid(vs);
  vs = vs.map((v) => sub(v, c2));
  const ok = isConvexCCW(vs) && vs.every((v, k) => dist(v, vs[(k + 1) % vs.length]) >= MIN_POLY_EDGE);
  if (!ok) return { vertices: regularPolygon(5, 0.1), shift: c };
  return { vertices: vs, shift: c };
}

// ───────────────────────── sanitize ─────────────────────────

function sanitizePart(raw: Any, id: string): PartGene | null {
  const kind = raw.kind as PartKind;
  if (!(PART_KINDS as readonly string[]).includes(kind)) return null;
  const base = {
    id,
    x: num(raw.x, 0, -MAX_COORD, MAX_COORD), y: num(raw.y, 0, -MAX_COORD, MAX_COORD),
    angle: wrapAngle(num(raw.angle, 0, -MAX_COORD, MAX_COORD)),
    density: num(raw.density, 500, L.minDensity, L.maxDensity),
    friction: num(raw.friction, 0.6, 0, L.maxFriction),
    restitution: num(raw.restitution, 0.1, 0, L.maxRestitution),
    layer: clamp(Math.round(num(raw.layer, 0, 0, L.maxLayers - 1)), 0, L.maxLayers - 1),
  };
  switch (kind) {
    case 'beam': return { ...base, kind, length: num(raw.length, 0.5, MIN_DIM, MAX_DIM), thickness: num(raw.thickness, 0.05, MIN_DIM, MAX_DIM) };
    case 'plate': return { ...base, kind, width: num(raw.width, 0.5, MIN_DIM, MAX_DIM), height: num(raw.height, 0.3, MIN_DIM, MAX_DIM) };
    case 'wheel': return { ...base, kind, radius: num(raw.radius, 0.2, MIN_DIM, MAX_RADIUS) };
    case 'weight': return { ...base, kind, radius: num(raw.radius, 0.1, MIN_DIM, MAX_RADIUS) };
    case 'gear': {
      const r = num(raw.radius, 0.15, MIN_DIM, MAX_RADIUS);
      return { ...base, kind, radius: r, teeth: clamp(Math.round(num(raw.teeth, r * 80, MIN_TEETH, MAX_TEETH)), MIN_TEETH, MAX_TEETH) };
    }
    case 'cam': {
      const b = num(raw.baseRadius, 0.15, MIN_DIM, MAX_RADIUS);
      return { ...base, kind, baseRadius: b, lobeRadius: num(raw.lobeRadius, b * 0.5, MIN_DIM, b), eccentricity: num(raw.eccentricity, b * 0.5, 0, b) };
    }
    case 'polygon': {
      const { vertices, shift } = fixPolygon(raw.vertices);
      const s = rot(shift, base.angle);
      return { ...base, kind, x: clamp(base.x + s.x, -MAX_COORD, MAX_COORD), y: clamp(base.y + s.y, -MAX_COORD, MAX_COORD), vertices };
    }
  }
}

function sanitizeRef(r: unknown, parts: Map<string, string>): BodyRef | null {
  if (!obj(r)) return null;
  if (typeof r.part === 'string') { const id = parts.get(r.part); return id ? { part: id } : null; }
  if (typeof r.mount === 'string' && r.mount.length > 0 && r.mount.length <= 128) return { mount: r.mount };
  return null;
}

function sanitizeMotor(raw: unknown, ctrls: Map<string, string>): MotorGene | null {
  if (!obj(raw)) return null;
  const c = typeof raw.controller === 'string' ? ctrls.get(raw.controller) : undefined;
  if (!c) return null;
  return {
    mode: raw.mode === 'position' ? 'position' : 'velocity',
    maxTorque: num(raw.maxTorque, 50, 1e-3, L.maxMotorTorque),
    maxSpeed: num(raw.maxSpeed, 5, 1e-3, L.maxMotorSpeed),
    controller: c,
  };
}

function sanitizeJoint(raw: Any, id: string, parts: Map<string, string>, ctrls: Map<string, string>): JointGene | null {
  const kind = raw.kind as JointKind;
  if (!(JOINT_KINDS as readonly string[]).includes(kind)) return null;
  const a = sanitizeRef(raw.a, parts), b = sanitizeRef(raw.b, parts);
  if (!a || !b) return null;
  if (isMountRef(a) && isMountRef(b)) return null;
  if (isPartRef(a) && isPartRef(b) && a.part === b.part) return null;
  const base = { id, a, b, anchorA: vecOf(raw.anchorA), anchorB: vecOf(raw.anchorB) } as const;
  const bf = isNum(raw.breakForce) && raw.breakForce > 0 ? { breakForce: Math.min(raw.breakForce, MAX_BREAK_FORCE) } : {};
  const opt = (k: string, lo: number, hi: number): Record<string, number> => (isNum(raw[k]) ? { [k]: clamp(raw[k] as number, lo, hi) } : {});
  switch (kind) {
    case 'revolute': {
      let limits: [number, number] | null = null;
      const lr = raw.limits;
      if (Array.isArray(lr) && lr.length === 2 && isNum(lr[0]) && isNum(lr[1])) {
        limits = [clamp(Math.min(lr[0], lr[1]), -Math.PI, 0), clamp(Math.max(lr[0], lr[1]), 0, Math.PI)];
      }
      const motor = sanitizeMotor(raw.motor, ctrls);
      if (motor && motor.mode === 'position' && !limits) motor.mode = 'velocity';
      return {
        ...base, ...bf, kind, limits, motor,
        ...opt('stiffness', 0, L.maxSpringStiffness), ...opt('damping', 0, L.maxSpringDamping), ...opt('restAngle', -Math.PI, Math.PI),
      };
    }
    case 'prismatic': {
      const lr = raw.limits;
      let limits: [number, number] = [-0.2, 0.2];
      if (Array.isArray(lr) && lr.length === 2 && isNum(lr[0]) && isNum(lr[1])) {
        limits = [clamp(Math.min(lr[0], lr[1]), -MAX_DIM, 0), clamp(Math.max(lr[0], lr[1]), 0, MAX_DIM)];
      }
      const rp = isNum(raw.restPosition) ? { restPosition: clamp(raw.restPosition, -MAX_DIM, MAX_DIM) } : {};
      return {
        ...base, ...bf, kind, axis: normalize(vecOf(raw.axis)), limits, motor: sanitizeMotor(raw.motor, ctrls),
        ...opt('stiffness', 0, L.maxSpringStiffness), ...opt('damping', 0, L.maxSpringDamping), ...rp,
      };
    }
    case 'weld': return { ...base, ...bf, kind };
    case 'spring': {
      const stiffness = num(raw.stiffness, 1000, 0, L.maxSpringStiffness);
      let damping = num(raw.damping, 20, 0, L.maxSpringDamping);
      if (stiffness <= 0 && damping <= 0) damping = 20;
      return { ...base, ...bf, kind, restLength: num(raw.restLength, 0, 0, 2 * MAX_DIM), stiffness, damping };
    }
    case 'distance': return { ...base, ...bf, kind, length: num(raw.length, 0, 0, 2 * MAX_DIM), ...(typeof raw.rope === 'boolean' ? { rope: raw.rope } : {}) };
  }
}

function sanitizeSensor(raw: Any, id: string, parts: Map<string, string>, joints: Map<string, string>): SensorGene | null {
  const kind = raw.kind as SensorGene['kind'];
  if (!(SENSOR_KINDS as readonly string[]).includes(kind)) return null;
  if (kind === 'jointAngle') { const j = typeof raw.joint === 'string' ? joints.get(raw.joint) : undefined; return j ? { id, kind, joint: j } : null; }
  const p = typeof raw.part === 'string' ? parts.get(raw.part) : undefined;
  if (!p) return null;
  if (kind === 'distance') {
    return { id, kind, part: p, origin: vecOf(raw.origin), direction: wrapAngle(num(raw.direction, 0, -MAX_COORD, MAX_COORD)), range: num(raw.range, 2, 0.05, MAX_SENSOR_RANGE) };
  }
  return { id, kind, part: p };
}

function sanitizeController(raw: Any, id: string, sensors: Map<string, string>): ControllerGene | null {
  switch (raw.kind) {
    case 'constant': return { id, kind: 'constant', value: num(raw.value, 0, -1, 1) };
    case 'oscillator': return {
      id, kind: 'oscillator',
      waveform: raw.waveform === 'square' || raw.waveform === 'triangle' ? raw.waveform : 'sine',
      amplitude: num(raw.amplitude, 1, 0, 1), frequency: num(raw.frequency, 1, 0.01, L.maxFrequency),
      phase: wrapAngle(num(raw.phase, 0, -MAX_COORD, MAX_COORD)), offset: num(raw.offset, 0, -1, 1),
    };
    case 'neuron': {
      const inputs: { sensor: string; weight: number }[] = [];
      if (Array.isArray(raw.inputs)) for (const inp of raw.inputs.slice(0, 64)) {
        if (inputs.length >= L.maxNeuronInputs) break;
        if (!obj(inp) || typeof inp.sensor !== 'string') continue;
        const s = sensors.get(inp.sensor);
        if (s) inputs.push({ sensor: s, weight: num(inp.weight, 1, -5, 5) });
      }
      return { id, kind: 'neuron', inputs, bias: num(raw.bias, 0, -5, 5), ...(isNum(raw.tau) ? { tau: clamp(raw.tau, 0, 10) } : {}) };
    }
    case 'threshold': {
      const s = typeof raw.sensor === 'string' ? sensors.get(raw.sensor) : undefined;
      const low = num(raw.low, -1, -1, 1), high = num(raw.high, 1, -1, 1);
      if (!s) return { id, kind: 'constant', value: low };
      return { id, kind: 'threshold', sensor: s, threshold: num(raw.threshold, 0.5, -1, 1), hysteresis: num(raw.hysteresis, 0.05, 0, 1), low, high };
    }
    case 'sequence': {
      const steps: { duration: number; value: number }[] = [];
      if (Array.isArray(raw.steps)) for (const st of raw.steps.slice(0, L.maxSequenceSteps)) {
        if (obj(st)) steps.push({ duration: num(st.duration, 0.5, 0.02, 30), value: num(st.value, 0, -1, 1) });
      }
      if (!steps.length) steps.push({ duration: 0.5, value: 1 }, { duration: 0.5, value: -1 });
      return { id, kind: 'sequence', steps, loop: raw.loop !== false };
    }
    default: return null;
  }
}

/** Rebuild a genome from arbitrary data, keeping only well-formed elements, clamping all numbers. */
export function sanitize(input: unknown, rng: Rng): Genome {
  const raw: Any = obj(input) ? input : {};
  const used = new Set<string>();
  const gid = typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : rng.id('g');
  const g = createEmptyGenome(gid);
  g.formatVersion = GENOME_FORMAT_VERSION;
  if (typeof raw.name === 'string') g.name = raw.name.slice(0, MAX_STRING);
  const lin = obj(raw.lineage) ? raw.lineage : {};
  g.lineage = {
    parents: Array.isArray(lin.parents) ? lin.parents.filter((p): p is string => typeof p === 'string').slice(0, 16).map((p) => p.slice(0, 64)) : [],
    generation: Number.isInteger(lin.generation) && (lin.generation as number) >= 0 ? (lin.generation as number) : 0,
    operator: typeof lin.operator === 'string' ? lin.operator.slice(0, MAX_STRING) : 'repair',
    ...(typeof lin.experiment === 'string' ? { experiment: lin.experiment.slice(0, MAX_STRING) } : {}),
  };
  if (obj(raw.meta)) {
    const meta: Record<string, string | number | boolean> = {};
    let n = 0;
    for (const k of Object.keys(raw.meta)) {
      if (n >= 64) break;
      if (FORBIDDEN_KEYS.has(k) || k.length > 64) continue;
      const v = raw.meta[k];
      if (typeof v === 'boolean' || isNum(v)) { meta[k] = v; n++; } else if (typeof v === 'string') { meta[k] = v.slice(0, MAX_STRING); n++; }
    }
    g.meta = meta;
  }
  const arr = (k: string, max: number): Any[] => (Array.isArray(raw[k]) ? (raw[k] as unknown[]).slice(0, max).filter(obj) : []);
  const rp = arr('parts', L.maxParts), rj = arr('joints', L.maxJoints), rg = arr('gears', L.maxGears);
  const rs = arr('sensors', L.maxSensors), rc = arr('controllers', L.maxControllers);
  const assign = (items: Any[], prefix: string): [Map<string, string>, string[]] => {
    const m = new Map<string, string>();
    const ids: string[] = [];
    for (const it of items) {
      const old = typeof it.id === 'string' ? it.id : '';
      const id = ID_RE.test(old) && !used.has(old) ? (used.add(old), old) : freshId(rng, prefix, used);
      if (old && !m.has(old)) m.set(old, id);
      ids.push(id);
    }
    return [m, ids];
  };
  const [pm, pids] = assign(rp, 'p');
  const [jm, jids] = assign(rj, 'j');
  const [, gids] = assign(rg, 'gc');
  const [sm, sids] = assign(rs, 's');
  const [cm, cids] = assign(rc, 'c');
  rp.forEach((r, i) => { const p = sanitizePart(r, pids[i]); if (p) g.parts.push(p); });
  const partIds = new Map([...pm].filter(([, v]) => g.parts.some((p) => p.id === v)));
  rc.forEach((r, i) => { const c = sanitizeController(r, cids[i], sm); if (c) g.controllers.push(c); });
  const ctrlIds = new Map([...cm].filter(([, v]) => g.controllers.some((c) => c.id === v)));
  rj.forEach((r, i) => { const j = sanitizeJoint(r, jids[i], partIds, ctrlIds); if (j) g.joints.push(j); });
  const jointIds = new Map([...jm].filter(([, v]) => g.joints.some((j) => j.id === v)));
  rs.forEach((r, i) => { const s = sanitizeSensor(r, sids[i], partIds, jointIds); if (s) g.sensors.push(s); });
  rg.forEach((r, i) => {
    const a = typeof r.jointA === 'string' ? jointIds.get(r.jointA) : undefined;
    const b = typeof r.jointB === 'string' ? jointIds.get(r.jointB) : undefined;
    if (!a || !b) return;
    let ratio = num(r.ratio, -1, -L.maxGearRatio, L.maxGearRatio);
    if (Math.abs(ratio) < 1 / L.maxGearRatio) ratio = ratio < 0 ? -1 / L.maxGearRatio : 1 / L.maxGearRatio;
    g.gears.push({ id: gids[i], jointA: a, jointB: b, ratio });
  });
  pruneRefs(g);
  return g;
}

// ───────────────────────── reference pruning ─────────────────────────

/** Drop dangling references and orphaned sensors/controllers until stable. Mutates g. */
export function pruneRefs(g: Genome, keepOrphans = false): void {
  for (let guard = 0; guard < 8; guard++) {
    const before = g.joints.length + g.gears.length + g.sensors.length + g.controllers.length;
    const parts = new Set(g.parts.map((p) => p.id));
    g.joints = g.joints.filter((j) => {
      const okA = isPartRef(j.a) ? parts.has(j.a.part) : isMountRef(j.a);
      const okB = isPartRef(j.b) ? parts.has(j.b.part) : isMountRef(j.b);
      if (!okA || !okB) return false;
      if (isMountRef(j.a) && isMountRef(j.b)) return false;
      if (isPartRef(j.a) && isPartRef(j.b) && j.a.part === j.b.part) return false;
      return true;
    });
    const joints = new Map(g.joints.map((j) => [j.id, j]));
    const pairs = new Set<string>();
    g.gears = g.gears.filter((c) => {
      const a = joints.get(c.jointA), b = joints.get(c.jointB);
      if (!a || !b || a.kind !== 'revolute' || b.kind !== 'revolute' || c.jointA === c.jointB) return false;
      const k = [c.jointA, c.jointB].sort().join('|');
      if (pairs.has(k)) return false;
      pairs.add(k);
      return true;
    });
    g.sensors = g.sensors.filter((s) => (s.kind === 'jointAngle' ? joints.has(s.joint) : parts.has(s.part)));
    const sensors = new Set(g.sensors.map((s) => s.id));
    g.controllers = g.controllers.map((c): ControllerGene => {
      if (c.kind === 'neuron') return { ...c, inputs: c.inputs.filter((i) => sensors.has(i.sensor)) };
      if (c.kind === 'threshold' && !sensors.has(c.sensor)) return { id: c.id, kind: 'constant', value: clamp(c.low, -1, 1) };
      return c;
    });
    const ctrls = new Set(g.controllers.map((c) => c.id));
    for (const j of g.joints) {
      if ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor) {
        if (!ctrls.has(j.motor.controller)) j.motor = null;
        else if (j.kind === 'revolute' && j.motor.mode === 'position' && !j.limits) j.motor.mode = 'velocity';
      }
    }
    if (!keepOrphans) {
      const usedCtrl = new Set<string>();
      for (const j of g.joints) if ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor) usedCtrl.add(j.motor.controller);
      g.controllers = g.controllers.filter((c) => usedCtrl.has(c.id));
      const usedSensors = new Set<string>();
      for (const c of g.controllers) {
        if (c.kind === 'neuron') c.inputs.forEach((i) => usedSensors.add(i.sensor));
        if (c.kind === 'threshold') usedSensors.add(c.sensor);
      }
      g.sensors = g.sensors.filter((s) => usedSensors.has(s.id));
    }
    const after = g.joints.length + g.gears.length + g.sensors.length + g.controllers.length;
    if (after === before) break;
  }
}

// ───────────────────────── gear loops ─────────────────────────

/**
 * Drop gear couplings that close a kinematically inconsistent loop (ratios
 * around the cycle multiply to ≠ 1, which locks the train). Couplings are
 * considered mildest ratio first, so the coupling removed from each bad cycle
 * is its weakest link in the sense of the most extreme |log ratio|. Mutates g.
 */
export function dropInconsistentGearLoops(g: Genome): void {
  if (!Array.isArray(g.gears) || g.gears.length < 2) return;
  const sev = (i: number) => { const r = Math.abs(g.gears[i].ratio); return r > 0 && Number.isFinite(r) ? Math.abs(Math.log(r)) : Infinity; };
  const order = g.gears.map((_, i) => i).sort((a, b) => sev(a) - sev(b) || a - b);
  const bad = new Set(gearLoopConflicts(g.gears, order).map((c) => c.index));
  if (bad.size) g.gears = g.gears.filter((_, i) => !bad.has(i));
}

// ───────────────────────── kind conversions ─────────────────────────

const ROUND_KINDS: PartKind[] = ['wheel', 'gear', 'weight', 'cam'];
const FLAT_KINDS: PartKind[] = ['beam', 'plate', 'polygon'];

/** Preferred substitutes for a part kind, most similar first. */
export function similarPartKinds(kind: PartKind): PartKind[] {
  const same = ROUND_KINDS.includes(kind) ? ROUND_KINDS : FLAT_KINDS;
  const other = ROUND_KINDS.includes(kind) ? FLAT_KINDS : ROUND_KINDS;
  return [...same.filter((k) => k !== kind), ...other];
}

/** Size-matched part of another kind (same id, pose, material). Anchors on it may need snapping. */
export function swapPartKind(p: PartGene, kind: PartKind): PartGene {
  const base = { id: p.id, x: p.x, y: p.y, angle: p.angle, density: p.density, friction: p.friction, restitution: p.restitution, layer: p.layer };
  const area = partArea(p), size = partSize(p);
  const r = clamp(Math.max(Math.sqrt(area / Math.PI), size / 4), MIN_DIM, MAX_RADIUS);
  switch (kind) {
    case 'beam': { const l = clamp(size, MIN_DIM, MAX_DIM); return { ...base, kind, length: l, thickness: clamp(area / l, MIN_DIM, Math.max(MIN_DIM, l * 0.5)) }; }
    case 'plate': { const w = clamp(size, MIN_DIM, MAX_DIM); return { ...base, kind, width: w, height: clamp(area / w, MIN_DIM, MAX_DIM) }; }
    case 'wheel': return { ...base, kind, radius: r };
    case 'weight': return { ...base, kind, radius: r };
    case 'gear': return { ...base, kind, radius: r, teeth: clamp(Math.round(r * 80), MIN_TEETH, MAX_TEETH) };
    case 'cam': return { ...base, kind, baseRadius: r, lobeRadius: Math.max(MIN_DIM, r * 0.55), eccentricity: r * 0.6 };
    case 'polygon': {
      const src = p.kind === 'beam' || p.kind === 'plate' ? partOutline(p) : regularPolygon(6, r);
      const { vertices, shift } = fixPolygon(src);
      const s = rot(shift, p.angle);
      return { ...base, kind, x: p.x + s.x, y: p.y + s.y, vertices };
    }
  }
}

/** Joint of another kind with the same id, endpoints and anchors. Lengths are fixed later by fixLengths(). */
export function convertJoint(j: JointGene, kind: JointKind, ctx: GenomeContext): JointGene {
  const base = { id: j.id, a: j.a, b: j.b, anchorA: { ...j.anchorA }, anchorB: { ...j.anchorB }, ...(j.breakForce ? { breakForce: j.breakForce } : {}) };
  const motor = (j.kind === 'revolute' || j.kind === 'prismatic') && j.motor ? { ...j.motor } : null;
  const lim = effectiveLimits(ctx);
  switch (kind) {
    case 'revolute': {
      if (motor) motor.mode = 'velocity';
      return { ...base, kind, limits: null, motor };
    }
    case 'prismatic': {
      if (motor) motor.mode = 'velocity';
      return { ...base, kind, axis: { x: 1, y: 0 }, limits: [-0.15, 0.15], motor };
    }
    case 'weld': return { ...base, kind };
    case 'spring': {
      const k = Math.min(lim.maxSpringStiffness, 2000);
      return { ...base, kind, restLength: 0, stiffness: k, damping: 50 };
    }
    case 'distance': return { ...base, kind, length: 0 };
  }
}

/** Allowed substitutes for a joint kind, most similar first. */
function jointAlternatives(kind: JointKind): JointKind[] {
  switch (kind) {
    case 'revolute': return ['weld', 'prismatic', 'distance', 'spring'];
    case 'weld': return ['revolute', 'prismatic', 'distance', 'spring'];
    case 'prismatic': return ['revolute', 'weld', 'spring', 'distance'];
    case 'spring': return ['distance', 'prismatic', 'revolute', 'weld'];
    case 'distance': return ['spring', 'revolute', 'weld', 'prismatic'];
  }
}

function controllerDefaults(id: string, kind: ControllerKind, old?: ControllerGene): ControllerGene | null {
  switch (kind) {
    case 'constant': return { id, kind, value: old && old.kind === 'oscillator' ? clamp(old.offset + old.amplitude, -1, 1) : 1 };
    case 'oscillator': return { id, kind, waveform: 'sine', amplitude: 1, frequency: 1, phase: 0, offset: old && old.kind === 'constant' ? old.value * 0 : 0 };
    case 'sequence': return { id, kind, steps: [{ duration: 0.5, value: 1 }, { duration: 0.5, value: -1 }], loop: true };
    case 'neuron': return { id, kind, inputs: [], bias: old && old.kind === 'constant' ? clamp(old.value * 2, -5, 5) : 1 };
    case 'threshold': return null;
  }
}

// ───────────────────────── graph helpers ─────────────────────────

export function removePartById(g: Genome, id: string): void {
  g.parts = g.parts.filter((p) => p.id !== id);
  g.joints = g.joints.filter((j) => !(isPartRef(j.a) && j.a.part === id) && !(isPartRef(j.b) && j.b.part === id));
  pruneRefs(g, true);
}

function componentCount(g: Genome, mounts: Map<string, MountSpec>, joints: JointGene[]): number {
  return partComponents(g, mounts, joints).length;
}

function partDegree(g: Genome): Map<string, number> {
  const d = new Map<string, number>(g.parts.map((p) => [p.id, 0]));
  for (const j of g.joints) {
    if (isPartRef(j.a)) d.set(j.a.part, (d.get(j.a.part) ?? 0) + 1);
    if (isPartRef(j.b)) d.set(j.b.part, (d.get(j.b.part) ?? 0) + 1);
  }
  return d;
}

/** Remove the "leafiest", smallest part. */
function removeLeafPart(g: Genome): void {
  const deg = partDegree(g);
  let best: PartGene | undefined, key = Infinity;
  for (const p of g.parts) {
    const k = Math.min(deg.get(p.id) ?? 0, 2) * 1e6 + partArea(p);
    if (k < key) { key = k; best = p; }
  }
  if (best) removePartById(g, best.id);
}

// ───────────────────────── context application ─────────────────────────

/** Strip / convert disallowed components and cap counts. Returns false if nothing can be built. */
export function applyContext(g: Genome, ctxIn: GenomeContext, rng: Rng): boolean {
  const ctx = ctxIn as GenomeContextExt;
  const b = ctx.build;
  const lim = effectiveLimits(ctx);
  const mounts = mountMap(ctx);
  if (!b.allowedParts.length || lim.maxParts < 1) return false;

  // parts
  g.parts = g.parts.map((p) => {
    if (b.allowedParts.includes(p.kind)) return p;
    const alt = similarPartKinds(p.kind).find((k) => b.allowedParts.includes(k)) ?? b.allowedParts[0];
    return swapPartKind(p, alt);
  });

  // sensors, gears, controllers
  if (!b.allowSensors) g.sensors = [];
  if (!b.allowGears) g.gears = [];
  g.controllers = g.controllers.flatMap((c) => {
    if (b.allowedControllers.includes(c.kind)) return [c];
    for (const k of ['constant', 'oscillator', 'sequence', 'neuron'] as ControllerKind[]) {
      if (b.allowedControllers.includes(k)) { const n = controllerDefaults(c.id, k, c); if (n) return [n]; }
    }
    return [];
  });
  pruneRefs(g, true);

  // joints: kinds & mounts
  const used = new Map<string, number>();
  g.joints = g.joints.flatMap((j): JointGene[] => {
    const mref = isMountRef(j.a) ? j.a : isMountRef(j.b) ? j.b : null;
    const m = mref ? mounts.get(mref.mount) : undefined;
    if (mref && !m) return [];
    const ok = (k: JointKind) => b.allowedJoints.includes(k) && (!m || mountAllows(m, k));
    let jj = j;
    if (!ok(j.kind)) {
      const alt = jointAlternatives(j.kind).find(ok);
      if (!alt) return [];
      jj = convertJoint(j, alt, ctx);
    }
    if (m) {
      const n = (used.get(m.id) ?? 0) + 1;
      if (n > mountCapacity(m)) return [];
      used.set(m.id, n);
      if (isMountRef(jj.a) && len(jj.anchorA) > MOUNT_ANCHOR_TOLERANCE) jj.anchorA = { x: 0, y: 0 };
      if (isMountRef(jj.b) && len(jj.anchorB) > MOUNT_ANCHOR_TOLERANCE) jj.anchorB = { x: 0, y: 0 };
    }
    return [jj];
  });

  // motors
  let motors = 0;
  for (const j of g.joints) {
    if ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor) {
      if (motors >= lim.maxMotors || lim.maxTorque <= 0 || lim.maxSpeed <= 0) { j.motor = null; continue; }
      motors++;
      j.motor.maxTorque = clamp(j.motor.maxTorque, Math.min(1e-3, lim.maxTorque), lim.maxTorque);
      j.motor.maxSpeed = clamp(j.motor.maxSpeed, Math.min(1e-3, lim.maxSpeed), lim.maxSpeed);
    }
    if (j.kind === 'spring') {
      j.stiffness = Math.min(j.stiffness, lim.maxSpringStiffness);
      if (j.stiffness <= 0 && j.damping <= 0) j.damping = 20;
    }
  }
  // springs cap
  let springs = 0;
  g.joints = g.joints.flatMap((j): JointGene[] => {
    if (j.kind !== 'spring') return [j];
    if (springs < lim.maxSprings) { springs++; return [j]; }
    const m = isMountRef(j.a) ? mounts.get(j.a.mount) : isMountRef(j.b) ? mounts.get(j.b.mount) : undefined;
    const alt = (['distance', 'weld', 'revolute'] as JointKind[]).find((k) => b.allowedJoints.includes(k) && (!m || mountAllows(m, k)));
    return alt ? [convertJoint(j, alt, ctx)] : [];
  });
  pruneRefs(g, true);

  // counts
  while (g.parts.length > lim.maxParts) removeLeafPart(g);
  for (let guard = 0; g.joints.length > lim.maxJoints && guard < 200; guard++) {
    const base = componentCount(g, mounts, g.joints);
    // remove a non-bridge joint (prefer idealised ones), else a leaf part
    const order = [...g.joints.keys()].sort((x, y) => Number(isCoincident(g.joints[x].kind)) - Number(isCoincident(g.joints[y].kind)));
    const k = order.find((i) => componentCount(g, mounts, g.joints.filter((_, t) => t !== i)) === base);
    if (k !== undefined) g.joints.splice(k, 1);
    else removeLeafPart(g);
    pruneRefs(g, true);
  }
  void rng;
  return g.parts.length > 0;
}

// ───────────────────────── anchors ─────────────────────────

export function snapAnchors(g: Genome): void {
  const pm = partMap(g);
  for (const j of g.joints) {
    for (const [ref, key] of [[j.a, 'anchorA'], [j.b, 'anchorB']] as const) {
      if (isPartRef(ref)) {
        const p = pm.get(ref.part);
        if (p && pointPartDistance(p, j[key]) > ANCHOR_TOLERANCE * 0.5) j[key] = projectOntoPart(p, j[key]);
      } else if (len(j[key]) > MOUNT_ANCHOR_TOLERANCE) j[key] = { x: 0, y: 0 };
    }
  }
  for (const s of g.sensors) {
    if (s.kind !== 'distance') continue;
    const p = pm.get(s.part);
    if (p && pointPartDistance(p, s.origin) > ANCHOR_TOLERANCE * 0.5) s.origin = projectOntoPart(p, s.origin);
  }
}

// ───────────────────────── connectivity ─────────────────────────

/** Allowed joint kind usable to connect two parts (prefer weld/revolute). */
function connectorKind(ctx: GenomeContext, rng: Rng, m?: MountSpec): JointKind | null {
  const ok = (k: JointKind) => ctx.build.allowedJoints.includes(k) && (!m || mountAllows(m, k));
  const prim = (['weld', 'revolute'] as JointKind[]).filter(ok);
  if (prim.length) return rng.pick(prim);
  return (['prismatic', 'distance', 'spring'] as JointKind[]).find(ok) ?? null;
}

/** Nearest pair of attachment points between two part sets (build frame). */
export function nearestAttachment(g: Genome, idsA: string[], idsB: string[]): { a: PartGene; pa: Vec2; b: PartGene; pb: Vec2; d: number } | null {
  const pm = partMap(g);
  let best: { a: PartGene; pa: Vec2; b: PartGene; pb: Vec2; d: number } | null = null;
  for (const ia of idsA) {
    const a = pm.get(ia); if (!a) continue;
    const apts = attachmentPoints(a).map((q) => ({ l: { x: q.x, y: q.y }, w: toWorld(a, q) }));
    for (const ib of idsB) {
      const b = pm.get(ib); if (!b) continue;
      for (const q of attachmentPoints(b)) {
        const wb = toWorld(b, q);
        for (const pa of apts) {
          const d = dist(pa.w, wb);
          if (!best || d < best.d) best = { a, pa: pa.l, b, pb: { x: q.x, y: q.y }, d };
        }
      }
    }
  }
  return best;
}

/**
 * Make the machine one assembly: fragments are reconnected to the main
 * assembly (with probability `reconnectP`, joint budget permitting) or removed.
 */
export function ensureConnected(g: Genome, ctx: GenomeContext, rng: Rng, reconnectP: number): void {
  const mounts = mountMap(ctx);
  const lim = effectiveLimits(ctx);
  for (let guard = 0; guard < 64; guard++) {
    const comps = partComponents(g, mounts);
    if (comps.length <= 1) return;
    const pm = partMap(g);
    const areaOf = (c: string[]) => c.reduce((s, id) => s + partArea(pm.get(id)!), 0);
    comps.sort((x, y) => y.length - x.length || areaOf(y) - areaOf(x));
    const main = comps[0], frag = comps[1];
    const kind = connectorKind(ctx, rng);
    if (kind && g.joints.length < lim.maxJoints && rng.next() < reconnectP) {
      const near = nearestAttachment(g, main, frag);
      if (near) {
        const used = allIds(g);
        const j = convertJoint({ id: freshId(rng, 'j', used), kind: 'weld', a: { part: near.a.id }, b: { part: near.b.id }, anchorA: near.pa, anchorB: near.pb }, kind, ctx);
        g.joints.push(j);
        continue;
      }
    }
    for (const id of frag) removePartById(g, id);
  }
}

// ───────────────────────── geometric consistency ─────────────────────────

/**
 * Make every revolute / prismatic / weld joint's anchors coincide in the
 * build frame: parts are translated along a spanning forest rooted at fixed
 * mounts (or the largest part). Loop-closing joints that still mismatch first
 * try to slide an anchor along their part; otherwise they are converted to an
 * idealised distance/spring link (if allowed) or removed.
 */
export function solveConsistency(g: Genome, ctxIn: GenomeContext): void {
  const ctx = ctxIn as GenomeContextExt;
  const lim = effectiveLimits(ctx);
  const mounts = mountMap(ctx);
  const pm = partMap(g);
  type Edge = { j: JointGene; na: string; nb: string };
  const edges: Edge[] = [];
  const fixedPos = new Map<string, Vec2>();
  const nodeOf = (r: BodyRef): string | null => {
    if (isPartRef(r)) return pm.has(r.part) ? `p:${r.part}` : null;
    const m = mounts.get(r.mount);
    if (!m) return null;
    const pos = mountBuildPos(ctx, m);
    if (!pos) return null;
    fixedPos.set(`m:${m.id}`, pos);
    return `m:${m.id}`;
  };
  for (const j of g.joints) {
    if (!isCoincident(j.kind)) continue;
    const na = nodeOf(j.a), nb = nodeOf(j.b);
    if (na && nb) edges.push({ j, na, nb });
  }
  const adj = new Map<string, Edge[]>();
  for (const e of edges) {
    (adj.get(e.na) ?? adj.set(e.na, []).get(e.na)!).push(e);
    (adj.get(e.nb) ?? adj.set(e.nb, []).get(e.nb)!).push(e);
  }
  const placed = new Set<string>();
  const tree = new Set<JointGene>();
  const anchorW = (node: string, e: Edge): Vec2 => {
    const isA = e.na === node;
    const anchor = isA ? e.j.anchorA : e.j.anchorB;
    if (node.startsWith('m:')) return mountBuildPos(ctx, mounts.get(node.slice(2))!, anchor) ?? add(fixedPos.get(node)!, anchor);
    return toWorld(pm.get(node.slice(2))!, anchor);
  };
  const bfs = (root: string) => {
    const q = [root];
    placed.add(root);
    while (q.length) {
      const u = q.shift()!;
      for (const e of adj.get(u) ?? []) {
        const v = e.na === u ? e.nb : e.na;
        if (placed.has(v) || v.startsWith('m:')) continue;
        const target = anchorW(u, e);
        const p = pm.get(v.slice(2))!;
        const cur = anchorW(v, e);
        p.x += target.x - cur.x; p.y += target.y - cur.y;
        placed.add(v); tree.add(e.j); q.push(v);
      }
    }
  };
  for (const k of fixedPos.keys()) placed.add(k);
  for (const k of fixedPos.keys()) bfs(k);
  const roots = [...g.parts].sort((x, y) => partArea(y) - partArea(x));
  for (const p of roots) if (!placed.has(`p:${p.id}`)) bfs(`p:${p.id}`);

  // loop-closing joints
  const removeIds = new Set<string>();
  let springs = g.joints.filter((j) => j.kind === 'spring').length;
  for (const e of edges) {
    if (tree.has(e.j)) continue;
    const wa = anchorW(e.na, e), wb = anchorW(e.nb, e);
    if (dist(wa, wb) <= JOINT_TOLERANCE * 0.5) continue;
    let fixed = false;
    if (e.nb.startsWith('p:')) {
      const p = pm.get(e.nb.slice(2))!;
      const cand = toLocal(p, wa);
      if (pointPartDistance(p, cand) <= ANCHOR_TOLERANCE * 0.5) { e.j.anchorB = cand; fixed = true; }
    }
    if (!fixed && e.na.startsWith('p:')) {
      const p = pm.get(e.na.slice(2))!;
      const cand = toLocal(p, wb);
      if (pointPartDistance(p, cand) <= ANCHOR_TOLERANCE * 0.5) { e.j.anchorA = cand; fixed = true; }
    }
    if (!fixed && e.na.startsWith('m:')) {
      const mm = mounts.get(e.na.slice(2))!;
      const off = mountAnchorAt(ctx, mm, wb);
      const at = mountBuildPos(ctx, mm, off);
      if (at && dist(at, wb) <= JOINT_TOLERANCE * 0.5) { e.j.anchorA = off; fixed = true; }
    }
    if (!fixed && e.nb.startsWith('m:')) {
      const mm = mounts.get(e.nb.slice(2))!;
      const off = mountAnchorAt(ctx, mm, wa);
      const at = mountBuildPos(ctx, mm, off);
      if (at && dist(at, wa) <= JOINT_TOLERANCE * 0.5) { e.j.anchorB = off; fixed = true; }
    }
    if (fixed) continue;
    const m = isMountRef(e.j.a) ? mounts.get(e.j.a.mount) : isMountRef(e.j.b) ? mounts.get(e.j.b.mount) : undefined;
    const ok = (k: JointKind) => ctx.build.allowedJoints.includes(k) && (!m || mountAllows(m, k));
    const idx = g.joints.indexOf(e.j);
    if (ok('distance')) g.joints[idx] = convertJoint(e.j, 'distance', ctx);
    else if (ok('spring') && springs < lim.maxSprings) { g.joints[idx] = convertJoint(e.j, 'spring', ctx); springs++; }
    else removeIds.add(e.j.id);
  }
  if (removeIds.size) { g.joints = g.joints.filter((j) => !removeIds.has(j.id)); pruneRefs(g, true); }
}

/** Spring rest lengths (no preload) and distance-link lengths follow the built geometry. */
export function fixLengths(g: Genome, ctxIn: GenomeContext): void {
  const ctx = ctxIn as GenomeContextExt;
  const lim = effectiveLimits(ctx);
  const pm = partMap(g), mounts = mountMap(ctx);
  for (const j of g.joints) {
    if (j.kind !== 'spring' && j.kind !== 'distance') continue;
    const wa = anchorBuild(ctx, pm, mounts, j.a, j.anchorA), wb = anchorBuild(ctx, pm, mounts, j.b, j.anchorB);
    if (!wa || !wb) continue;
    const d = Math.min(dist(wa, wb), 2 * MAX_DIM);
    if (j.kind === 'spring') { if (!lim.allowPreload) j.restLength = d; else j.restLength = clamp(j.restLength, 0, 2 * MAX_DIM); }
    else j.length = j.rope ? clamp(Math.max(j.length, d), 0, 2 * MAX_DIM) : d;
  }
}

// ───────────────────────── scaling / budgets / envelope ─────────────────────────

/** Similarity-scale the machine geometry about a build-frame pivot (dimensions clamp at the global minimum). */
export function scaleGenome(g: Genome, f: number, pivot: Vec2): void {
  if (!(f > 0) || !Number.isFinite(f)) return;
  const pm = partMap(g);
  for (const p of g.parts) {
    p.x = pivot.x + (p.x - pivot.x) * f; p.y = pivot.y + (p.y - pivot.y) * f;
    switch (p.kind) {
      case 'beam': p.length = clamp(p.length * f, MIN_DIM, MAX_DIM); p.thickness = clamp(p.thickness * f, MIN_DIM, MAX_DIM); break;
      case 'plate': p.width = clamp(p.width * f, MIN_DIM, MAX_DIM); p.height = clamp(p.height * f, MIN_DIM, MAX_DIM); break;
      case 'wheel': case 'weight': case 'gear': p.radius = clamp(p.radius * f, MIN_DIM, MAX_RADIUS); break;
      case 'cam': p.baseRadius = clamp(p.baseRadius * f, MIN_DIM, MAX_RADIUS); p.lobeRadius = clamp(p.lobeRadius * f, MIN_DIM, p.baseRadius); p.eccentricity = clamp(p.eccentricity * f, 0, p.baseRadius); break;
      case 'polygon': {
        const { vertices, shift } = fixPolygon(p.vertices.map((v) => mul(v, f)));
        p.vertices = vertices;
        const s = rot(shift, p.angle); p.x += s.x; p.y += s.y;
        break;
      }
    }
  }
  for (const j of g.joints) {
    if (isPartRef(j.a) && pm.has(j.a.part)) j.anchorA = mul(j.anchorA, f);
    if (isPartRef(j.b) && pm.has(j.b.part)) j.anchorB = mul(j.anchorB, f);
    if (j.kind === 'spring') j.restLength = clamp(j.restLength * f, 0, 2 * MAX_DIM);
    if (j.kind === 'distance') j.length = clamp(j.length * f, 0, 2 * MAX_DIM);
    if (j.kind === 'prismatic') {
      j.limits = [clamp(j.limits[0] * f, -MAX_DIM, 0), clamp(j.limits[1] * f, 0, MAX_DIM)];
      if (j.restPosition !== undefined) j.restPosition = clamp(j.restPosition * f, -MAX_DIM, MAX_DIM);
    }
  }
  for (const s of g.sensors) if (s.kind === 'distance') s.origin = mul(s.origin, f);
}

export function translateGenome(g: Genome, d: Vec2): void {
  for (const p of g.parts) { p.x += d.x; p.y += d.y; }
}

/** Build-frame positions of known mounts used by joints. */
function fixedPoints(g: Genome, ctx: GenomeContextExt): Vec2[] {
  const mounts = mountMap(ctx);
  const out: Vec2[] = [];
  for (const j of g.joints) for (const r of [j.a, j.b]) {
    if (!isMountRef(r)) continue;
    const m = mounts.get(r.mount);
    const p = m ? mountBuildPos(ctx, m) : null;
    if (p) out.push(p);
  }
  return out;
}

export function fitBudgets(g: Genome, ctxIn: GenomeContext): void {
  const ctx = ctxIn as GenomeContextExt;
  const lim = effectiveLimits(ctx);
  const fixed = fixedPoints(g, ctx);
  const bb = genomeBounds(g);
  const pivot = fixed[0] ?? { x: (bb.min.x + bb.max.x) / 2, y: (bb.min.y + bb.max.y) / 2 };
  let mass = genomeMass(g);
  if (mass > lim.maxMass && mass > 0) {
    const k = (lim.maxMass * 0.97) / mass;
    for (const p of g.parts) p.density = clamp(p.density * k, L.minDensity, L.maxDensity);
    mass = genomeMass(g);
    if (mass > lim.maxMass) scaleGenome(g, Math.sqrt((lim.maxMass * 0.95) / mass), pivot);
  }
  mass = genomeMass(g);
  if (mass < lim.minMass && mass > 0) {
    const k = (lim.minMass * 1.03) / mass;
    for (const p of g.parts) p.density = clamp(p.density * k, L.minDensity, L.maxDensity);
  }
  const area = genomeMaterialArea(g);
  if (area > lim.maxArea && area > 0) scaleGenome(g, Math.sqrt((lim.maxArea * 0.95) / area), pivot);
}

/** Translate (free machines) or scale about the fixed mount (anchored machines) so every part lies in the envelope. */
export function fitEnvelope(g: Genome, ctxIn: GenomeContext): void {
  const ctx = ctxIn as GenomeContextExt;
  const env = ctx.build.envelope, spawn = ctx.build.spawn;
  const inside = (bb: { min: Vec2; max: Vec2 }) => bb.min.x >= env.min.x && bb.min.y >= env.min.y && bb.max.x <= env.max.x && bb.max.y <= env.max.y;
  let wb = genomeBounds(g, spawn);
  if (g.parts.length === 0 || inside(wb)) return;
  const envW = env.max.x - env.min.x, envH = env.max.y - env.min.y;
  const fixed = fixedPoints(g, ctx);
  if (fixed.length === 0) {
    const w = wb.max.x - wb.min.x, h = wb.max.y - wb.min.y;
    const f = Math.min(1, w > 0 ? (envW * 0.98) / w : 1, h > 0 ? (envH * 0.98) / h : 1);
    if (f < 1) {
      scaleGenome(g, f, toLocal(spawn, { x: (wb.min.x + wb.max.x) / 2, y: (wb.min.y + wb.max.y) / 2 }));
      wb = genomeBounds(g, spawn);
    }
    const m = 1e-4;
    const axis = (lo: number, hi: number, elo: number, ehi: number) => {
      if (hi - lo > ehi - elo) return (elo + ehi) / 2 - (lo + hi) / 2;
      if (lo < elo) return elo - lo + Math.min(m, (ehi - elo - (hi - lo)) / 2);
      if (hi > ehi) return ehi - hi - Math.min(m, (ehi - elo - (hi - lo)) / 2);
      return 0;
    };
    const dw = { x: axis(wb.min.x, wb.max.x, env.min.x, env.max.x), y: axis(wb.min.y, wb.max.y, env.min.y, env.max.y) };
    translateGenome(g, rot(dw, -spawn.angle));
    return;
  }
  // anchored machine: first move / slim individual parts while keeping every joint point where it is
  nudgeInside(g, ctx);
  wb = genomeBounds(g, spawn);
  if (inside(wb)) return;
  // scaling about one mount would pull the machine off any other mount: only when all mounts coincide
  if (fixed.some((p) => dist(p, fixed[0]) > JOINT_TOLERANCE)) return;
  const pw = toWorld(spawn, fixed[0]);
  if (pw.x < env.min.x || pw.x > env.max.x || pw.y < env.min.y || pw.y > env.max.y) return;
  let f = 1;
  if (wb.max.x > env.max.x) f = Math.min(f, (env.max.x - pw.x) / (wb.max.x - pw.x));
  if (wb.min.x < env.min.x) f = Math.min(f, (pw.x - env.min.x) / (pw.x - wb.min.x));
  if (wb.max.y > env.max.y) f = Math.min(f, (env.max.y - pw.y) / (wb.max.y - pw.y));
  if (wb.min.y < env.min.y) f = Math.min(f, (pw.y - env.min.y) / (pw.y - wb.min.y));
  if (f < 1) scaleGenome(g, Math.max(0.01, f * 0.98), fixed[0]);
}

/** Joint anchors (and their joints) carried by a part. */
function anchorsOn(g: Genome, id: string): { j: JointGene; key: 'anchorA' | 'anchorB' }[] {
  const out: { j: JointGene; key: 'anchorA' | 'anchorB' }[] = [];
  for (const j of g.joints) {
    if (isPartRef(j.a) && j.a.part === id) out.push({ j, key: 'anchorA' });
    if (isPartRef(j.b) && j.b.part === id) out.push({ j, key: 'anchorB' });
  }
  return out;
}

/**
 * Translate part `p` by `d` (build frame) while every joint point on it stays
 * where it is in the build frame (its local anchors are re-expressed). Applied
 * only when every anchor still lies on the part (within tolerance). Returns success.
 */
export function shiftPartKeepingAnchors(g: Genome, p: PartGene, d: Vec2): boolean {
  const as = anchorsOn(g, p.id);
  const moved = { ...p, x: p.x + d.x, y: p.y + d.y } as PartGene;
  const next = as.map(({ j, key }) => toLocal(moved, toWorld(p, j[key])));
  if (next.some((a) => pointPartDistance(moved, a) > ANCHOR_TOLERANCE * 0.45)) return false;
  p.x = moved.x; p.y = moved.y;
  as.forEach(({ j, key }, i) => { j[key] = next[i]; });
  return true;
}

/** Thin a part's cross dimension (beam thickness, plate's smaller side). False when nothing to thin. */
function slimPart(g: Genome, p: PartGene): boolean {
  const keep = (sx: number, sy: number) => {
    for (const { j, key } of anchorsOn(g, p.id)) j[key] = { x: j[key].x * sx, y: j[key].y * sy };
  };
  if (p.kind === 'beam' && p.thickness > MIN_DIM * 1.01) { const t = Math.max(MIN_DIM, p.thickness * 0.6); keep(1, t / p.thickness); p.thickness = t; return true; }
  if (p.kind === 'plate') {
    if (p.height <= p.width && p.height > MIN_DIM * 1.01) { const h = Math.max(MIN_DIM, p.height * 0.6); keep(1, h / p.height); p.height = h; return true; }
    if (p.width < p.height && p.width > MIN_DIM * 1.01) { const w = Math.max(MIN_DIM, p.width * 0.6); keep(w / p.width, 1); p.width = w; return true; }
  }
  return false;
}

/** Move (and, if needed, slim) parts that stick out of the envelope without breaking any joint coincidence. */
export function nudgeInside(g: Genome, ctxIn: GenomeContext): void {
  const ctx = ctxIn as GenomeContextExt;
  const env = ctx.build.envelope, spawn = ctx.build.spawn;
  const m = 1e-5;
  for (const p of g.parts) {
    for (let t = 0; t < 4; t++) {
      const bb = partAABB(p, spawn);
      if (bb.min.x >= env.min.x && bb.min.y >= env.min.y && bb.max.x <= env.max.x && bb.max.y <= env.max.y) break;
      const ax = (lo: number, hi: number, elo: number, ehi: number) => {
        const slack = ehi - elo - (hi - lo);
        if (slack < 0) return NaN;
        return lo < elo ? elo - lo + Math.min(m, slack / 2) : hi > ehi ? ehi - hi - Math.min(m, slack / 2) : 0;
      };
      const dx = ax(bb.min.x, bb.max.x, env.min.x, env.max.x), dy = ax(bb.min.y, bb.max.y, env.min.y, env.max.y);
      if (Number.isFinite(dx) && Number.isFinite(dy) && shiftPartKeepingAnchors(g, p, rot({ x: dx, y: dy }, -spawn.angle))) break;
      if (!slimPart(g, p)) break;
    }
  }
}

/**
 * Keep parts out of the context's scenery keep-out boxes (best effort): a free
 * machine is translated as a whole; parts of an anchored machine are moved
 * individually while keeping their joint points.
 */
export function fitScenery(g: Genome, ctxIn: GenomeContext): void {
  const ctx = ctxIn as GenomeContextExt;
  if (!ctx.keepOut?.length || !g.parts.length) return;
  const spawn = ctx.build.spawn, env = ctx.build.envelope;
  const inEnv = () => { const b = genomeBounds(g, spawn); return b.min.x >= env.min.x && b.min.y >= env.min.y && b.max.x <= env.max.x && b.max.y <= env.max.y; };
  const grow = (v: Vec2) => { const l = len(v); return l > 0 ? mul(v, (l + 0.004) / l) : v; };
  if (!fixedPoints(g, ctx).length) {
    for (let round = 0; round < 4; round++) {
      const vs = sceneryViolations(g, ctx);
      if (!vs.length) return;
      const base = vs.reduce((s, v) => s + v.depth, 0);
      let best: { d: Vec2; score: number } | null = null;
      for (const v of vs) {
        const d = rot(grow(v.push), -spawn.angle);
        translateGenome(g, d);
        const after = sceneryViolations(g, ctx);
        const score = after.reduce((s, x) => s + x.depth, 0) + (inEnv() ? 0 : 1e3);
        translateGenome(g, mul(d, -1));
        if (score < base && (!best || score < best.score)) best = { d, score };
      }
      if (!best) return;
      translateGenome(g, best.d);
    }
    return;
  }
  for (let round = 0; round < 3; round++) {
    const vs = sceneryViolations(g, ctx);
    if (!vs.length) return;
    let any = false;
    for (const v of vs) {
      const p = g.parts[v.index];
      const before = { x: p.x, y: p.y };
      if (!shiftPartKeepingAnchors(g, p, rot(grow(v.push), -spawn.angle))) continue;
      const bb = partAABB(p, spawn);
      if (bb.min.x < env.min.x || bb.min.y < env.min.y || bb.max.x > env.max.x || bb.max.y > env.max.y) {
        shiftPartKeepingAnchors(g, p, { x: before.x - p.x, y: before.y - p.y });
        continue;
      }
      any = true;
    }
    if (!any) return;
  }
}

/** Put overlapping, not directly jointed parts on different collision layers where possible. */
export function assignLayers(g: Genome): void {
  if (g.parts.length < 2 || g.parts.length > 40) return;
  const adj = new Set<string>();
  for (const j of g.joints) if (isPartRef(j.a) && isPartRef(j.b)) { adj.add(`${j.a.part}|${j.b.part}`); adj.add(`${j.b.part}|${j.a.part}`); }
  const overl = g.parts.map(() => [] as number[]);
  for (let i = 0; i < g.parts.length; i++) for (let k = i + 1; k < g.parts.length; k++) {
    const p = g.parts[i], q = g.parts[k];
    if (adj.has(`${p.id}|${q.id}`)) continue;
    if (partsOverlap(p, q)) { overl[i].push(k); overl[k].push(i); }
  }
  for (let i = 0; i < g.parts.length; i++) {
    if (!overl[i].length) continue;
    const usedL = new Set(overl[i].map((k) => g.parts[k].layer));
    if (!usedL.has(g.parts[i].layer)) continue;
    for (let l = 0; l < L.maxLayers; l++) if (!usedL.has(l)) { g.parts[i].layer = l; break; }
  }
  // The greedy pass keeps every part it can and moves parts in index order, so a dense cluster of crossings can
  // end with two overlapping, not jointed parts on one plane (the contact solver then fights the joints holding
  // them inside each other, visibly, for the whole run). A DSatur colouring of the overlap graph usually finds a
  // conflict-free assignment; it is used only when it leaves fewer same-plane overlaps.
  const conflicts = (lay: (i: number) => number) => { let c = 0; for (let i = 0; i < overl.length; i++) for (const k of overl[i]) if (k > i && lay(i) === lay(k)) c++; return c; };
  const now = conflicts((i) => g.parts[i].layer);
  if (!now) return;
  const col = dsatur(overl, g.parts.map((p) => p.layer), L.maxLayers);
  if (conflicts((i) => col[i]) < now) g.parts.forEach((p, i) => { p.layer = col[i]; });
}

/**
 * DSatur graph colouring with `k` colours (deterministic): vertices in order of most distinct neighbour colours,
 * then degree, then index; each takes its preferred colour (`pref`, its current layer) if free, else the lowest
 * free colour, else the colour least used among its neighbours. Isolated vertices keep `pref`.
 */
function dsatur(adj: number[][], pref: number[], k: number): number[] {
  const n = adj.length, col = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) if (!adj[i].length) col[i] = pref[i];
  for (;;) {
    let v = -1, vs = -1, vd = -1;
    for (let i = 0; i < n; i++) {
      if (col[i] >= 0) continue;
      const sat = new Set(adj[i].map((j) => col[j]).filter((c) => c >= 0)).size;
      if (sat > vs || (sat === vs && adj[i].length > vd)) { v = i; vs = sat; vd = adj[i].length; }
    }
    if (v < 0) return col;
    const used = new Array<number>(k).fill(0);
    for (const j of adj[v]) if (col[j] >= 0) used[col[j]]++;
    if (pref[v] >= 0 && pref[v] < k && !used[pref[v]]) col[v] = pref[v];
    else {
      let c = used.findIndex((u) => u === 0);
      if (c < 0) { c = 0; for (let l = 1; l < k; l++) if (used[l] < used[c]) c = l; }
      col[v] = c;
    }
  }
}

// ───────────────────────── repair driver ─────────────────────────

function errorIndices(issues: ValidationIssue[], key: string): Set<number> {
  const s = new Set<number>();
  const re = new RegExp(`^${key}\\[(\\d+)\\]`);
  for (const i of issues) if (i.severity === 'error' && i.path) { const m = re.exec(i.path); if (m) s.add(Number(m[1])); }
  return s;
}

/** Ids of parts directly jointed to a mount. */
function mountCarriers(g: Genome): Set<string> {
  const s = new Set<string>();
  for (const j of g.joints) {
    if (!isMountRef(j.a) && !isMountRef(j.b)) continue;
    if (isPartRef(j.a)) s.add(j.a.part);
    if (isPartRef(j.b)) s.add(j.b.part);
  }
  return s;
}

function singlePartFallback(src: Genome | null, ctxIn: GenomeContext, rng: Rng): Genome | null {
  const ctx = ctxIn as GenomeContextExt;
  const b = ctx.build;
  const lim = effectiveLimits(ctx);
  if (!b.allowedParts.length || lim.maxParts < 1) return null;
  const pref = src?.parts.find((p) => b.allowedParts.includes(p.kind))?.kind ?? b.allowedParts[0];
  const env = b.envelope;
  const envMin = Math.min(env.max.x - env.min.x, env.max.y - env.min.y);
  if (!(envMin >= MIN_DIM)) return null;
  const c = toLocal(b.spawn, { x: (env.min.x + env.max.x) / 2, y: (env.min.y + env.max.y) / 2 });
  for (const frac of [0.3, 0.15, 0.06, 0.02, 0.0]) {
    const s = Math.max(MIN_DIM, envMin * frac) * 0.999;
    let p: PartGene = { id: 'p-core', kind: 'plate', x: c.x, y: c.y, angle: wrapAngle(-b.spawn.angle), density: 500, friction: 0.6, restitution: 0.1, layer: 0, width: s, height: s };
    if (pref !== 'plate') p = swapPartKind(p, pref);
    if (p.kind === 'beam') { p.length = s; p.thickness = Math.max(MIN_DIM, s * 0.2); }
    if (p.kind === 'wheel' || p.kind === 'gear' || p.kind === 'weight') p.radius = Math.max(MIN_DIM, s / 2);
    if (p.kind === 'cam') { p.baseRadius = Math.max(MIN_DIM, s / 4); p.lobeRadius = p.baseRadius * 0.5 < MIN_DIM ? MIN_DIM : p.baseRadius * 0.5; p.eccentricity = Math.min(p.baseRadius, p.baseRadius * 0.6); if (p.lobeRadius > p.baseRadius) p.lobeRadius = p.baseRadius; }
    const a = partArea(p);
    const lo = Math.max(L.minDensity, lim.minMass / a), hi = Math.min(L.maxDensity, lim.maxMass / a);
    if (lo > hi) continue;
    p.density = clamp(500, lo, hi);
    const g = createEmptyGenome(src?.id ?? rng.id('g'));
    if (src) { g.lineage = { ...src.lineage, parents: [...src.lineage.parents] }; if (src.name) g.name = src.name; if (src.meta) g.meta = { ...src.meta }; }
    g.parts.push(p);
    fitEnvelope(g, ctx);
    fitScenery(g, ctx);
    if (ctx.keepOut?.length && sceneryViolations(g, ctx).length) {
      // try a few other spots inside the envelope
      const env2 = b.envelope;
      for (const [fx, fy] of [[0.5, 0.8], [0.5, 0.95], [0.25, 0.8], [0.75, 0.8], [0.5, 0.6], [0.2, 0.5], [0.8, 0.5]]) {
        const w = { x: env2.min.x + fx * (env2.max.x - env2.min.x), y: env2.min.y + fy * (env2.max.y - env2.min.y) };
        const c2 = toLocal(b.spawn, w);
        p.x = c2.x; p.y = c2.y;
        fitEnvelope(g, ctx);
        if (!sceneryViolations(g, ctx).length) break;
      }
    }
    if (!hasErrors(validate(g, ctx))) return g;
  }
  return null;
}

/**
 * Repair any (structurally typed, possibly garbage) genome against a context.
 * Returns a NEW genome that passes validate() with zero errors, or null.
 */
export function repair(input: Genome, ctxIn: GenomeContext, rng: Rng): Genome | null {
  const ctx = ctxIn as GenomeContextExt;
  let g: Genome;
  try {
    g = sanitize(input, rng);
  } catch {
    return null;
  }
  try {
    if (!applyContext(g, ctx, rng)) return singlePartFallback(null, ctx, rng);
    let last: ValidationIssue[] = [];
    for (let it = 0; it < 8; it++) {
      pruneRefs(g, it > 0);
      dropInconsistentGearLoops(g);
      applyContext(g, ctx, rng);
      snapAnchors(g);
      ensureConnected(g, ctx, rng, it < 2 ? 0.6 : it < 4 ? 0.3 : 0);
      solveConsistency(g, ctx);
      fixLengths(g, ctx);
      fitBudgets(g, ctx);
      fitEnvelope(g, ctx);
      solveConsistency(g, ctx);
      fixLengths(g, ctx);
      fitScenery(g, ctx);
      pruneRefs(g);
      if (g.parts.length === 0) break;
      last = validate(g, ctx);
      if (!hasErrors(last)) {
        // best effort: drop free (non-mount) parts that still start inside scenery
        if (it < 6 && g.parts.length > 1) {
          const carried = mountCarriers(g);
          const bad = sceneryViolations(g, ctx).map((v) => v.part.id).filter((id) => !carried.has(id));
          if (bad.length && bad.length < g.parts.length) { for (const id of bad) removePartById(g, id); continue; }
        }
        assignLayers(g);
        return g;
      }
      // escalate
      const idsAtCheck = g.parts.map((p) => p.id);
      if (it >= 1) {
        const bad = errorIndices(last, 'joints');
        if (bad.size) g.joints = g.joints.filter((_, i) => !bad.has(i));
        const bg = errorIndices(last, 'gears'), bs = errorIndices(last, 'sensors'), bc = errorIndices(last, 'controllers');
        if (bg.size) g.gears = g.gears.filter((_, i) => !bg.has(i));
        if (bs.size) g.sensors = g.sensors.filter((_, i) => !bs.has(i));
        if (bc.size) g.controllers = g.controllers.filter((_, i) => !bc.has(i));
      }
      if (it >= 2 && last.some((i) => i.severity === 'error' && (i.code === 'max-mass' || i.code === 'max-area'))) {
        g.joints = g.joints.filter((j) => !isMountRef(j.a) && !isMountRef(j.b));
      }
      const carried = mountCarriers(g);
      const envBad = g.parts.filter((_, i) => last.some((x) => x.severity === 'error' && x.code === 'envelope' && x.path === `parts[${i}]`));
      if (it >= 2 && envBad.length) {
        // prefer dropping free offenders; release a mount-carrying offender from its mount joints only later
        const free = envBad.filter((p) => !carried.has(p.id));
        if (free.length && free.length < g.parts.length) for (const p of free) removePartById(g, p.id);
        else if (it >= 4) {
          const ids = new Set(envBad.map((p) => p.id));
          g.joints = g.joints.filter((j) => !((isMountRef(j.a) || isMountRef(j.b)) && ((isPartRef(j.a) && ids.has(j.a.part)) || (isPartRef(j.b) && ids.has(j.b.part)))));
        }
      }
      if (it >= 3) {
        const bad = errorIndices(last, 'parts');
        if (it < 5) for (const i of [...bad]) if (carried.has(idsAtCheck[i]) && last.some((x) => x.code === 'envelope' && x.path === `parts[${i}]`)) bad.delete(i);
        const present = new Set(g.parts.map((p) => p.id));
        const ids = [...bad].map((i) => idsAtCheck[i]).filter((id) => id !== undefined && present.has(id));
        if (ids.length && ids.length < g.parts.length) {
          for (const id of ids) removePartById(g, id);
        } else if (ids.length) {
          while (g.parts.length > 1) removeLeafPart(g);
        }
      }
      if (it >= 5 && g.parts.length > 1) removeLeafPart(g);
    }
    return singlePartFallback(g.parts.length ? g : null, ctx, rng);
  } catch {
    try { return singlePartFallback(null, ctx, rng); } catch { return null; }
  }
}

