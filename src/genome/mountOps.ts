/**
 * Mount-aware constructions and mutation operators.
 *
 * Challenges offer `mounts` (attachment points on the ground or on challenge
 * objects such as input/output shafts, pistons, abutments). Random machines
 * rarely connect two of them by chance, so this module provides PARAMETRIC
 * constructions sized from the actual mount positions — a single link, a
 * two-bar dyad (also a crank + connecting rod), a four-bar using both mounts as
 * ground pivots, a gear / friction-wheel pair, and an arch or truss span of
 * several members when one part cannot span the gap — plus the mutation
 * operators attachToMount, bridgeMounts, detachMount and swapMount.
 * Geometry, topology and joint kinds are randomised; nothing here is a
 * catalogue of finished designs.
 */
import { GENOME_LIMITS } from '../core';
import type { BodyRef, Genome, GenomeContext, JointKind, MountSpec, PartGene, PartKind, Rng, Vec2 } from '../core';
import { ANCHOR_TOLERANCE, MAX_DIM, MAX_RADIUS, MIN_DIM, MIN_TEETH, MAX_TEETH, attachmentPoints, projectOntoPart } from './geometry';
import { add, clamp, dist, mul, rot, sub, toLocal, toWorld } from './math';
import { Draft } from './modules';
import { type UsableMount, buildScale, mountAnchor, mountUse, usableMountsFor } from './mountGeom';
import { ensureConnected, repair } from './repair';
import {
  type GenomeContextExt, cloneGenome, contentKey, effectiveLimits, freshId, isMountRef, isPartRef, mountAllows, mountCapacity,
  mountMap, springCount, stampLineage,
} from './util';

const L = GENOME_LIMITS;
type Coincident = 'revolute' | 'weld' | 'prismatic';
type Pref = 'pin' | 'rigid';
export type MountRawOp = (g: Genome, ctx: GenomeContextExt, rng: Rng, strength: number) => boolean;

// ───────────────────────── sites & reach ─────────────────────────

/** Site of a mount: the object it rides on, or the individual ground mount. */
export const mountSiteKey = (m: MountSpec): string => (m.on === 'ground' ? `ground:${m.id}` : `object:${m.on}`);
/** Body of a mount: ground (shared by all ground mounts) or the object. */
export const mountBodyKeyOf = (m: MountSpec): string => (m.on === 'ground' ? 'ground' : `object:${m.on}`);

/** Rims of same-layer round parts closer than this (m) count as rolling contact. */
export const ROLLING_CONTACT_GAP = 0.005;

/** Part connected components through joints, gear couplings and rolling contact (mount bodies NOT merged), each with the mount sites / bodies it is jointed to. */
export function mountComponents(g: Genome, ctx: GenomeContext): { parts: string[]; sites: Set<string>; bodies: Set<string> }[] {
  const mounts = mountMap(ctx);
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== undefined && parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (c !== r) { const n = parent.get(c)!; parent.set(c, r); c = n; }
    return r;
  };
  for (const p of g.parts) parent.set(p.id, p.id);
  for (const j of g.joints) {
    if (isPartRef(j.a) && isPartRef(j.b) && parent.has(j.a.part) && parent.has(j.b.part)) {
      const a = find(j.a.part), b = find(j.b.part);
      if (a !== b) parent.set(a, b);
    }
  }
  const join = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  // gear couplings and rolling contact (friction wheels) also transmit motion between assemblies
  const jointParts = new Map(g.joints.map((j) => [j.id, [j.a, j.b].filter(isPartRef).map((r) => r.part)]));
  for (const c of g.gears) {
    const pa = jointParts.get(c.jointA) ?? [], pb = jointParts.get(c.jointB) ?? [];
    for (const x of pa) for (const y of pb) if (parent.has(x) && parent.has(y)) join(x, y);
  }
  const rad = (p: PartGene) => (p.kind === 'wheel' || p.kind === 'gear' || p.kind === 'weight' ? p.radius : p.kind === 'cam' ? p.baseRadius : 0);
  const round = g.parts.filter((p) => rad(p) > 0);
  for (let i = 0; i < round.length; i++) for (let k = i + 1; k < round.length; k++) {
    const p = round[i], q = round[k];
    if (p.layer === q.layer && Math.hypot(p.x - q.x, p.y - q.y) <= rad(p) + rad(q) + ROLLING_CONTACT_GAP) join(p.id, q.id);
  }
  const comps = new Map<string, { parts: string[]; sites: Set<string>; bodies: Set<string> }>();
  for (const p of g.parts) {
    const r = find(p.id);
    let c = comps.get(r);
    if (!c) { c = { parts: [], sites: new Set(), bodies: new Set() }; comps.set(r, c); }
    c.parts.push(p.id);
  }
  for (const j of g.joints) {
    const pr = isPartRef(j.a) ? j.a : isPartRef(j.b) ? j.b : null;
    const mr = isMountRef(j.a) ? j.a : isMountRef(j.b) ? j.b : null;
    const m = mr ? mounts.get(mr.mount) : undefined;
    if (!pr || !m || !parent.has(pr.part)) continue;
    const c = comps.get(find(pr.part))!;
    c.sites.add(mountSiteKey(m));
    c.bodies.add(mountBodyKeyOf(m));
  }
  return [...comps.values()];
}

/** Largest number of distinct mount sites / bodies reached by one assembly. */
export function mountReach(g: Genome, ctx: GenomeContext): { mounted: boolean; sites: number; bodies: number } {
  let sites = 0, bodies = 0;
  for (const c of mountComponents(g, ctx)) { sites = Math.max(sites, c.sites.size); bodies = Math.max(bodies, c.bodies.size); }
  return { mounted: g.joints.some((j) => isMountRef(j.a) || isMountRef(j.b)), sites, bodies };
}

// ───────────────────────── helpers ─────────────────────────

function coincidentKind(ctx: GenomeContext, rng: Rng, pref: Pref, m?: MountSpec): Coincident | null {
  const ok = (k: JointKind) => ctx.build.allowedJoints.includes(k) && (!m || mountAllows(m, k));
  const order: Coincident[] = pref === 'pin' ? ['revolute', 'weld', 'prismatic'] : ['weld', 'revolute', 'prismatic'];
  if (rng.bool(0.2)) [order[0], order[1]] = [order[1], order[0]];
  return order.find(ok) ?? null;
}

function linkKind(ctx: GenomeContext, g: Genome, m?: MountSpec): 'distance' | 'spring' | null {
  const ok = (k: JointKind) => ctx.build.allowedJoints.includes(k) && (!m || mountAllows(m, k));
  if (ok('distance')) return 'distance';
  if (ok('spring') && springCount(g) < effectiveLimits(ctx).maxSprings) return 'spring';
  return null;
}

function jointExtra(kind: JointKind, rng: Rng, s: number, ctx: GenomeContext): Record<string, unknown> {
  if (kind === 'prismatic') { const a = rng.range(-Math.PI, Math.PI); return { axis: { x: Math.cos(a), y: Math.sin(a) }, limits: [-s * rng.range(0.05, 0.3), s * rng.range(0.05, 0.3)] }; }
  if (kind === 'spring') return { stiffness: Math.min(effectiveLimits(ctx).maxSpringStiffness, Math.exp(rng.range(Math.log(300), Math.log(30000)))), damping: rng.range(1, 200) };
  if (kind === 'revolute' && rng.bool(0.15)) return { limits: [-rng.range(0.3, Math.PI), rng.range(0.3, Math.PI)] };
  return {};
}

/** Clamp a build-frame point into the envelope (with a margin). */
function clampInside(ctx: GenomeContext, p: Vec2, margin: number): Vec2 {
  const e = ctx.build.envelope, w = toWorld(ctx.build.spawn, p);
  const mx = Math.min(margin, (e.max.x - e.min.x) / 3), my = Math.min(margin, (e.max.y - e.min.y) / 3);
  return toLocal(ctx.build.spawn, { x: clamp(w.x, e.min.x + mx, e.max.x - mx), y: clamp(w.y, e.min.y + my, e.max.y - my) });
}

const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const perp = (a: Vec2, b: Vec2): Vec2 => { const d = sub(b, a), l = Math.hypot(d.x, d.y) || 1; return { x: -d.y / l, y: d.x / l }; };

const SPAN_KINDS: PartKind[] = ['beam', 'plate', 'polygon'];

/** A slender member spanning p1 → p2 (beam, else thin plate / polygon). Null if impossible. */
function member(d: Draft, p1: Vec2, p2: Vec2, layer: number): PartGene | null {
  const l = dist(p1, p2);
  if (l < 2 * MIN_DIM || l > MAX_DIM) return null;
  const kinds = SPAN_KINDS.filter((k) => d.canPart(k));
  if (!kinds.length) return null;
  const k = kinds[0] === 'beam' || d.rng.bool(0.7) ? kinds[0] : d.rng.pick(kinds);
  const th = clamp(d.s * d.rng.range(0.04, 0.1), MIN_DIM, Math.max(MIN_DIM, l * 0.4));
  const c = lerp(p1, p2, 0.5), ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
  if (k === 'beam') return d.addPart('beam', c, ang, { length: l, thickness: th }, layer);
  if (k === 'plate') return d.addPart('plate', c, ang, { width: l, height: th }, layer);
  const hl = l / 2, ht = th / 2;
  return d.addPart('polygon', c, ang, { vertices: [{ x: -hl, y: -ht }, { x: hl, y: -ht }, { x: hl, y: ht }, { x: -hl, y: ht }] }, layer);
}

interface Node { pt: Vec2; owner: BodyRef | null; um?: UsableMount; mk?: Coincident | null; lk?: 'distance' | 'spring' | null }

/** Node at a mount: members meet at the mount's effective anchor, or (link-only mounts) at a point pulled toward `toward`. */
function mountNode(ctx: GenomeContext, g: Genome, rng: Rng, um: UsableMount, toward: Vec2, pref: Pref, s: number): Node | null {
  const mk = coincidentKind(ctx, rng, pref, um.m);
  if (mk) return { pt: um.pos, owner: null, um, mk };
  const lk = linkKind(ctx, g, um.m);
  if (!lk) return null;
  const dd = dist(um.pos, toward);
  const pt = dd > 1e-6 ? add(um.pos, mul(sub(toward, um.pos), Math.min(0.4, Math.max(0.1, s * 0.3)) / dd * Math.min(1, dd))) : um.pos;
  return { pt: clampInside(ctx, pt, 0.03), owner: null, um, lk };
}

/** Join a member to a node (mount joint, joint to the node's owner part, or become the owner). */
function connect(d: Draft, n: Node, part: PartGene, pref: Pref): boolean {
  const { ctx, rng, g } = d;
  const ref = { part: part.id };
  if (n.um) {
    const free = mountCapacity(n.um.m) - mountUse(g, n.um.m.id);
    if (free > 0 && (!n.owner || (n.mk && rng.bool(0.5)))) {
      if (n.mk) d.joint(n.mk, { mount: n.um.m.id }, ref, n.pt, jointExtra(n.mk, rng, d.s, ctx));
      else if (n.lk) d.link(n.lk, { mount: n.um.m.id }, n.um.pos, ref, n.pt, jointExtra(n.lk, rng, d.s, ctx));
      else return false;
      if (!n.owner) n.owner = ref;
      return true;
    }
    if (!n.owner) return false;
  }
  if (!n.owner) { n.owner = ref; return true; }
  const k = coincidentKind(ctx, rng, pref);
  if (k) { d.joint(k, n.owner, ref, n.pt, jointExtra(k, rng, d.s, ctx)); return true; }
  return false;
}

interface Budget { parts: number; joints: number }
function budget(g: Genome, ctx: GenomeContext): Budget {
  const lim = effectiveLimits(ctx);
  return { parts: lim.maxParts - g.parts.length, joints: lim.maxJoints - g.joints.length };
}

// ───────────────────────── constructions ─────────────────────────

export type BridgeKind = 'link' | 'dyad' | 'fourBar' | 'wheelPair' | 'span';
export const BRIDGE_KINDS: readonly BridgeKind[] = ['link', 'dyad', 'fourBar', 'wheelPair', 'span'];

type Builder = (d: Draft, A: UsableMount, B: UsableMount) => boolean;

/** Single member between the two mounts (coupling rod, strut, connecting rod). */
const link: Builder = (d, A, B) => {
  const pref: Pref = d.rng.bool(0.6) ? 'pin' : 'rigid';
  const na = mountNode(d.ctx, d.g, d.rng, A, B.pos, pref, d.s), nb = mountNode(d.ctx, d.g, d.rng, B, A.pos, pref, d.s);
  if (!na || !nb) return false;
  const m = member(d, na.pt, nb.pt, d.rng.int(0, 3));
  return !!m && connect(d, na, m, pref) && connect(d, nb, m, pref);
};

/** Two members meeting at a knee: an arch-like dyad, or a crank on one mount plus a connecting rod to the other. */
const dyad: Builder = (d, A, B) => {
  const r = d.rng;
  const prefA: Pref = r.bool(0.5) ? 'rigid' : 'pin';
  const na = mountNode(d.ctx, d.g, r, A, B.pos, prefA, d.s), nb = mountNode(d.ctx, d.g, r, B, A.pos, 'pin', d.s);
  if (!na || !nb) return false;
  const D = dist(na.pt, nb.pt);
  const crank = r.bool(0.45);
  const t = crank ? r.range(0.08, 0.3) : r.range(0.3, 0.7);
  const h = (r.bool() ? 1 : -1) * (crank ? r.range(0, 0.35) * Math.min(D, d.s * 1.5) : r.range(0.12, 0.5) * D);
  const K = clampInside(d.ctx, add(lerp(na.pt, nb.pt, t), mul(perp(na.pt, nb.pt), h)), 0.04);
  const nk: Node = { pt: K, owner: null };
  const m1 = member(d, na.pt, K, r.int(0, 3)), m2 = member(d, K, nb.pt, r.int(0, 3));
  if (!m1 || !m2) return false;
  return connect(d, na, m1, prefA) && connect(d, nk, m1, 'pin') && connect(d, nk, m2, 'pin') && connect(d, nb, m2, 'pin');
};

/** Four-bar with both mounts as ground pivots: crank, coupler, rocker (optionally motorised crank). */
const fourBar: Builder = (d, A, B) => {
  const r = d.rng;
  const na = mountNode(d.ctx, d.g, r, A, B.pos, 'pin', d.s), nb = mountNode(d.ctx, d.g, r, B, A.pos, 'pin', d.s);
  if (!na?.mk || !nb?.mk) return false;
  const D = dist(na.pt, nb.pt);
  const a = clamp(D * r.range(0.15, 0.45), 3 * MIN_DIM, MAX_DIM), c = clamp(D * r.range(0.35, 1.0), 3 * MIN_DIM, MAX_DIM);
  const base = Math.atan2(nb.pt.y - na.pt.y, nb.pt.x - na.pt.x);
  const side = r.bool() ? 1 : -1;
  const A2 = clampInside(d.ctx, add(na.pt, rot({ x: a, y: 0 }, base + side * r.range(0.3, 2.6))), 0.04);
  const B2 = clampInside(d.ctx, add(nb.pt, rot({ x: c, y: 0 }, base + side * r.range(0.4, 2.8))), 0.04);
  const n1: Node = { pt: A2, owner: null }, n2: Node = { pt: B2, owner: null };
  const crank = member(d, na.pt, A2, 1), coupler = member(d, A2, B2, 2), rocker = member(d, nb.pt, B2, 3);
  if (!crank || !coupler || !rocker) return false;
  if (!(connect(d, na, crank, 'pin') && connect(d, nb, rocker, 'pin') && connect(d, n1, crank, 'pin') && connect(d, n1, coupler, 'pin')
    && connect(d, n2, rocker, 'pin') && connect(d, n2, coupler, 'pin'))) return false;
  const j = d.g.joints.find((x) => x.kind === 'revolute' && d.res.joints.includes(x.id) && isMountRef(x.a) && x.a.mount === A.m.id);
  if (j && d.wantMotor(r.bool(0.6))) d.motorize(j, 'velocity', 'constant');
  return true;
};

/** Round parts on both mounts whose rims meet: a gear pair (coupled when gears are allowed) or friction wheels. */
const wheelPair: Builder = (d, A, B) => {
  const r = d.rng;
  const kinds = (['gear', 'wheel', 'weight', 'cam'] as PartKind[]).filter((k) => d.canPart(k));
  if (!kinds.length) return false;
  const gearsOk = d.ctx.build.allowGears && d.g.gears.length < L.maxGears;
  const na = mountNode(d.ctx, d.g, r, A, B.pos, gearsOk ? 'pin' : 'rigid', d.s), nb = mountNode(d.ctx, d.g, r, B, A.pos, gearsOk ? 'pin' : 'rigid', d.s);
  if (!na?.mk || !nb?.mk || na.mk === 'prismatic' || nb.mk === 'prismatic') return false;
  const D = dist(na.pt, nb.pt);
  const coupled = gearsOk && na.mk === 'revolute' && nb.mk === 'revolute';
  const interference = coupled ? -0.004 : 0.002; // coupled gears keep clear; friction wheels press slightly
  // speed ratio r1 : r2 log-uniform in [1, 6] (either way round): step-up / reduction briefs need 3-4:1 pairs, which a
  // uniform split of the centre distance (u ∈ [0.25, 0.75], ratio ≤ 3) never produced
  const k12 = Math.exp(r.range(0, Math.log(Math.min(6, L.maxGearRatio))));
  const u = r.bool() ? k12 / (1 + k12) : 1 / (1 + k12);
  const r1 = D * u + interference / 2, r2 = D * (1 - u) + interference / 2;
  if (r1 < MIN_DIM || r2 < MIN_DIM || r1 > MAX_RADIUS || r2 > MAX_RADIUS || Math.max(r1 / r2, r2 / r1) > L.maxGearRatio) return false;
  // both discs must start inside the envelope (centred on their mounts)
  const env = d.ctx.build.envelope;
  for (const [c, rr] of [[na.pt, r1], [nb.pt, r2]] as const) {
    const w = toWorld(d.ctx.build.spawn, c);
    if (w.x - rr < env.min.x || w.x + rr > env.max.x || w.y - rr < env.min.y || w.y + rr > env.max.y) return false;
  }
  const k = kinds.includes('gear') && (coupled || r.bool(0.4)) ? 'gear' : kinds.includes('wheel') ? 'wheel' : kinds[0];
  const dims = (rr: number): Record<string, number> => (k === 'gear' ? { radius: rr, teeth: clamp(Math.round(rr * 80), MIN_TEETH, MAX_TEETH) }
    : k === 'cam' ? { baseRadius: rr, lobeRadius: Math.max(MIN_DIM, rr * 0.4), eccentricity: rr * 0.3 } : { radius: rr });
  const layer = r.int(0, 3);
  const w1 = d.addPart(k, na.pt, r.range(-Math.PI, Math.PI), dims(r1), layer);
  const w2 = d.addPart(k, nb.pt, r.range(-Math.PI, Math.PI), dims(r2), coupled ? (layer + 1) % L.maxLayers : layer);
  if (k !== 'weight') { w1.friction = r.range(0.9, 1.6); w2.friction = r.range(0.9, 1.6); }
  if (!connect(d, na, w1, 'pin') || !connect(d, nb, w2, 'pin')) return false;
  if (coupled) {
    const j1 = d.g.joints.find((x) => d.res.joints.includes(x.id) && x.kind === 'revolute' && ((isPartRef(x.b) && x.b.part === w1.id) || (isPartRef(x.a) && x.a.part === w1.id)));
    const j2 = d.g.joints.find((x) => d.res.joints.includes(x.id) && x.kind === 'revolute' && ((isPartRef(x.b) && x.b.part === w2.id) || (isPartRef(x.a) && x.a.part === w2.id)));
    if (j1 && j2) {
      const id = freshId(r, 'gc', d.used);
      d.g.gears.push({ id, jointA: j1.id, jointB: j2.id, ratio: -r1 / r2 });
      d.res.gears.push(id);
    }
  }
  return true;
};

/** Arch (chain of members) or truss (top chord, bottom chord, verticals) spanning between the mounts. */
const span: Builder = (d, A, B) => {
  const r = d.rng;
  const truss = r.bool(0.5);
  const pref: Pref = truss ? 'pin' : 'rigid';
  const na = mountNode(d.ctx, d.g, r, A, B.pos, pref, d.s), nb = mountNode(d.ctx, d.g, r, B, A.pos, pref, d.s);
  if (!na || !nb) return false;
  const D = dist(na.pt, nb.pt);
  const left = budget(d.g, d.ctx);
  const minK = Math.max(2, Math.ceil(D / (0.9 * MAX_DIM)));
  const k = Math.max(minK, r.int(2, 4));
  const useTruss = truss && 3 * k - 1 <= left.parts;
  if ((useTruss ? 3 * k - 1 : k) > left.parts) return false;
  const nrm = perp(na.pt, nb.pt);
  const h = (r.bool(0.75) ? 1 : -1) * D * r.range(0.08, 0.3);
  const top: Node[] = [na];
  for (let i = 1; i < k; i++) {
    const t = i / k;
    const off = useTruss ? h : h * Math.sin(Math.PI * t) * 1.2;
    top.push({ pt: clampInside(d.ctx, add(lerp(na.pt, nb.pt, t), mul(nrm, off)), 0.04), owner: null });
  }
  top.push(nb);
  const layer = r.int(0, 3);
  for (let i = 0; i < k; i++) {
    const m = member(d, top[i].pt, top[i + 1].pt, layer);
    if (!m || !connect(d, top[i], m, pref) || !connect(d, top[i + 1], m, pref)) return false;
  }
  if (!useTruss) return true;
  const bot: Node[] = [na];
  for (let i = 1; i < k; i++) bot.push({ pt: clampInside(d.ctx, lerp(na.pt, nb.pt, i / k), 0.04), owner: null });
  bot.push(nb);
  const lay2 = (layer + 1) % L.maxLayers;
  for (let i = 0; i < k; i++) {
    const m = member(d, bot[i].pt, bot[i + 1].pt, lay2);
    if (!m || !connect(d, bot[i], m, 'pin') || !connect(d, bot[i + 1], m, 'pin')) return false;
  }
  const cable = linkKind(d.ctx, d.g);
  for (let i = 1; i < k; i++) {
    const a = top[i].owner, b = bot[i].owner;
    if (!a || !b) return false;
    if (cable && r.bool(0.4)) { d.link(cable, a, top[i].pt, b, bot[i].pt, jointExtra(cable, r, d.s, d.ctx)); continue; }
    const m = member(d, top[i].pt, bot[i].pt, (layer + 2) % L.maxLayers);
    if (!m || !connect(d, top[i], m, 'pin') || !connect(d, bot[i], m, 'pin')) return false;
  }
  return true;
};

const BUILDERS: Record<BridgeKind, Builder> = { link, dyad, fourBar, wheelPair, span };
const PARTS_NEEDED: Record<BridgeKind, number> = { link: 1, dyad: 2, fourBar: 3, wheelPair: 2, span: 2 };

/**
 * Add a randomised kinematic chain connecting mounts A and B to draft `g`
 * (mutates g). Returns the construction used, or null (g unchanged) if none fits.
 */
export function buildBridge(g: Genome, ctxIn: GenomeContext, rng: Rng, A: UsableMount, B: UsableMount, kinds?: readonly BridgeKind[], partCap = Infinity): BridgeKind | null {
  const ctx = ctxIn as GenomeContextExt;
  const D = dist(A.pos, B.pos);
  if (D < 3 * MIN_DIM) return null;
  const left = budget(g, ctx);
  const round = (['gear', 'wheel', 'weight', 'cam'] as PartKind[]).some((k) => ctx.build.allowedParts.includes(k));
  // two mounts on two different challenge objects (typically shafts / hubs): the natural place for a wheel or gear pair
  const objectPair = A.m.on !== 'ground' && B.m.on !== 'ground' && A.m.on !== B.m.on;
  const wheelW = round ? (ctx.build.allowGears ? 2.5 : 1.5) * (objectPair ? 3 : 1) : 0;
  const w: [BridgeKind, number][] = D > 0.95 * MAX_DIM ? [['span', 1]] : [
    ['link', 2], ['dyad', 3], ['fourBar', 2], ['wheelPair', wheelW], ['span', D > 1.2 * buildScale(ctx) ? 2 : 0.8],
  ];
  const opts = w.filter(([k, wt]) => wt > 0 && (!kinds || kinds.includes(k)) && PARTS_NEEDED[k] <= Math.min(left.parts, partCap - g.parts.length) && PARTS_NEEDED[k] + 1 <= left.joints);
  for (let t = 0; t < 4 && opts.length; t++) {
    const tot = opts.reduce((s, [, x]) => s + x, 0);
    let x = rng.next() * tot, i = 0;
    for (; i < opts.length - 1; i++) { x -= opts[i][1]; if (x <= 0) break; }
    const kind = opts[i][0];
    const snap = cloneGenome(g);
    const d = new Draft(g, ctx, rng, 'trussCell', { scale: buildScale(ctx) * rng.range(0.7, 1.2) });
    let ok = false;
    try { ok = BUILDERS[kind](d, A, B); } catch { ok = false; }
    const lim = effectiveLimits(ctx);
    if (ok && g.parts.length <= Math.min(lim.maxParts, partCap) && g.joints.length <= lim.maxJoints) return kind;
    Object.assign(g, snap);
    opts.splice(i, 1);
  }
  return null;
}

/** Candidate mount pairs on different sites (different bodies weighted up), excluding pairs already connected by one assembly. */
export function mountPairs(g: Genome, ctx: GenomeContext): { A: UsableMount; B: UsableMount; w: number }[] {
  const U = usableMountsFor(g, ctx);
  const comps = mountComponents(g, ctx);
  const out: { A: UsableMount; B: UsableMount; w: number }[] = [];
  for (let i = 0; i < U.length; i++) for (let j = i + 1; j < U.length; j++) {
    const a = U[i], b = U[j];
    const sa = mountSiteKey(a.m), sb = mountSiteKey(b.m);
    if (sa === sb) continue;
    const D = dist(a.pos, b.pos);
    if (D < 3 * MIN_DIM || D > 4 * MAX_DIM) continue;
    if (comps.some((c) => c.sites.has(sa) && c.sites.has(sb))) continue;
    const used = comps.some((c) => c.sites.has(sa) || c.sites.has(sb));
    out.push({ A: a, B: b, w: (mountBodyKeyOf(a.m) !== mountBodyKeyOf(b.m) ? 3 : 1) * (used ? 2 : 1) });
  }
  return out;
}

function pickWeighted<T extends { w: number }>(rng: Rng, xs: T[]): T {
  const tot = xs.reduce((s, x) => s + x.w, 0);
  let x = rng.next() * tot;
  for (const it of xs) { x -= it.w; if (x <= 0) return it; }
  return xs[xs.length - 1];
}

/** Bridge one random unconnected pair of mount sites (mutates g). */
export function bridgeRandomPair(g: Genome, ctx: GenomeContext, rng: Rng, partCap = Infinity): BridgeKind | null {
  const pairs = mountPairs(g, ctx);
  for (let t = 0; t < 3 && pairs.length; t++) {
    const p = pickWeighted(rng, pairs);
    const [A, B] = rng.bool() ? [p.A, p.B] : [p.B, p.A];
    const k = buildBridge(g, ctx, rng, A, B, undefined, partCap);
    if (k) return k;
    pairs.splice(pairs.indexOf(p), 1);
  }
  return null;
}

// ───────────────────────── raw operators ─────────────────────────

/** Connect an existing part to a nearby usable mount — directly when an attachment point is close, else via a new link. */
export const attachToMountRaw: MountRawOp = (g, ctx, rng) => {
  if (!g.parts.length) return false;
  const U = usableMountsFor(g, ctx);
  if (!U.length) return false;
  const usedIds = new Set(g.joints.flatMap((j) => [j.a, j.b]).filter(isMountRef).map((r) => r.mount));
  const pool = U.filter((u) => !usedIds.has(u.m.id));
  const um = rng.pick(pool.length && rng.bool(0.8) ? pool : U);
  let best: { p: PartGene; w: Vec2; d: number } | null = null;
  for (const p of g.parts) {
    for (const ap of attachmentPoints(p)) {
      const w = toWorld(p, ap);
      const dd = dist(w, um.pos);
      if (!best || dd < best.d) best = { p, w, d: dd };
    }
    const proj = toWorld(p, projectOntoPart(p, toLocal(p, um.pos)));
    const dp = dist(proj, um.pos);
    if (best && dp < best.d) best = { p, w: proj, d: dp };
  }
  if (!best) return false;
  const d = new Draft(g, ctx, rng, 'lever', { scale: buildScale(ctx) });
  const node = mountNode(ctx, g, rng, um, best.w, rng.bool(0.6) ? 'pin' : 'rigid', d.s);
  if (!node) return false;
  if (best.d <= ANCHOR_TOLERANCE * 0.4 && node.mk) return connect(d, node, best.p, 'pin');
  const left = budget(g, ctx);
  if (node.lk && (rng.bool(0.5) || left.parts < 1)) {
    if (left.joints < 1) return false;
    d.link(node.lk, { mount: um.m.id }, um.pos, { part: best.p.id }, best.w, jointExtra(node.lk, rng, d.s, ctx));
    return true;
  }
  if (left.parts < 1 || left.joints < 2) return false;
  const m = member(d, node.pt, best.w, rng.int(0, 3));
  if (!m || !connect(d, node, m, 'pin')) return false;
  const k = coincidentKind(ctx, rng, rng.bool(0.6) ? 'pin' : 'rigid');
  if (!k) return false;
  d.joint(k, { part: best.p.id }, { part: m.id }, best.w, jointExtra(k, rng, d.s, ctx));
  return true;
};

/** Insert a chain connecting two mount sites that the machine does not yet connect. */
export const bridgeMountsRaw: MountRawOp = (g, ctx, rng) => {
  if (!bridgeRandomPair(g, ctx, rng)) return false;
  ensureConnected(g, ctx, rng, 1);
  return true;
};

/** Remove one joint onto a mount (the machine is reconnected internally where needed). */
export const detachMountRaw: MountRawOp = (g, ctx, rng) => {
  const js = g.joints.filter((j) => isMountRef(j.a) || isMountRef(j.b));
  if (!js.length) return false;
  const j = rng.pick(js);
  g.joints = g.joints.filter((x) => x !== j);
  g.gears = g.gears.filter((c) => c.jointA !== j.id && c.jointB !== j.id);
  ensureConnected(g, ctx, rng, 1);
  return true;
};

/** Move one mount joint to another usable mount (nearer mounts preferred); repair re-places the attached sub-assembly. */
export const swapMountRaw: MountRawOp = (g, ctx, rng) => {
  const js = g.joints.filter((j) => isMountRef(j.a) || isMountRef(j.b));
  if (!js.length) return false;
  const j = rng.pick(js);
  const side = isMountRef(j.a) ? 'a' : 'b';
  const cur = (j[side] as { mount: string }).mount;
  const mounts = mountMap(ctx);
  const curM = mounts.get(cur);
  const curPos = curM ? mountAnchor(ctx, curM)?.pos : undefined;
  const cands = usableMountsFor(g, ctx).filter((u) => u.m.id !== cur && mountAllows(u.m, j.kind)).map((u) => ({ u, w: 1 / (0.2 + (curPos ? dist(curPos, u.pos) : 1)) }));
  if (!cands.length) return false;
  const { u } = pickWeighted(rng, cands);
  j[side] = { mount: u.m.id };
  if (side === 'a') j.anchorA = { ...u.offset }; else j.anchorB = { ...u.offset };
  return true;
};

export const MOUNT_OPERATORS: Record<string, MountRawOp> = {
  attachToMount: attachToMountRaw,
  bridgeMounts: bridgeMountsRaw,
  detachMount: detachMountRaw,
  swapMount: swapMountRaw,
};

/** Apply a mount operator: NEW repaired valid genome, or null when not applicable / no change. Never mutates `g`. */
export function applyMountOperator(name: string, g: Genome, ctx: GenomeContext, rng: Rng, strength = 0.5): Genome | null {
  const op = Object.prototype.hasOwnProperty.call(MOUNT_OPERATORS, name) ? MOUNT_OPERATORS[name] : undefined;
  if (!op) return null;
  const draft = cloneGenome(g);
  let ok = false;
  try { ok = op(draft, ctx as GenomeContextExt, rng, strength); } catch { ok = false; }
  if (!ok) return null;
  const r = repair(draft, ctx, rng);
  if (!r || contentKey(r) === contentKey(g)) return null;
  return stampLineage(r, rng, [g], `mutate:${name}`);
}

export const attachToMount = (g: Genome, ctx: GenomeContext, rng: Rng) => applyMountOperator('attachToMount', g, ctx, rng);
export const bridgeMounts = (g: Genome, ctx: GenomeContext, rng: Rng) => applyMountOperator('bridgeMounts', g, ctx, rng);
export const detachMount = (g: Genome, ctx: GenomeContext, rng: Rng) => applyMountOperator('detachMount', g, ctx, rng);
export const swapMount = (g: Genome, ctx: GenomeContext, rng: Rng) => applyMountOperator('swapMount', g, ctx, rng);

