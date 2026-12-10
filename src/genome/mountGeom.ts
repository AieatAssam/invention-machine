/**
 * Low-level geometry shared by random generation, repair and the mount
 * operators: effective mount anchor points (mounts on / near the envelope
 * edge), the build length scale, and scenery keep-out tests. Depends only on
 * util / geometry / math so repair can use it without import cycles.
 */
import type { GenomeContext, MountSpec, PartGene, Pose, Vec2 } from '../core';
import { MIN_DIM, MOUNT_ANCHOR_TOLERANCE, partOutline } from './geometry';
import { clamp, composePose, convexHull, dist, len, rot, sub, toLocal, toWorld } from './math';
import { type GenomeContextExt, mountAllows, mountCapacity, isMountRef } from './util';
import type { Genome } from '../core';

/** How far (m) inside the envelope an edge mount's effective anchor is pulled. */
export const MOUNT_INSET = 0.012;
/** Fraction of MOUNT_ANCHOR_TOLERANCE a generated mount anchor offset may use. */
const OFFSET_FRACTION = 0.9;

export type KeepBox = [number, number, number, number];

function bodyPose(ctx: GenomeContextExt, m: MountSpec): Pose | null {
  if (m.on === 'ground') return { x: 0, y: 0, angle: 0 };
  const p = ctx.objectPoses?.[m.on];
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.angle) ? p : null;
}

/**
 * Effective attachment point of a mount: the mount point itself when it lies
 * inside the envelope, otherwise the nearest point MOUNT_INSET inside the
 * envelope, reached through the joint's mount-anchor offset (≤ 0.9 ×
 * MOUNT_ANCHOR_TOLERANCE). `pos` is in the build frame, `offset` is the
 * anchor to store on the joint (mount-body local). Null when the mount's body
 * pose is unknown or the mount is too far outside the envelope.
 */
export function mountAnchor(ctxIn: GenomeContext, m: MountSpec): { pos: Vec2; offset: Vec2 } | null {
  const ctx = ctxIn as GenomeContextExt;
  const bp = bodyPose(ctx, m);
  if (!bp || !Number.isFinite(m.position?.x) || !Number.isFinite(m.position?.y)) return null;
  const raw = toWorld(bp, m.position);
  const env = ctx.build.envelope;
  const ix = Math.min(MOUNT_INSET, (env.max.x - env.min.x) / 4), iy = Math.min(MOUNT_INSET, (env.max.y - env.min.y) / 4);
  if (!(ix > 0) || !(iy > 0)) return null;
  const c = { x: clamp(raw.x, env.min.x + ix, env.max.x - ix), y: clamp(raw.y, env.min.y + iy, env.max.y - iy) };
  const d = sub(c, raw);
  if (len(d) > MOUNT_ANCHOR_TOLERANCE * OFFSET_FRACTION) return null;
  return { pos: toLocal(ctx.build.spawn, c), offset: rot(d, -bp.angle) };
}

/** Mount-anchor offset that places the joint at build point `w` (zero when out of tolerance or unknown). */
export function mountAnchorAt(ctxIn: GenomeContext, m: MountSpec, w: Vec2): Vec2 {
  const ctx = ctxIn as GenomeContextExt;
  const bp = bodyPose(ctx, m);
  if (!bp) return { x: 0, y: 0 };
  const local = toLocal(bp, toWorld(ctx.build.spawn, w));
  const off = sub(local, m.position);
  return len(off) <= MOUNT_ANCHOR_TOLERANCE * OFFSET_FRACTION ? off : { x: 0, y: 0 };
}

/** Joints currently using a mount. */
export function mountUse(g: Genome, id: string): number {
  return g.joints.filter((j) => (isMountRef(j.a) && j.a.mount === id) || (isMountRef(j.b) && j.b.mount === id)).length;
}

export interface UsableMount { m: MountSpec; pos: Vec2; offset: Vec2 }

/** Mounts with a known pose, an effective anchor inside the envelope, spare capacity and an allowed joint kind. */
export function usableMountsFor(g: Genome, ctx: GenomeContext): UsableMount[] {
  const out: UsableMount[] = [];
  const seen = new Set<string>();
  for (const m of ctx.mounts ?? []) {
    if (!m || typeof m.id !== 'string' || seen.has(m.id)) continue;
    seen.add(m.id);
    if (mountUse(g, m.id) >= mountCapacity(m)) continue;
    if (!ctx.build.allowedJoints.some((k) => mountAllows(m, k))) continue;
    const a = mountAnchor(ctx, m);
    if (a) out.push({ m, pos: a.pos, offset: a.offset });
  }
  return out;
}

/**
 * Characteristic build length (m). Uses the geometric mean of the envelope
 * sides (not the smaller side, which made thin envelopes produce tiny parts),
 * capped so cross dimensions still fit the smaller side, and blended with the
 * typical mount spacing when the challenge has mounts.
 */
export function buildScale(ctxIn: GenomeContext): number {
  const ctx = ctxIn as GenomeContextExt;
  const e = ctx.build.envelope;
  const w = e.max.x - e.min.x, h = e.max.y - e.min.y;
  if (!(w > 0) || !(h > 0) || !Number.isFinite(w * h)) return 0.5;
  let s = clamp(0.3 * Math.sqrt(w * h), 0.12, 2);
  s = Math.min(s, Math.max(0.12, 0.8 * Math.min(w, h)));
  const pts = (ctx.mounts ?? []).map((m) => mountAnchor(ctx, m)?.pos).filter((p): p is Vec2 => !!p);
  if (pts.length >= 2) {
    const ds: number[] = [];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) { const d = dist(pts[i], pts[j]); if (d > 0.05) ds.push(d); }
    ds.sort((a, b) => a - b);
    if (ds.length) s = Math.sqrt(s * clamp(ds[Math.floor(ds.length / 2)] * 0.6, 0.12, 2));
  }
  return clamp(s, 0.12, 2);
}

/** Build-frame angle of the envelope's long axis (0 → along world x). */
export function longAxisAngle(ctx: GenomeContext): number {
  const e = ctx.build.envelope;
  return ((e.max.x - e.min.x) >= (e.max.y - e.min.y) ? 0 : Math.PI / 2) - ctx.build.spawn.angle;
}

// ───────────────────────── scenery keep-out ─────────────────────────

/** Smallest local dimension (as physics measures it, approximately). */
export function partMinDim(p: PartGene): number {
  switch (p.kind) {
    case 'beam': return Math.min(p.length, p.thickness);
    case 'plate': return Math.min(p.width, p.height);
    case 'wheel': case 'gear': case 'weight': return 2 * p.radius;
    case 'cam': return 2 * Math.min(p.baseRadius, p.lobeRadius);
    case 'polygon': {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const v of p.vertices) { x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      return 0.7 * Math.max(MIN_DIM, Math.min(x1 - x0, y1 - y0));
    }
  }
}

/** Initial-overlap depth physics tolerates for this part: max(1 cm, 20 % of its smallest dimension). */
export function sceneryLimit(p: PartGene): number {
  return Math.max(0.01, 0.2 * partMinDim(p));
}

/**
 * Penetration of a part into a world-space box (SAT on the part's convex
 * outline; 0 when separated) and the world translation that separates them.
 */
export function boxPenetration(p: PartGene, spawn: Pose, b: KeepBox): { depth: number; push: Vec2 } {
  const pose = composePose(spawn, p);
  const hull = convexHull(partOutline(p, 16).map((v) => toWorld(pose, v)));
  if (hull.length < 3) return { depth: 0, push: { x: 0, y: 0 } };
  const corners = [{ x: b[0], y: b[1] }, { x: b[2], y: b[1] }, { x: b[2], y: b[3] }, { x: b[0], y: b[3] }];
  const axes: Vec2[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }];
  for (let i = 0; i < hull.length; i++) {
    const e = sub(hull[(i + 1) % hull.length], hull[i]);
    const l = len(e);
    if (l > 1e-9) axes.push({ x: -e.y / l, y: e.x / l });
  }
  let best = Infinity, push = { x: 0, y: 0 };
  for (const n of axes) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const v of hull) { const d = v.x * n.x + v.y * n.y; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const v of corners) { const d = v.x * n.x + v.y * n.y; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    const lo = a1 - b0, hi = b1 - a0;
    const o = Math.min(lo, hi);
    if (o <= 0) return { depth: 0, push: { x: 0, y: 0 } };
    if (o < best) { best = o; push = lo < hi ? { x: -n.x * lo, y: -n.y * lo } : { x: n.x * hi, y: n.y * hi }; }
  }
  return { depth: best, push };
}

/** Parts that start deeper inside a keep-out box than `safety` × the physics limit. */
export function sceneryViolations(g: Genome, ctx: GenomeContext, safety = 0.6): { index: number; part: PartGene; depth: number; limit: number; push: Vec2 }[] {
  const boxes = ctx.keepOut;
  if (!boxes?.length) return [];
  const out: { index: number; part: PartGene; depth: number; limit: number; push: Vec2 }[] = [];
  g.parts.forEach((p, index) => {
    const limit = sceneryLimit(p) * safety;
    let worst: { depth: number; push: Vec2 } | null = null;
    for (const b of boxes) {
      if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) continue;
      const r = boxPenetration(p, ctx.build.spawn, b);
      if (r.depth > limit && (!worst || r.depth > worst.depth)) worst = r;
    }
    if (worst) out.push({ index, part: p, depth: worst.depth, limit, push: worst.push });
  });
  return out;
}
