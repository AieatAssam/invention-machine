/**
 * Pure genome editing operations for the Invention Workshop. Coordinates are
 * in the machine BUILD frame unless noted; the challenge's `build.spawn` pose
 * maps build → world. Every function returns a new genome (never mutates).
 */
import type {
  BodyRef, ChallengeSpec, ControllerGene, ControllerKind, Genome, GenomeContext, JointGene, JointKind, PartGene, PartKind, Pose, SensorGene, SensorKind, Vec2,
} from '@/core';
import { GENOME_LIMITS } from '@/core';
import { COMPONENT_LIBRARY, attachmentPoints, mountBuildPos, partAABB, type AttachmentPoint } from '@/genome';
import { add, dist, round, rotate, sub, toLocal, toWorld } from '../shared/geom';

export type WsKind = 'part' | 'joint' | 'sensor' | 'controller' | 'gear';
export interface WsSel { kind: WsKind; id: string }

export function contextFromSpec(spec: ChallengeSpec): GenomeContext {
  const objectPoses: Record<string, Pose> = {};
  for (const o of spec.objects) objectPoses[o.id] = o.pose;
  return { build: spec.build, mounts: spec.mounts, objectPoses };
}

export const isPart = (r: BodyRef): r is { part: string } => typeof (r as { part?: unknown }).part === 'string';
export const isMount = (r: BodyRef): r is { mount: string } => typeof (r as { mount?: unknown }).mount === 'string' && !isPart(r);
export const refLabel = (r: BodyRef) => (isPart(r) ? r.part : `mount ${r.mount}`);

function allIds(g: Genome): Set<string> {
  return new Set([...g.parts.map((p) => p.id), ...g.joints.map((j) => j.id), ...g.gears.map((x) => x.id), ...g.sensors.map((x) => x.id), ...g.controllers.map((x) => x.id)]);
}
export function freshId(g: Genome, prefix: string, extra: Iterable<string> = []): string {
  const used = allIds(g);
  for (const e of extra) used.add(e);
  for (let i = 1; i < 100000; i++) { const id = `${prefix}${i}`; if (!used.has(id)) return id; }
  return `${prefix}${Date.now().toString(36)}`;
}

const rp = (n: number) => round(n, 5);

/** Default part of a kind from COMPONENT_LIBRARY param defaults. */
export function defaultPart(kind: PartKind, id: string, at: Vec2, angle = 0): PartGene {
  const params = Object.fromEntries(COMPONENT_LIBRARY.parts[kind].params.map((p) => [p.name, p.default]));
  const base = { id, x: rp(at.x), y: rp(at.y), angle, density: params.density ?? 500, friction: params.friction ?? 0.6, restitution: params.restitution ?? 0.1, layer: params.layer ?? 0 };
  switch (kind) {
    case 'beam': return { ...base, kind, length: params.length, thickness: params.thickness };
    case 'plate': return { ...base, kind, width: params.width, height: params.height };
    case 'wheel': return { ...base, kind, radius: params.radius };
    case 'gear': return { ...base, kind, radius: params.radius, teeth: params.teeth };
    case 'cam': return { ...base, kind, baseRadius: params.baseRadius, lobeRadius: params.lobeRadius, eccentricity: params.eccentricity };
    case 'weight': return { ...base, kind, radius: params.radius, density: 3000 };
    case 'polygon': return { ...base, kind, vertices: regularPolygon(Math.round(params.vertices ?? 5), 0.2) };
  }
}

export function regularPolygon(n: number, r: number): Vec2[] {
  const k = Math.max(3, Math.min(GENOME_LIMITS.maxPolygonVertices, Math.round(n)));
  return Array.from({ length: k }, (_, i) => { const a = (i / k) * Math.PI * 2 - Math.PI / 2; return { x: rp(r * Math.cos(a)), y: rp(r * Math.sin(a)) }; });
}

export function addPart(g: Genome, kind: PartKind, at: Vec2): { genome: Genome; id: string } {
  const id = freshId(g, 'p');
  return { genome: { ...g, parts: [...g.parts, defaultPart(kind, id, at)] }, id };
}

export function updatePart(g: Genome, id: string, fn: (p: PartGene) => PartGene): Genome {
  let changed = false;
  const parts = g.parts.map((p) => { if (p.id !== id) return p; const q = fn(p); if (q !== p) changed = true; return q; });
  return changed ? { ...g, parts } : g;
}
export function updateJoint(g: Genome, id: string, fn: (j: JointGene) => JointGene): Genome {
  let changed = false;
  const joints = g.joints.map((j) => { if (j.id !== id) return j; const q = fn(j); if (q !== j) changed = true; return q; });
  return changed ? { ...g, joints } : g;
}
export function updateController(g: Genome, id: string, fn: (c: ControllerGene) => ControllerGene): Genome {
  return { ...g, controllers: g.controllers.map((c) => (c.id === id ? fn(c) : c)) };
}
export function updateSensor(g: Genome, id: string, fn: (s: SensorGene) => SensorGene): Genome {
  return { ...g, sensors: g.sensors.map((s) => (s.id === id ? fn(s) : s)) };
}

/** Parts connected to `ids` through part–part joints (mount joints are not followed). */
export function assemblyOf(g: Genome, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  const stack = [...out];
  while (stack.length) {
    const id = stack.pop()!;
    for (const j of g.joints) {
      if (!isPart(j.a) || !isPart(j.b)) continue;
      const other = j.a.part === id ? j.b.part : j.b.part === id ? j.a.part : null;
      if (other && !out.has(other)) { out.add(other); stack.push(other); }
    }
  }
  return out;
}

export function moveParts(g: Genome, ids: Iterable<string>, d: Vec2): Genome {
  const set = new Set(ids);
  if (!set.size || (d.x === 0 && d.y === 0)) return g;
  return { ...g, parts: g.parts.map((p) => (set.has(p.id) ? { ...p, x: rp(p.x + d.x), y: rp(p.y + d.y) } : p)) };
}

/** Rotate parts rigidly about a pivot (build frame). */
export function rotateParts(g: Genome, ids: Iterable<string>, pivot: Vec2, dAngle: number): Genome {
  const set = new Set(ids);
  if (!set.size || dAngle === 0) return g;
  return {
    ...g,
    parts: g.parts.map((p) => {
      if (!set.has(p.id)) return p;
      const c = add(pivot, rotate(sub(p, pivot), dAngle));
      return { ...p, x: rp(c.x), y: rp(c.y), angle: rp(p.angle + dAngle) };
    }),
  };
}

export function setPartAngle(g: Genome, id: string, angle: number): Genome {
  return updatePart(g, id, (p) => ({ ...p, angle: rp(angle) }));
}

export type PartHandle = 'end-a' | 'end-b' | 'r' | 'ne' | 'nw' | 'se' | 'sw' | 'e' | 'w' | 'n' | 's';

/** Resize handles in part-local coordinates. */
export function partHandles(p: PartGene): { handle: PartHandle; x: number; y: number }[] {
  switch (p.kind) {
    case 'beam': return [{ handle: 'end-a', x: -p.length / 2, y: 0 }, { handle: 'end-b', x: p.length / 2, y: 0 }];
    case 'plate': { const hx = p.width / 2, hy = p.height / 2; return [{ handle: 'ne', x: hx, y: hy }, { handle: 'nw', x: -hx, y: hy }, { handle: 'se', x: hx, y: -hy }, { handle: 'sw', x: -hx, y: -hy }, { handle: 'e', x: hx, y: 0 }, { handle: 'w', x: -hx, y: 0 }, { handle: 'n', x: 0, y: hy }, { handle: 's', x: 0, y: -hy }]; }
    case 'wheel': case 'gear': case 'weight': return [{ handle: 'r', x: p.radius, y: 0 }];
    case 'cam': return [{ handle: 'r', x: 0, y: p.baseRadius }];
    case 'polygon': return [];
  }
}

const MIN = GENOME_LIMITS.minDimension, MAXD = GENOME_LIMITS.maxDimension;
const cl = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Scale anchors of joints attached to `partId` (keeps endpoints at the same relative spot of a resized part). */
function scaleAnchors(g: Genome, partId: string, sx: number, sy: number, shift: Vec2 = { x: 0, y: 0 }): JointGene[] {
  return g.joints.map((j) => {
    let next = j;
    if (isPart(j.a) && j.a.part === partId) next = { ...next, anchorA: { x: rp(j.anchorA.x * sx - shift.x), y: rp(j.anchorA.y * sy - shift.y) } };
    if (isPart(j.b) && j.b.part === partId) next = { ...next, anchorB: { x: rp(j.anchorB.x * sx - shift.x), y: rp(j.anchorB.y * sy - shift.y) } };
    return next;
  });
}

/** Drag a resize handle of a part to build-frame point q (opposite side fixed). Attached anchors scale along. */
export function resizePart(g: Genome, id: string, handle: PartHandle, q: Vec2): Genome {
  const p = g.parts.find((x) => x.id === id);
  if (!p) return g;
  const l = toLocal(p, q);
  switch (p.kind) {
    case 'beam': {
      const h = p.length / 2;
      const fixed = handle === 'end-a' ? h : -h;
      const moving = handle === 'end-a' ? Math.min(fixed - MIN, l.x) : Math.max(fixed + MIN, l.x);
      const length = rp(cl(Math.abs(moving - fixed), MIN, MAXD));
      const cLocal = { x: (fixed + (handle === 'end-a' ? fixed - length : fixed + length)) / 2, y: 0 };
      const c = toWorld(p, cLocal);
      const sx = length / p.length;
      const parts = g.parts.map((x) => (x.id === id ? { ...p, length, x: rp(c.x), y: rp(c.y) } : x));
      return { ...g, parts, joints: scaleAnchors(g, id, sx, 1) };
    }
    case 'plate': {
      let x0 = -p.width / 2, x1 = p.width / 2, y0 = -p.height / 2, y1 = p.height / 2;
      if (handle.includes('e')) x1 = Math.max(x0 + MIN, l.x);
      if (handle.includes('w')) x0 = Math.min(x1 - MIN, l.x);
      if (handle.includes('n')) y1 = Math.max(y0 + MIN, l.y);
      if (handle.includes('s')) y0 = Math.min(y1 - MIN, l.y);
      const width = rp(cl(x1 - x0, MIN, MAXD)), height = rp(cl(y1 - y0, MIN, MAXD));
      const cLocal = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
      const c = toWorld(p, cLocal);
      const parts = g.parts.map((x) => (x.id === id ? { ...p, width, height, x: rp(c.x), y: rp(c.y) } : x));
      // anchors: keep world positions relative to the box proportionally
      const joints = g.joints.map((j) => {
        const fix = (a: Vec2) => ({ x: rp(((a.x + p.width / 2) / p.width) * width - width / 2), y: rp(((a.y + p.height / 2) / p.height) * height - height / 2) });
        let n = j;
        if (isPart(j.a) && j.a.part === id) n = { ...n, anchorA: fix(j.anchorA) };
        if (isPart(j.b) && j.b.part === id) n = { ...n, anchorB: fix(j.anchorB) };
        return n;
      });
      return { ...g, parts, joints };
    }
    case 'wheel': case 'gear': case 'weight': {
      const r = rp(cl(Math.hypot(l.x, l.y), MIN, MAXD / 2));
      const s = r / p.radius;
      return { ...g, parts: g.parts.map((x) => (x.id === id ? { ...p, radius: r } : x)), joints: scaleAnchors(g, id, s, s) };
    }
    case 'cam': {
      const r = rp(cl(Math.hypot(l.x, l.y), MIN, MAXD / 2));
      return updatePart(g, id, () => ({ ...p, baseRadius: r }));
    }
    default: return g;
  }
}

/** Set one numeric parameter (from COMPONENT_LIBRARY param defs) on a part, clamped. */
export function setPartParam(g: Genome, id: string, name: string, value: number): Genome {
  const p = g.parts.find((x) => x.id === id);
  if (!p || !Number.isFinite(value)) return g;
  const def = COMPONENT_LIBRARY.parts[p.kind].params.find((d) => d.name === name);
  const v = def ? cl(def.integer ? Math.round(value) : value, def.min, def.max) : value;
  if (p.kind === 'polygon' && name === 'vertices') return updatePart(g, id, () => ({ ...p, vertices: regularPolygon(v, Math.max(0.05, maxRadius(p.vertices))) }));
  if (p.kind === 'beam' && name === 'length') {
    const parts = g.parts.map((x) => (x.id === id ? { ...p, length: v } : x));
    return { ...g, parts, joints: scaleAnchors(g, id, v / p.length, 1) };
  }
  if ((p.kind === 'wheel' || p.kind === 'gear' || p.kind === 'weight') && name === 'radius') {
    const s = v / p.radius;
    return { ...g, parts: g.parts.map((x) => (x.id === id ? { ...p, radius: v } : x)), joints: scaleAnchors(g, id, s, s) };
  }
  return updatePart(g, id, () => ({ ...p, [name]: v } as PartGene));
}
const maxRadius = (vs: Vec2[]) => Math.max(...vs.map((q) => Math.hypot(q.x, q.y)));

// ───────────────────────────── attachment & joints ─────────────────────────────

export interface Endpoint { ref: BodyRef; /** anchor in the body's local frame (mount: offset, normally 0,0) */ anchor: Vec2 }

/** Build-frame position of an endpoint. */
export function endpointBuild(g: Genome, ctx: GenomeContext, e: Endpoint): Vec2 | null {
  if (isPart(e.ref)) {
    const p = g.parts.find((x) => x.id === (e.ref as { part: string }).part);
    return p ? toWorld(p, e.anchor) : null;
  }
  const m = ctx.mounts.find((x) => x.id === (e.ref as { mount: string }).mount);
  return m ? mountBuildPos(ctx, m, e.anchor) : null;
}

export interface SnapTarget { ref: BodyRef; anchor: Vec2; at: Vec2; name: string }

/** All attachment points (build frame): part attachment points + mounts. */
export function snapTargets(g: Genome, ctx: GenomeContext, exclude?: string): SnapTarget[] {
  const out: SnapTarget[] = [];
  for (const p of g.parts) {
    if (p.id === exclude) continue;
    for (const a of attachmentPoints(p)) out.push({ ref: { part: p.id }, anchor: { x: a.x, y: a.y }, at: toWorld(p, a), name: `${p.id}·${a.name}` });
  }
  for (const m of ctx.mounts) {
    const at = mountBuildPos(ctx, m);
    if (at) out.push({ ref: { mount: m.id }, anchor: { x: 0, y: 0 }, at, name: `mount ${m.id}` });
  }
  return out;
}

export function nearestSnap(targets: SnapTarget[], q: Vec2, maxDist: number): SnapTarget | null {
  let best: SnapTarget | null = null, bd = maxDist;
  for (const t of targets) { const d = dist(t.at, q); if (d <= bd) { bd = d; best = t; } }
  return best;
}

/** Attachment point of a part nearest to a build point. */
export function nearestAttachment(p: PartGene, q: Vec2): AttachmentPoint {
  const l = toLocal(p, q);
  let best = attachmentPoints(p)[0], bd = Infinity;
  for (const a of attachmentPoints(p)) { const d = Math.hypot(a.x - l.x, a.y - l.y); if (d < bd) { bd = d; best = a; } }
  return best;
}

const COINCIDENT: JointKind[] = ['revolute', 'prismatic', 'weld'];

/** Default joint gene of a kind between two endpoints (lengths taken from the built distance). */
export function defaultJoint(kind: JointKind, id: string, a: Endpoint, b: Endpoint, builtDistance: number): JointGene {
  const base = { id, a: a.ref, b: b.ref, anchorA: { x: rp(a.anchor.x), y: rp(a.anchor.y) }, anchorB: { x: rp(b.anchor.x), y: rp(b.anchor.y) } };
  const d = rp(builtDistance);
  switch (kind) {
    case 'revolute': return { ...base, kind, limits: null, motor: null };
    case 'prismatic': return { ...base, kind, axis: { x: 1, y: 0 }, limits: [-0.2, 0.2], motor: null };
    case 'weld': return { ...base, kind };
    case 'spring': return { ...base, kind, restLength: d, stiffness: 2000, damping: 50 };
    case 'distance': return { ...base, kind, length: d };
  }
}

/**
 * Connect two endpoints with a joint. For revolute / prismatic / weld the
 * anchors must coincide: B's assembly is translated onto A's anchor (unless B
 * is a mount, or already in A's assembly — then the anchors are left and
 * validation reports any mismatch, which Repair can solve).
 */
export function connect(g: Genome, ctx: GenomeContext, kind: JointKind, a: Endpoint, b: Endpoint): { genome: Genome; id: string; moved: string[] } | null {
  if (isMount(a.ref) && isMount(b.ref)) return null;
  if (isPart(a.ref) && isPart(b.ref) && a.ref.part === b.ref.part) return null;
  // Mounts always go on side A only if B is a part: prefer part on side a for readability
  let A = a, B = b;
  if (isMount(A.ref) && isPart(B.ref)) { A = b; B = a; }
  let genome = g;
  let moved: string[] = [];
  const pa = endpointBuild(genome, ctx, A), pb = endpointBuild(genome, ctx, B);
  if (!pa || !pb) return null;
  if (COINCIDENT.includes(kind)) {
    if (isPart(B.ref)) {
      const asmA = isPart(A.ref) ? assemblyOf(genome, [A.ref.part]) : new Set<string>();
      if (!asmA.has(B.ref.part)) {
        const asmB = assemblyOf(genome, [B.ref.part]);
        genome = moveParts(genome, asmB, sub(pa, pb));
        moved = [...asmB];
      }
    } else if (isPart(A.ref)) {
      // B is a mount: move A's assembly onto the mount
      const asmA = assemblyOf(genome, [A.ref.part]);
      genome = moveParts(genome, asmA, sub(pb, pa));
      moved = [...asmA];
    }
  }
  const pa2 = endpointBuild(genome, ctx, A)!, pb2 = endpointBuild(genome, ctx, B)!;
  const id = freshId(genome, 'j');
  const j = defaultJoint(kind, id, A, B, dist(pa2, pb2));
  return { genome: { ...genome, joints: [...genome.joints, j] }, id, moved };
}

/** Move one end of a joint to a new endpoint (re-targeting it); coincident joints move both anchors together. */
export function setJointEndpoint(g: Genome, ctx: GenomeContext, id: string, side: 'a' | 'b', e: Endpoint): Genome {
  const j = g.joints.find((x) => x.id === id);
  if (!j) return g;
  const otherRef = side === 'a' ? j.b : j.a;
  if (isPart(otherRef) && isPart(e.ref) && otherRef.part === e.ref.part) return g;
  let next: JointGene = side === 'a' ? { ...j, a: e.ref, anchorA: { x: rp(e.anchor.x), y: rp(e.anchor.y) } } : { ...j, b: e.ref, anchorB: { x: rp(e.anchor.x), y: rp(e.anchor.y) } };
  if (COINCIDENT.includes(j.kind)) {
    // keep the other anchor on the same build point when it is a part
    const at = endpointBuild(g, ctx, e);
    const other = side === 'a' ? next.b : next.a;
    if (at && isPart(other)) {
      const op = g.parts.find((p) => p.id === other.part);
      if (op) {
        const local = toLocal(op, at);
        const anc = { x: rp(local.x), y: rp(local.y) };
        next = side === 'a' ? { ...next, anchorB: anc } : { ...next, anchorA: anc };
      }
    }
  } else {
    const pa = endpointBuild(g, ctx, { ref: next.a, anchor: next.anchorA }), pb = endpointBuild(g, ctx, { ref: next.b, anchor: next.anchorB });
    if (pa && pb) {
      if (next.kind === 'spring') next = { ...next, restLength: rp(dist(pa, pb)) };
      if (next.kind === 'distance') next = { ...next, length: rp(dist(pa, pb)) };
    }
  }
  return { ...g, joints: g.joints.map((x) => (x.id === id ? next : x)) };
}

// ───────────────────────────── controllers, motors, sensors, gears ─────────────────────────────

export function defaultController(kind: ControllerKind, id: string, sensorId?: string): ControllerGene {
  switch (kind) {
    case 'constant': return { id, kind, value: 1 };
    case 'oscillator': return { id, kind, waveform: 'sine', amplitude: 1, frequency: 1, phase: 0, offset: 0 };
    case 'neuron': return { id, kind, inputs: sensorId ? [{ sensor: sensorId, weight: 1 }] : [], bias: 0 };
    case 'threshold': return { id, kind, sensor: sensorId ?? '', threshold: 0.5, hysteresis: 0.05, low: -1, high: 1 };
    case 'sequence': return { id, kind, steps: [{ duration: 0.5, value: 1 }, { duration: 0.5, value: -1 }], loop: true };
  }
}

export function addController(g: Genome, kind: ControllerKind): { genome: Genome; id: string } {
  const id = freshId(g, 'c');
  return { genome: { ...g, controllers: [...g.controllers, defaultController(kind, id, g.sensors[0]?.id)] }, id };
}

/** Toggle a motor on a revolute/prismatic joint; creates a controller of `kind` when none is given. */
export function setMotor(g: Genome, jointId: string, on: boolean, opts: { controller?: string; kind?: ControllerKind; maxTorque?: number; maxSpeed?: number } = {}): Genome {
  const j = g.joints.find((x) => x.id === jointId);
  if (!j || (j.kind !== 'revolute' && j.kind !== 'prismatic')) return g;
  if (!on) return updateJoint(g, jointId, (x) => ({ ...x, motor: null } as JointGene));
  let genome = g;
  let controller = opts.controller ?? g.controllers[0]?.id;
  if (!controller) { const r = addController(genome, opts.kind ?? 'constant'); genome = r.genome; controller = r.id; }
  return updateJoint(genome, jointId, (x) => ({ ...x, motor: { mode: 'velocity', maxTorque: opts.maxTorque ?? 50, maxSpeed: opts.maxSpeed ?? 5, controller: controller! } } as JointGene));
}

export function defaultSensor(kind: SensorKind, id: string, target: string): SensorGene {
  switch (kind) {
    case 'contact': return { id, kind, part: target };
    case 'distance': return { id, kind, part: target, origin: { x: 0, y: 0 }, direction: 0, range: 2 };
    case 'jointAngle': return { id, kind, joint: target };
    case 'tilt': return { id, kind, part: target };
    case 'speed': return { id, kind, part: target };
  }
}
export function addSensor(g: Genome, kind: SensorKind, target: string): { genome: Genome; id: string } {
  const id = freshId(g, 's');
  return { genome: { ...g, sensors: [...g.sensors, defaultSensor(kind, id, target)] }, id };
}

export function addGear(g: Genome, jointA: string, jointB: string, ratio = -1): { genome: Genome; id: string } | null {
  if (jointA === jointB) return null;
  const ok = (id: string) => g.joints.some((j) => j.id === id && j.kind === 'revolute');
  if (!ok(jointA) || !ok(jointB)) return null;
  const id = freshId(g, 'g');
  return { genome: { ...g, gears: [...g.gears, { id, jointA, jointB, ratio }] }, id };
}

// ───────────────────────────── delete / duplicate / mirror / align ─────────────────────────────

/** Remove items and everything that references them (joints on deleted parts, gears on deleted joints, sensors, controller links). */
export function deleteItems(g: Genome, sels: WsSel[]): Genome {
  const del = (k: WsKind) => new Set(sels.filter((s) => s.kind === k).map((s) => s.id));
  const parts = del('part'), joints = del('joint'), sensors = del('sensor'), controllers = del('controller'), gears = del('gear');
  const keepParts = g.parts.filter((p) => !parts.has(p.id));
  const keepJoints = g.joints.filter((j) => !joints.has(j.id) && !(isPart(j.a) && parts.has(j.a.part)) && !(isPart(j.b) && parts.has(j.b.part)));
  const jointIds = new Set(keepJoints.map((j) => j.id));
  const keepSensors = g.sensors.filter((s) => !sensors.has(s.id) && !('part' in s && parts.has(s.part)) && !('joint' in s && !jointIds.has(s.joint)));
  const sensorIds = new Set(keepSensors.map((s) => s.id));
  const keepControllers = g.controllers.filter((c) => !controllers.has(c.id)).map((c): ControllerGene => {
    if (c.kind === 'neuron') return { ...c, inputs: c.inputs.filter((i) => sensorIds.has(i.sensor)) };
    return c;
  }).filter((c) => !(c.kind === 'threshold' && !sensorIds.has(c.sensor)));
  const ctrlIds = new Set(keepControllers.map((c) => c.id));
  const fixedJoints = keepJoints.map((j) => ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor && !ctrlIds.has(j.motor.controller) ? { ...j, motor: null } : j));
  const keepGears = g.gears.filter((x) => !gears.has(x.id) && jointIds.has(x.jointA) && jointIds.has(x.jointB));
  return { ...g, parts: keepParts, joints: fixedJoints, sensors: keepSensors, controllers: keepControllers, gears: keepGears };
}

/** Duplicate parts with the joints/gears among them (offset in build frame). Returns the new part ids. */
export function duplicateParts(g: Genome, ids: string[], offset: Vec2 = { x: 0.3, y: 0.3 }): { genome: Genome; ids: string[] } {
  const map = new Map<string, string>();
  const extra: string[] = [];
  const newParts: PartGene[] = [];
  for (const id of ids) {
    const p = g.parts.find((x) => x.id === id);
    if (!p) continue;
    const nid = freshId(g, 'p', extra); extra.push(nid); map.set(id, nid);
    newParts.push({ ...structuredClone(p), id: nid, x: rp(p.x + offset.x), y: rp(p.y + offset.y) });
  }
  const jointMap = new Map<string, string>();
  const newJoints: JointGene[] = [];
  for (const j of g.joints) {
    if (!isPart(j.a) || !isPart(j.b) || !map.has(j.a.part) || !map.has(j.b.part)) continue;
    const nid = freshId(g, 'j', extra); extra.push(nid); jointMap.set(j.id, nid);
    newJoints.push({ ...structuredClone(j), id: nid, a: { part: map.get(j.a.part)! }, b: { part: map.get(j.b.part)! } });
  }
  const newGears = g.gears.filter((x) => jointMap.has(x.jointA) && jointMap.has(x.jointB)).map((x) => {
    const nid = freshId(g, 'g', extra); extra.push(nid);
    return { ...x, id: nid, jointA: jointMap.get(x.jointA)!, jointB: jointMap.get(x.jointB)! };
  });
  return { genome: { ...g, parts: [...g.parts, ...newParts], joints: [...g.joints, ...newJoints], gears: [...g.gears, ...newGears] }, ids: newParts.map((p) => p.id) };
}

/** Bounding box (build frame) of parts. */
export function partsBounds(g: Genome, ids: Iterable<string>): { min: Vec2; max: Vec2 } | null {
  const set = new Set(ids);
  let b: { min: Vec2; max: Vec2 } | null = null;
  for (const p of g.parts) {
    if (!set.has(p.id)) continue;
    const bb = partAABB(p);
    b = b ? { min: { x: Math.min(b.min.x, bb.min.x), y: Math.min(b.min.y, bb.min.y) }, max: { x: Math.max(b.max.x, bb.max.x), y: Math.max(b.max.y, bb.max.y) } } : { min: { ...bb.min }, max: { ...bb.max } };
  }
  return b;
}

/**
 * Mirror parts left↔right about the vertical line through their bounding-box
 * centre. Reflection is not a rotation, so local geometry is mirrored too
 * (symmetric parts: angle → −angle; cams: lobe flipped; polygons: vertices
 * mirrored & re-ordered CCW). Anchors of joints on mirrored parts follow.
 */
export function mirrorParts(g: Genome, ids: string[]): Genome {
  const set = new Set(ids);
  const b = partsBounds(g, set);
  if (!b) return g;
  const cx = (b.min.x + b.max.x) / 2;
  const camIds = new Set<string>();
  const parts = g.parts.map((p): PartGene => {
    if (!set.has(p.id)) return p;
    const base = { x: rp(2 * cx - p.x), y: p.y };
    if (p.kind === 'cam') { camIds.add(p.id); return { ...p, ...base, angle: rp(Math.PI - p.angle) }; }
    if (p.kind === 'polygon') return { ...p, ...base, angle: rp(-p.angle), vertices: p.vertices.map((q) => ({ x: rp(-q.x), y: q.y })).reverse() };
    return { ...p, ...base, angle: rp(-p.angle) };
  });
  const mirAnchor = (partId: string, a: Vec2): Vec2 => (camIds.has(partId) ? { x: a.x, y: rp(-a.y) } : { x: rp(-a.x), y: a.y });
  const joints = g.joints.map((j): JointGene => {
    const aIn = isPart(j.a) && set.has(j.a.part), bIn = isPart(j.b) && set.has(j.b.part);
    if (!aIn && !bIn) return j;
    let n: JointGene = { ...j };
    if (aIn) n = { ...n, anchorA: mirAnchor((j.a as { part: string }).part, j.anchorA) };
    if (bIn) n = { ...n, anchorB: mirAnchor((j.b as { part: string }).part, j.anchorB) };
    if (n.kind === 'revolute') {
      if (n.limits) n = { ...n, limits: [rp(-n.limits[1]), rp(-n.limits[0])] };
      if (n.restAngle !== undefined) n = { ...n, restAngle: rp(-n.restAngle) };
    }
    if (n.kind === 'prismatic' && aIn) n = { ...n, axis: mirAnchor((j.a as { part: string }).part, n.axis) };
    return n;
  });
  return { ...g, parts, joints };
}

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

export function alignParts(g: Genome, ids: string[], mode: AlignMode): Genome {
  const b = partsBounds(g, ids);
  if (!b || ids.length < 2) return g;
  const set = new Set(ids);
  return {
    ...g,
    parts: g.parts.map((p) => {
      if (!set.has(p.id)) return p;
      const bb = partAABB(p);
      let dx = 0, dy = 0;
      if (mode === 'left') dx = b.min.x - bb.min.x;
      if (mode === 'right') dx = b.max.x - bb.max.x;
      if (mode === 'center') dx = (b.min.x + b.max.x) / 2 - (bb.min.x + bb.max.x) / 2;
      if (mode === 'bottom') dy = b.min.y - bb.min.y;
      if (mode === 'top') dy = b.max.y - bb.max.y;
      if (mode === 'middle') dy = (b.min.y + b.max.y) / 2 - (bb.min.y + bb.max.y) / 2;
      return { ...p, x: rp(p.x + dx), y: rp(p.y + dy) };
    }),
  };
}

/** Evenly space part centres between the outermost two (by x or y). */
export function distributeParts(g: Genome, ids: string[], axis: 'x' | 'y'): Genome {
  const sel = g.parts.filter((p) => ids.includes(p.id)).sort((a, b) => a[axis] - b[axis]);
  if (sel.length < 3) return g;
  const lo = sel[0][axis], hi = sel[sel.length - 1][axis];
  const pos = new Map(sel.map((p, i) => [p.id, rp(lo + ((hi - lo) * i) / (sel.length - 1))]));
  return { ...g, parts: g.parts.map((p) => (pos.has(p.id) ? { ...p, [axis]: pos.get(p.id)! } : p)) };
}

/** Parse an issue path like "parts[3].length" / "joints[1]" into a selection. */
export function selFromIssuePath(g: Genome, path: string | undefined): WsSel | null {
  if (!path) return null;
  const m = /^(parts|joints|sensors|controllers|gears)\[(\d+)\]/.exec(path);
  if (!m) return null;
  const i = Number(m[2]);
  const kind = ({ parts: 'part', joints: 'joint', sensors: 'sensor', controllers: 'controller', gears: 'gear' } as const)[m[1] as 'parts'];
  const list = (g as unknown as Record<string, { id: string }[]>)[m[1]];
  return list?.[i] ? { kind, id: list[i].id } : null;
}

/** World ↔ build frame. */
export const buildToWorld = (spawn: Pose, p: Vec2) => toWorld(spawn, p);
export const worldToBuild = (spawn: Pose, p: Vec2) => toLocal(spawn, p);
