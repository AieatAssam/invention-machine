/** Small 2D helpers shared by the editor canvases (pure). */
import type { Pose, Vec2 } from '@/core';

export const v = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

export function rotate(p: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}
/** Local → parent frame. */
export function toWorld(pose: Pose | undefined, p: Vec2): Vec2 {
  if (!pose) return { x: p.x, y: p.y };
  const r = rotate(p, pose.angle);
  return { x: pose.x + r.x, y: pose.y + r.y };
}
/** Parent → local frame. */
export function toLocal(pose: Pose | undefined, p: Vec2): Vec2 {
  if (!pose) return { x: p.x, y: p.y };
  return rotate({ x: p.x - pose.x, y: p.y - pose.y }, -pose.angle);
}

/** Round to a fixed number of decimals, killing float noise (−0 → 0). */
export function round(x: number, decimals = 4): number {
  const f = 10 ** decimals;
  const r = Math.round(x * f) / f;
  return Object.is(r, -0) ? 0 : r;
}
export const snap = (x: number, step: number): number => (step > 0 ? round(Math.round(x / step) * step) : round(x));
export const snapV = (p: Vec2, step: number): Vec2 => ({ x: snap(p.x, step), y: snap(p.y, step) });
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const deg = (rad: number) => (rad * 180) / Math.PI;
export const rad = (d: number) => (d * Math.PI) / 180;
/** Wrap to (−π, π]. */
export function wrapAngle(a: number): number {
  let x = a % (2 * Math.PI);
  if (x <= -Math.PI) x += 2 * Math.PI;
  if (x > Math.PI) x -= 2 * Math.PI;
  return x;
}

export interface Aabb { minX: number; minY: number; maxX: number; maxY: number }
export const emptyAabb = (): Aabb => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
export function growAabb(b: Aabb, p: Vec2, r = 0): Aabb {
  b.minX = Math.min(b.minX, p.x - r); b.minY = Math.min(b.minY, p.y - r);
  b.maxX = Math.max(b.maxX, p.x + r); b.maxY = Math.max(b.maxY, p.y + r);
  return b;
}
export const aabbValid = (b: Aabb) => Number.isFinite(b.minX) && b.maxX >= b.minX && b.maxY >= b.minY;

/** Convex hull, counter-clockwise, collinear points dropped (Andrew's monotone chain). */
export function convexHull(points: Vec2[]): Vec2[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-12) lower.pop(); lower.push(p); }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-12) upper.pop(); upper.push(p); }
  upper.pop(); lower.pop();
  return [...lower, ...upper];
}

export function polygonCentroid(vs: Vec2[]): Vec2 {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < vs.length; i++) {
    const p = vs[i], q = vs[(i + 1) % vs.length];
    const c = p.x * q.y - q.x * p.y;
    a += c; cx += (p.x + q.x) * c; cy += (p.y + q.y) * c;
  }
  if (Math.abs(a) < 1e-12) {
    const n = Math.max(1, vs.length);
    return { x: vs.reduce((s, p) => s + p.x, 0) / n, y: vs.reduce((s, p) => s + p.y, 0) / n };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** "Nice" tick step for a ruler: 1, 2, 5 × 10^k ≥ minStep. */
export function niceStep(minStep: number): number {
  if (!(minStep > 0) || !Number.isFinite(minStep)) return 1;
  const p = 10 ** Math.floor(Math.log10(minStep));
  for (const m of [1, 2, 5, 10]) if (m * p >= minStep) return m * p;
  return 10 * p;
}

/** Point-in-rect test for marquee selection. */
export function inRect(p: Vec2, a: Vec2, b: Vec2): boolean {
  return p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
}

/** Unique id with a prefix, avoiding `used`. */
export function uniqueId(prefix: string, used: Iterable<string>): string {
  const set = used instanceof Set ? used as Set<string> : new Set(used);
  const base = prefix.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 56) || 'item';
  for (let i = 1; i < 100000; i++) { const id = `${base}${i}`; if (!set.has(id)) return id; }
  return `${base}-${Date.now().toString(36)}`;
}

export const fmt = (x: number, d = 3): string => (Number.isFinite(x) ? String(round(x, d)) : '—');
