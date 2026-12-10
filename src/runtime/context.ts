/** GenomeContext for a (resolved) challenge: build rules, mounts, challenge object poses and scenery keep-out boxes. */
import type { ChallengeSpec, GenomeContext, Pose, ShapeSpec, Vec2 } from '../core';

type Box = [number, number, number, number];

/** Max keep-out boxes handed to genome operators (neighbouring boxes are merged beyond this). */
export const MAX_KEEP_OUT = 64;
/** Boxes within this distance (m) of the envelope count as touching it. */
const ENVELOPE_MARGIN = 0.05;

const fin = (x: unknown, d = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);

function tf(p: Vec2, pose: Pose | undefined): Vec2 {
  if (!pose) return { x: fin(p.x), y: fin(p.y) };
  const a = fin(pose.angle), c = Math.cos(a), s = Math.sin(a);
  const x = fin(p.x), y = fin(p.y);
  return { x: fin(pose.x) + x * c - y * s, y: fin(pose.y) + x * s + y * c };
}

function boxOf(pts: Vec2[], pad = 0): Box | null {
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return Number.isFinite(x0 + y0 + x1 + y1) ? [x0 - pad, y0 - pad, x1 + pad, y1 + pad] : null;
}

/** World AABBs of one collision shape on a body at `pose` (segments/columns for open terrain shapes). */
export function shapeBoxes(shape: ShapeSpec, pose: Pose | undefined): Box[] {
  const out: Box[] = [];
  const push = (b: Box | null) => { if (b) out.push(b); };
  switch (shape?.type) {
    case 'box': {
      const hw = fin(shape.width) / 2, hh = fin(shape.height) / 2;
      push(boxOf([{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }].map((p) => tf(tf(p, shape.offset), pose))));
      break;
    }
    case 'circle': {
      const c = tf(shape.offset ?? { x: 0, y: 0 }, pose), r = Math.abs(fin(shape.radius));
      push([c.x - r, c.y - r, c.x + r, c.y + r]);
      break;
    }
    case 'polygon': push(boxOf((shape.vertices ?? []).map((p) => tf(p, pose)))); break;
    case 'polyline': {
      const pts = (shape.points ?? []).map((p) => tf(p, pose));
      for (let i = 0; i + 1 < pts.length; i++) push(boxOf([pts[i], pts[i + 1]], 0.005));
      break;
    }
    case 'heightfield': {
      // physics treats the heightfield as solid down to min(0, heights) − 0.01 (its AABB polygon)
      const hs = shape.heights ?? [], sp = fin(shape.spacing);
      const floor = Math.min(0, ...hs.map((h) => fin(h))) - 0.01;
      for (let i = 0; i + 1 < hs.length; i++) {
        const top = Math.max(fin(hs[i]), fin(hs[i + 1]));
        push(boxOf([{ x: i * sp, y: floor }, { x: (i + 1) * sp, y: floor }, { x: (i + 1) * sp, y: top }, { x: i * sp, y: top }].map((p) => tf(p, pose))));
      }
      break;
    }
  }
  return out;
}

const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const union = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** Merge neighbouring boxes (x-sorted) whose union adds the least extra area until at most `cap` remain. */
function mergeDown(boxes: Box[], cap: number): Box[] {
  const bs = boxes.slice().sort((a, b) => a[0] + a[2] - b[0] - b[2] || a[1] - b[1]);
  while (bs.length > cap) {
    let bi = 0, best = Infinity;
    for (let i = 0; i + 1 < bs.length; i++) {
      const cost = area(union(bs[i], bs[i + 1])) - area(bs[i]) - area(bs[i + 1]);
      if (cost < best) { best = cost; bi = i; }
    }
    bs[bi] = union(bs[bi], bs[bi + 1]);
    bs.splice(bi + 1, 1);
  }
  return bs;
}

/**
 * World-space AABBs of terrain and machine-colliding objects that intersect
 * the build envelope (at t = 0), capped at MAX_KEEP_OUT boxes.
 */
export function keepOutBoxes(spec: ChallengeSpec): Box[] {
  const hit = cache.get(spec);
  if (hit) return hit;
  const res = computeKeepOut(spec);
  cache.set(spec, res);
  return res;
}

const cache = new WeakMap<ChallengeSpec, Box[]>();

function computeKeepOut(spec: ChallengeSpec): Box[] {
  const env = spec.build?.envelope;
  if (!env) return [];
  const ex0 = fin(env.min?.x) - ENVELOPE_MARGIN, ey0 = fin(env.min?.y) - ENVELOPE_MARGIN;
  const ex1 = fin(env.max?.x) + ENVELOPE_MARGIN, ey1 = fin(env.max?.y) + ENVELOPE_MARGIN;
  const hits = (b: Box) => b[0] <= ex1 && b[2] >= ex0 && b[1] <= ey1 && b[3] >= ey0;
  const out: Box[] = [];
  for (const t of spec.terrain ?? []) {
    if (!t?.shape) continue;
    for (const b of shapeBoxes(t.shape, t.pose)) if (hits(b)) out.push(b);
  }
  for (const o of spec.objects ?? []) {
    if (!o || o.sensor || o.collidesWithMachine === false || !Array.isArray(o.shapes)) continue;
    for (const s of o.shapes) for (const b of shapeBoxes(s, o.pose)) if (hits(b)) out.push(b);
  }
  return out.length > MAX_KEEP_OUT ? mergeDown(out, MAX_KEEP_OUT) : out;
}

export function genomeContextFor(resolved: ChallengeSpec): GenomeContext {
  const objectPoses: Record<string, { x: number; y: number; angle: number }> = {};
  for (const o of resolved.objects ?? []) {
    if (o && typeof o.id === 'string' && o.pose) objectPoses[o.id] = { x: o.pose.x, y: o.pose.y, angle: o.pose.angle ?? 0 };
  }
  const ctx: GenomeContext = { build: resolved.build, mounts: resolved.mounts, objectPoses };
  const keepOut = keepOutBoxes(resolved);
  if (keepOut.length) ctx.keepOut = keepOut.map((b) => [...b] as Box);
  return ctx;
}
