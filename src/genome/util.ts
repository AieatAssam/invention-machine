/** Shared helpers: cloning, ids, lineage, context lookups, joint-graph utilities. */
import { GENOME_FORMAT_VERSION, GENOME_LIMITS } from '../core';
import type {
  BodyRef, Genome, GenomeContext, JointGene, JointKind, MountSpec, PartGene, Pose, Rng, Vec2,
} from '../core';
import { partArea, partBoundingRadius } from './geometry';
import { rot, toLocal, toWorld } from './math';

/**
 * Optional extension of GenomeContext understood by src/genome. When the
 * challenge's object poses are supplied, joints onto object mounts are
 * geometrically checked like ground mounts; otherwise they are only
 * reference-checked (warning `mount-unverified`) and never generated.
 */
export interface GenomeContextExt extends GenomeContext {
  objectPoses?: Record<string, Pose>;
}

export const ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;

export function createEmptyGenome(id = 'genome'): Genome {
  return {
    formatVersion: GENOME_FORMAT_VERSION,
    id,
    parts: [], joints: [], gears: [], sensors: [], controllers: [],
    lineage: { parents: [], generation: 0, operator: 'manual' },
  };
}

export function cloneGenome(g: Genome): Genome {
  if (typeof structuredClone === 'function') return structuredClone(g);
  return JSON.parse(JSON.stringify(g)) as Genome;
}

/** Every id used anywhere in the genome. */
export function allIds(g: Genome): Set<string> {
  const s = new Set<string>();
  for (const arr of [g.parts, g.joints, g.gears, g.sensors, g.controllers] as { id: string }[][]) for (const x of arr) s.add(x.id);
  return s;
}

/** Fresh id not used in `used` (which is updated). */
export function freshId(rng: Rng, prefix: string, used: Set<string>): string {
  for (let i = 0; i < 64; i++) {
    const id = rng.id(prefix);
    if (!used.has(id)) { used.add(id); return id; }
  }
  let k = used.size;
  while (used.has(`${prefix}-z${k}`)) k++;
  const id = `${prefix}-z${k}`;
  used.add(id);
  return id;
}

/** Stamp a new identity + lineage onto a genome (mutates g). */
export function stampLineage(g: Genome, rng: Rng, parents: Genome[], operator: string): Genome {
  g.id = rng.id('g');
  const gen = parents.length ? Math.max(...parents.map((p) => (Number.isFinite(p.lineage?.generation) ? p.lineage.generation : 0))) + 1 : 0;
  const experiment = parents.find((p) => typeof p.lineage?.experiment === 'string')?.lineage.experiment;
  g.lineage = { parents: parents.map((p) => p.id), generation: gen, operator };
  if (experiment !== undefined) g.lineage.experiment = experiment;
  return g;
}

// ───────────────────────── context ─────────────────────────

export interface EffectiveLimits {
  maxParts: number; maxJoints: number; maxMotors: number;
  maxTorque: number; maxSpeed: number;
  maxSprings: number; maxSpringStiffness: number;
  maxMass: number; minMass: number; maxArea: number;
  allowPreload: boolean;
}

const finiteOr = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);

export function effectiveLimits(ctx: GenomeContext): EffectiveLimits {
  const l = ctx.build.limits;
  return {
    maxParts: Math.max(0, Math.floor(Math.min(GENOME_LIMITS.maxParts, finiteOr(l.maxParts, GENOME_LIMITS.maxParts)))),
    maxJoints: Math.max(0, Math.floor(Math.min(GENOME_LIMITS.maxJoints, finiteOr(l.maxJoints, GENOME_LIMITS.maxJoints)))),
    maxMotors: ctx.build.allowMotors ? Math.max(0, Math.floor(finiteOr(l.maxMotors, 0))) : 0,
    maxTorque: Math.max(0, Math.min(GENOME_LIMITS.maxMotorTorque, finiteOr(l.maxMotorTorque, 0))),
    maxSpeed: Math.max(0, Math.min(GENOME_LIMITS.maxMotorSpeed, finiteOr(l.maxMotorSpeed, 0))),
    maxSprings: Math.max(0, Math.floor(finiteOr(l.maxSprings, GENOME_LIMITS.maxJoints))),
    maxSpringStiffness: Math.max(0, Math.min(GENOME_LIMITS.maxSpringStiffness, finiteOr(l.maxSpringStiffness, GENOME_LIMITS.maxSpringStiffness))),
    maxMass: Math.max(0, finiteOr(l.maxMass, Infinity)),
    minMass: Math.max(0, finiteOr(l.minMass, 0)),
    maxArea: Math.max(0, finiteOr(l.maxMaterialArea, Infinity)),
    allowPreload: l.allowPreload === true,
  };
}

export function mountMap(ctx: GenomeContext): Map<string, MountSpec> {
  const m = new Map<string, MountSpec>();
  for (const mt of ctx.mounts ?? []) if (!m.has(mt.id)) m.set(mt.id, mt);
  return m;
}

/** World pose of the body carrying a mount, or null if unknown. */
function mountBodyPose(ctx: GenomeContextExt, m: MountSpec): Pose | null {
  if (m.on === 'ground') return { x: 0, y: 0, angle: 0 };
  const p = ctx.objectPoses?.[m.on];
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.angle) ? p : null;
}

/** Mount point in the machine BUILD frame (null when the carrying object's pose is unknown). */
export function mountBuildPos(ctx: GenomeContextExt, m: MountSpec, anchor: Vec2 = { x: 0, y: 0 }): Vec2 | null {
  const bp = mountBodyPose(ctx, m);
  if (!bp) return null;
  const world = toWorld(bp, { x: m.position.x + anchor.x, y: m.position.y + anchor.y });
  return toLocal(ctx.build.spawn, world);
}

/** Graph node of the body a mount sits on: all ground mounts share one node. */
export function mountBodyKey(m: MountSpec): string {
  return m.on === 'ground' ? 'body:ground' : `body:object:${m.on}`;
}

export function mountCapacity(m: MountSpec): number {
  return typeof m.capacity === 'number' && Number.isFinite(m.capacity) ? Math.max(0, Math.floor(m.capacity)) : 2;
}

export function mountAllows(m: MountSpec, kind: JointKind): boolean {
  return !Array.isArray(m.allowedJoints) || m.allowedJoints.includes(kind);
}

/** Envelope centre expressed in the build frame. */
export function envelopeCentreBuild(ctx: GenomeContext): Vec2 {
  const e = ctx.build.envelope;
  return toLocal(ctx.build.spawn, { x: (e.min.x + e.max.x) / 2, y: (e.min.y + e.max.y) / 2 });
}

/** Characteristic module length scale for a context (m). */
export function contextScale(ctx: GenomeContext): number {
  const e = ctx.build.envelope;
  const s = Math.min(e.max.x - e.min.x, e.max.y - e.min.y);
  return Number.isFinite(s) && s > 0 ? Math.min(2, Math.max(0.12, s * 0.3)) : 0.5;
}

// ───────────────────────── genome lookups ─────────────────────────

export const isPartRef = (r: BodyRef): r is { part: string } => typeof (r as { part?: unknown }).part === 'string';
export const isMountRef = (r: BodyRef): r is { mount: string } => typeof (r as { mount?: unknown }).mount === 'string' && !isPartRef(r);

export function partMap(g: Genome): Map<string, PartGene> {
  const m = new Map<string, PartGene>();
  for (const p of g.parts) if (!m.has(p.id)) m.set(p.id, p);
  return m;
}

export const COINCIDENT_KINDS: readonly JointKind[] = ['revolute', 'prismatic', 'weld'];
export const isCoincident = (k: JointKind) => k === 'revolute' || k === 'prismatic' || k === 'weld';

/** Anchor of one joint side in the BUILD frame, or null if unknown. */
export function anchorBuild(ctx: GenomeContextExt, parts: Map<string, PartGene>, mounts: Map<string, MountSpec>, ref: BodyRef, anchor: Vec2): Vec2 | null {
  if (isPartRef(ref)) {
    const p = parts.get(ref.part);
    return p ? toWorld(p, anchor) : null;
  }
  if (isMountRef(ref)) {
    const m = mounts.get(ref.mount);
    return m ? mountBuildPos(ctx, m, anchor) : null;
  }
  return null;
}

export function motorCount(g: Genome): number {
  let n = 0;
  for (const j of g.joints) if ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor) n++;
  return n;
}

export function springCount(g: Genome): number {
  let n = 0;
  for (const j of g.joints) if (j.kind === 'spring') n++;
  return n;
}

/** Union–find. */
export class DSU {
  private p = new Map<string, string>();
  find(x: string): string {
    let r = this.p.get(x);
    if (r === undefined) { this.p.set(x, x); return x; }
    if (r === x) return x;
    r = this.find(r);
    this.p.set(x, r);
    return r;
  }
  union(a: string, b: string): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.p.set(ra, rb);
  }
}

/** Graph node key for a joint endpoint (mounts collapse to the body they sit on). */
export function refNode(ref: BodyRef, mounts: Map<string, MountSpec>): string | null {
  if (isPartRef(ref)) return `part:${ref.part}`;
  if (isMountRef(ref)) { const m = mounts.get(ref.mount); return m ? mountBodyKey(m) : `body:mount:${ref.mount}`; }
  return null;
}

/** The single graph node all known mount bodies collapse to in {@link partComponents}. */
export const FRAME_NODE = 'body:frame';

/**
 * Connected components of parts (each an array of part ids, in genome order).
 *
 * Every part anchored, directly or transitively, to ANY known mount — a ground
 * mount or a mount on a challenge object — belongs to one "framed" component:
 * the challenge's mounts (ground, and objects jointed to the world, such as
 * shafts and hubs) are the frame the machine is built on. So two sub-assemblies
 * mounted separately (e.g. a friction wheel welded to each of two shaft hubs)
 * are NOT disconnected, and repair does not force-join them (which would weld
 * the wheels together, disable their contact and lock the shafts). Joints onto
 * unknown mounts connect nothing.
 */
export function partComponents(g: Genome, mounts: Map<string, MountSpec>, joints: JointGene[] = g.joints): string[][] {
  const dsu = new DSU();
  for (const p of g.parts) dsu.find(`part:${p.id}`);
  const node = (r: BodyRef): string | null => {
    if (isPartRef(r)) return `part:${r.part}`;
    if (isMountRef(r)) return mounts.has(r.mount) ? FRAME_NODE : null;
    return null;
  };
  for (const j of joints) {
    const a = node(j.a), b = node(j.b);
    if (a && b) dsu.union(a, b);
  }
  const comps = new Map<string, string[]>();
  for (const p of g.parts) {
    const r = dsu.find(`part:${p.id}`);
    let c = comps.get(r);
    if (!c) { c = []; comps.set(r, c); }
    c.push(p.id);
  }
  return [...comps.values()];
}

/** Part-only adjacency (joint indices) for subgraph traversal. */
export function partAdjacency(g: Genome): Map<string, { joint: JointGene; other: string }[]> {
  const adj = new Map<string, { joint: JointGene; other: string }[]>();
  for (const p of g.parts) adj.set(p.id, []);
  for (const j of g.joints) {
    if (isPartRef(j.a) && isPartRef(j.b)) {
      adj.get(j.a.part)?.push({ joint: j, other: j.b.part });
      adj.get(j.b.part)?.push({ joint: j, other: j.a.part });
    }
  }
  return adj;
}

/**
 * Number of independent closed kinematic loops among parts (+ mount bodies):
 * the cycle rank E − V + C of the SIMPLE body graph. Several joints between
 * the same two bodies (e.g. a revolute plus a weld) are one redundant
 * connection, not a loop, and a joint whose ends sit on the same body is
 * ignored.
 */
export function loopCount(g: Genome, mounts: Map<string, MountSpec>): number {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  const dsu = new DSU();
  for (const p of g.parts) { nodes.add(`part:${p.id}`); dsu.find(`part:${p.id}`); }
  for (const j of g.joints) {
    const a = refNode(j.a, mounts), b = refNode(j.b, mounts);
    if (!a || !b || a === b) continue;
    nodes.add(a); nodes.add(b); dsu.union(a, b);
    edges.add(a < b ? `${a}|${b}` : `${b}|${a}`);
  }
  const roots = new Set<string>();
  for (const n of nodes) roots.add(dsu.find(n));
  return Math.max(0, edges.size - nodes.size + roots.size);
}

/**
 * Structural complexity: parts + joints + 2·motors + gears + sensors +
 * controllers + 2·(closed kinematic loops). Exposed for the 'complexity' measure.
 */
export function genomeComplexity(g: Genome): number {
  const mounts = new Map<string, MountSpec>();
  return g.parts.length + g.joints.length + 2 * motorCount(g) + g.gears.length + g.sensors.length + g.controllers.length
    + 2 * loopCount(g, mounts);
}

/** Largest part by area (ties → earliest). */
export function largestPart(g: Genome, ids?: string[]): PartGene | undefined {
  const pm = partMap(g);
  let best: PartGene | undefined, ba = -1;
  for (const id of ids ?? g.parts.map((p) => p.id)) {
    const p = pm.get(id);
    if (!p) continue;
    const a = partArea(p);
    if (a > ba) { ba = a; best = p; }
  }
  return best;
}

export function canonicalKeyOrder(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonicalKeyOrder);
  if (x && typeof x === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(x as object).sort()) {
      const v = (x as Record<string, unknown>)[k];
      if (v === undefined) continue;
      out[k] = canonicalKeyOrder(v);
    }
    return out;
  }
  if (typeof x === 'number' && Object.is(x, -0)) return 0;
  return x;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Canonical form: arrays sorted by id, object keys sorted, -0 → 0, undefined
 * fields dropped. JSON.stringify(canonicalize(g)) is a stable content key.
 */
export function canonicalize(g: Genome): Genome {
  const c = cloneGenome(g);
  c.parts.sort(byId); c.joints.sort(byId); c.gears.sort(byId); c.sensors.sort(byId); c.controllers.sort(byId);
  return canonicalKeyOrder(c) as Genome;
}

/** Content signature ignoring identity and lineage (used to detect no-op operators). */
export function contentKey(g: Genome): string {
  return JSON.stringify(canonicalKeyOrder([g.parts, g.joints, g.gears, g.sensors, g.controllers]));
}

