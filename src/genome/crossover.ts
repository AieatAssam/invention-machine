/** Crossover: parameter blend (shared ancestry) and subgraph graft (differing topology). */
import { GENOME_LIMITS } from '../core';
import type { ControllerGene, Genome, GenomeContext, JointGene, MotorGene, PartGene, Rng, SensorGene, Vec2 } from '../core';
import { attachmentPoints } from './geometry';
import { add, rot, sub, toWorld, wrapAngle } from './math';
import { convertJoint, fixPolygon, repair } from './repair';
import {
  type GenomeContextExt, allIds, cloneGenome, effectiveLimits, freshId, isPartRef, partAdjacency, partMap, stampLineage,
} from './util';

const L = GENOME_LIMITS;

/** Fraction of part ids shared (same id & kind) relative to the union. */
export function sharedFraction(a: Genome, b: Genome): number {
  const bm = partMap(b);
  let shared = 0;
  for (const p of a.parts) { const q = bm.get(p.id); if (q && q.kind === p.kind) shared++; }
  const union = a.parts.length + b.parts.length - shared;
  return union ? shared / union : 1;
}

export function sameTopology(a: Genome, b: Genome): boolean {
  if (a.parts.length !== b.parts.length || a.joints.length !== b.joints.length) return false;
  const bp = partMap(b);
  for (const p of a.parts) { const q = bp.get(p.id); if (!q || q.kind !== p.kind) return false; }
  const bj = new Map(b.joints.map((j) => [j.id, j]));
  for (const j of a.joints) {
    const k = bj.get(j.id);
    if (!k || k.kind !== j.kind || JSON.stringify([j.a, j.b]) !== JSON.stringify([k.a, k.b])) return false;
  }
  return true;
}

/** Blend two numbers: uniform pick or BLX-0.25. */
function mix(rng: Rng, x: number, y: number, mode: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.isFinite(x) ? x : y;
  if (mode < 0.5) return rng.bool() ? x : y;
  const lo = Math.min(x, y), hi = Math.max(x, y), d = hi - lo;
  return rng.range(lo - 0.25 * d, hi + 0.25 * d);
}

/** Blend numeric fields of two structurally similar plain objects (same keys); non-numbers come from either parent. */
function blendObj<T>(rng: Rng, a: T, b: T, skip: Set<string>): T {
  const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
  const mode = rng.next();
  for (const k of Object.keys(out)) {
    if (skip.has(k)) continue;
    const x = (a as Record<string, unknown>)[k], y = (b as Record<string, unknown>)[k];
    if (typeof x === 'number' && typeof y === 'number') out[k] = k === 'angle' || k === 'phase' ? wrapAngle(x + (mix(rng, 0, wrapAngle(y - x), mode))) : mix(rng, x, y, mode);
    else if (y !== undefined && rng.bool(0.5) && typeof x !== 'object') out[k] = y;
  }
  return out as T;
}

const vmix = (rng: Rng, p: Vec2, q: Vec2) => { const t = rng.next(); return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }; };

function blend(a: Genome, b: Genome, rng: Rng): Genome {
  const child = cloneGenome(a);
  const bp = partMap(b);
  child.parts = child.parts.map((p): PartGene => {
    const q = bp.get(p.id);
    if (!q || q.kind !== p.kind || rng.bool(0.15)) return p;
    const n = blendObj(rng, p, q, new Set(['id', 'kind', 'vertices', 'layer']));
    if (n.kind === 'gear') n.teeth = Math.round(n.teeth);
    n.layer = rng.bool() ? p.layer : q.layer;
    if (n.kind === 'polygon' && q.kind === 'polygon' && p.kind === 'polygon' && p.vertices.length === q.vertices.length) {
      const t = rng.next();
      n.vertices = fixPolygon(p.vertices.map((v, i) => ({ x: v.x + (q.vertices[i].x - v.x) * t, y: v.y + (q.vertices[i].y - v.y) * t }))).vertices;
    }
    return n;
  });
  const bj = new Map(b.joints.map((j) => [j.id, j]));
  const bc = new Map(b.controllers.map((c) => [c.id, c]));
  const usedIds = allIds(child);
  child.joints = child.joints.map((j): JointGene => {
    const k = bj.get(j.id);
    if (!k || k.kind !== j.kind || JSON.stringify([j.a, j.b]) !== JSON.stringify([k.a, k.b])) return j;
    const n = blendObj(rng, j, k, new Set(['id', 'kind', 'a', 'b', 'anchorA', 'anchorB', 'motor', 'limits', 'axis']));
    n.anchorA = vmix(rng, j.anchorA, k.anchorA);
    n.anchorB = vmix(rng, j.anchorB, k.anchorB);
    if ((n.kind === 'revolute' && k.kind === 'revolute' && j.kind === 'revolute')) {
      n.limits = rng.bool() ? j.limits : k.limits;
      n.motor = pickMotor(rng, j.motor, k.motor, child, bc, usedIds);
    }
    if (n.kind === 'prismatic' && k.kind === 'prismatic' && j.kind === 'prismatic') {
      n.limits = [mix(rng, j.limits[0], k.limits[0], 1), mix(rng, j.limits[1], k.limits[1], 1)];
      n.axis = vmix(rng, j.axis, k.axis);
      n.motor = pickMotor(rng, j.motor, k.motor, child, bc, usedIds);
    }
    return n;
  });
  child.controllers = child.controllers.map((c): ControllerGene => {
    const k = bc.get(c.id);
    if (!k || k.kind !== c.kind) return c;
    if (c.kind === 'neuron' || c.kind === 'sequence') return rng.bool() ? c : (cloneGenome({ ...child, controllers: [k] }).controllers[0]);
    return blendObj(rng, c, k, new Set(['id', 'kind']));
  });
  const bg = new Map(b.gears.map((x) => [x.id, x]));
  child.gears = child.gears.map((x) => { const y = bg.get(x.id); return y && y.jointA === x.jointA && y.jointB === x.jointB ? { ...x, ratio: mix(rng, x.ratio, y.ratio, 1) } : x; });
  return child;
}

function pickMotor(rng: Rng, ma: MotorGene | null | undefined, mb: MotorGene | null | undefined,
  child: Genome, bc: Map<string, ControllerGene>, used: Set<string>): MotorGene | null {
  if (ma && mb) {
    const m = { ...(rng.bool() ? ma : mb) };
    m.maxTorque = mix(rng, ma.maxTorque, mb.maxTorque, 1);
    m.maxSpeed = mix(rng, ma.maxSpeed, mb.maxSpeed, 1);
    ensureController(child, m.controller, bc, used);
    return m;
  }
  const m = rng.bool() ? ma : mb;
  if (!m) return null;
  ensureController(child, m.controller, bc, used);
  return { ...m };
}

function ensureController(child: Genome, id: string, bc: Map<string, ControllerGene>, used: Set<string>): void {
  if (child.controllers.some((c) => c.id === id)) return;
  const c = bc.get(id);
  if (!c || used.has(id) || child.controllers.length >= L.maxControllers) return;
  // sensors referenced by the copied controller are not copied; repair turns orphaned inputs into constants / drops them
  child.controllers.push(JSON.parse(JSON.stringify(c)) as ControllerGene);
  used.add(id);
}

/** Take a connected sub-assembly from b and attach it to a at matching attachment points. */
function graft(a: Genome, b: Genome, ctx: GenomeContextExt, rng: Rng): Genome {
  const child = cloneGenome(a);
  const lim = effectiveLimits(ctx);
  const room = Math.min(lim.maxParts - child.parts.length, 6);
  if (room < 1 || !b.parts.length) return child;
  const adj = partAdjacency(b);
  const start = rng.pick(b.parts).id;
  const k = rng.int(1, Math.min(room, b.parts.length));
  const sel: string[] = [start];
  const seen = new Set(sel);
  for (let i = 0; i < sel.length && sel.length < k; i++) {
    for (const e of rng.shuffle([...(adj.get(sel[i]) ?? [])])) {
      if (sel.length >= k) break;
      if (!seen.has(e.other)) { seen.add(e.other); sel.push(e.other); }
    }
  }
  const used = allIds(child);
  const pidMap = new Map<string, string>();
  for (const id of sel) pidMap.set(id, freshId(rng, 'p', used));
  const bpm = partMap(b);
  const root = bpm.get(start)!;
  const q = rng.pick(attachmentPoints(root));
  const qW = toWorld(root, q);
  // host point on a
  let W: Vec2, hostId: string | null = null, hostAnchor: Vec2 = { x: 0, y: 0 };
  if (child.parts.length) {
    const h = rng.pick(child.parts);
    const ap = rng.pick(attachmentPoints(h));
    hostId = h.id; hostAnchor = { x: ap.x, y: ap.y }; W = toWorld(h, ap);
  } else W = qW;
  const da = rng.bool(0.5) ? 0 : rng.range(-Math.PI, Math.PI);
  const xf = (p: Vec2) => add(W, rot(sub(p, qW), da));
  for (const id of sel) {
    const p = bpm.get(id)!;
    const c = xf(p);
    child.parts.push({ ...JSON.parse(JSON.stringify(p)), id: pidMap.get(id)!, x: c.x, y: c.y, angle: wrapAngle(p.angle + da) });
  }
  const jidMap = new Map<string, string>();
  const ctrlMap = new Map<string, string>();
  for (const j of b.joints) {
    if (!isPartRef(j.a) || !isPartRef(j.b) || !pidMap.has(j.a.part) || !pidMap.has(j.b.part)) continue;
    if (child.joints.length >= lim.maxJoints - 1) break;
    const n = JSON.parse(JSON.stringify(j)) as JointGene;
    n.id = freshId(rng, 'j', used);
    jidMap.set(j.id, n.id);
    n.a = { part: pidMap.get(j.a.part)! }; n.b = { part: pidMap.get(j.b.part)! };
    if ((n.kind === 'revolute' || n.kind === 'prismatic') && n.motor) {
      const c = b.controllers.find((x) => x.id === n.motor!.controller);
      if (c && child.controllers.length < L.maxControllers) {
        let nid = ctrlMap.get(c.id);
        if (!nid) {
          nid = freshId(rng, 'c', used);
          ctrlMap.set(c.id, nid);
          child.controllers.push({ ...JSON.parse(JSON.stringify(c)), id: nid });
        }
        n.motor = { ...n.motor, controller: nid };
      } else n.motor = null;
    }
    child.joints.push(n);
  }
  // sensors on grafted parts / joints feeding copied controllers
  const sidMap = new Map<string, string>();
  for (const s of b.sensors) {
    const ok = s.kind === 'jointAngle' ? jidMap.has(s.joint) : pidMap.has(s.part);
    if (!ok || child.sensors.length >= L.maxSensors) continue;
    const nid = freshId(rng, 's', used);
    sidMap.set(s.id, nid);
    const n = JSON.parse(JSON.stringify(s)) as SensorGene;
    n.id = nid;
    if (n.kind === 'jointAngle') n.joint = jidMap.get((s as { joint: string }).joint)!;
    else n.part = pidMap.get((s as { part: string }).part)!;
    child.sensors.push(n);
  }
  for (const c of child.controllers) {
    if (![...ctrlMap.values()].includes(c.id)) continue;
    if (c.kind === 'neuron') c.inputs = c.inputs.filter((i) => sidMap.has(i.sensor)).map((i) => ({ ...i, sensor: sidMap.get(i.sensor)! }));
    if (c.kind === 'threshold') c.sensor = sidMap.get(c.sensor) ?? c.sensor;
  }
  for (const gc of b.gears) {
    const ja = jidMap.get(gc.jointA), jb = jidMap.get(gc.jointB);
    if (ja && jb && child.gears.length < L.maxGears) child.gears.push({ ...gc, id: freshId(rng, 'gc', used), jointA: ja, jointB: jb });
  }
  if (hostId) {
    const kinds = (['weld', 'revolute', 'prismatic', 'spring', 'distance'] as const).filter((x) => ctx.build.allowedJoints.includes(x));
    const pref = kinds.filter((x) => x === 'weld' || x === 'revolute');
    const kind = pref.length ? rng.pick(pref) : kinds.length ? kinds[0] : null;
    if (kind) {
      child.joints.push(convertJoint({ id: freshId(rng, 'j', used), kind: 'weld', a: { part: hostId }, b: { part: pidMap.get(start)! }, anchorA: hostAnchor, anchorB: { x: q.x, y: q.y } }, kind, ctx));
    }
  }
  return child;
}

/**
 * Crossover of two genomes: parameter blend when topologies match (shared
 * ancestry), otherwise subgraph graft. Always returns a repaired valid genome.
 */
export function crossover(a: Genome, b: Genome, ctxIn: GenomeContext, rng: Rng): Genome {
  const ctx = ctxIn as GenomeContextExt;
  const same = sameTopology(a, b);
  const useBlend = same ? rng.bool(0.85) : sharedFraction(a, b) >= 0.5 && rng.bool(0.5);
  let child: Genome;
  let op: string;
  try {
    child = useBlend ? blend(a, b, rng) : graft(a, b, ctx, rng);
    op = useBlend ? 'crossover:blend' : 'crossover:graft';
  } catch {
    child = cloneGenome(a); op = 'crossover:clone';
  }
  const r = repair(child, ctx, rng) ?? repair(a, ctx, rng) ?? repair(b, ctx, rng);
  const out = r ?? cloneGenome(a);
  return stampLineage(out, rng, [a, b], op);
}
