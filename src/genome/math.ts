/** Small planar-math helpers shared by the genome module (pure, allocation-light). */
import type { Pose, Vec2 } from '../core';

export const TAU = Math.PI * 2;

export const vec = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

export function rot(p: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: c * p.x - s * p.y, y: s * p.x + c * p.y };
}

/** Local point → parent frame for a body at `pose`. */
export function toWorld(pose: Pose, local: Vec2): Vec2 {
  const r = rot(local, pose.angle);
  return { x: pose.x + r.x, y: pose.y + r.y };
}

/** Parent-frame point → body-local frame. */
export function toLocal(pose: Pose, world: Vec2): Vec2 {
  return rot({ x: world.x - pose.x, y: world.y - pose.y }, -pose.angle);
}

/** Compose frames: child pose expressed in `frame`, returned in frame's parent. */
export function composePose(frame: Pose, child: Pose): Pose {
  const p = toWorld(frame, child);
  return { x: p.x, y: p.y, angle: frame.angle + child.angle };
}

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

export const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Finite number clamped to [lo, hi], or the fallback (also clamped) when not a finite number. */
export function num(x: unknown, fallback: number, lo: number, hi: number): number {
  return clamp(isNum(x) ? x : fallback, lo, hi);
}

export function wrapAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  if (r < -Math.PI) r += TAU;
  return r;
}

export function normalize(v: Vec2, fallback: Vec2 = { x: 1, y: 0 }): Vec2 {
  const l = len(v);
  if (!Number.isFinite(l) || l < 1e-9) return { ...fallback };
  return { x: v.x / l, y: v.y / l };
}

/** Closest point to p on segment ab. */
export function closestOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < 1e-18) return { ...a };
  const t = clamp(dot(sub(p, a), ab) / l2, 0, 1);
  return { x: a.x + ab.x * t, y: a.y + ab.y * t };
}

/** Andrew's monotone chain convex hull, CCW, without collinear points. */
export function convexHull(points: Vec2[]): Vec2[] {
  const pts = points.filter((p) => isNum(p.x) && isNum(p.y)).map((p) => ({ x: p.x, y: p.y }));
  pts.sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  if (pts.length < 3) return pts;
  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(sub(lower[lower.length - 1], lower[lower.length - 2]), sub(p, lower[lower.length - 1])) <= 1e-12) lower.pop();
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(sub(upper[upper.length - 1], upper[upper.length - 2]), sub(p, upper[upper.length - 1])) <= 1e-12) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

export interface AABB { min: Vec2; max: Vec2 }

export function emptyBox(): AABB {
  return { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } };
}
export function boxAddPoint(b: AABB, p: Vec2): void {
  if (p.x < b.min.x) b.min.x = p.x; if (p.y < b.min.y) b.min.y = p.y;
  if (p.x > b.max.x) b.max.x = p.x; if (p.y > b.max.y) b.max.y = p.y;
}
export function boxUnion(a: AABB, b: AABB): AABB {
  return {
    min: { x: Math.min(a.min.x, b.min.x), y: Math.min(a.min.y, b.min.y) },
    max: { x: Math.max(a.max.x, b.max.x), y: Math.max(a.max.y, b.max.y) },
  };
}
export function boxesOverlap(a: AABB, b: AABB, eps = 0): boolean {
  return a.min.x < b.max.x - eps && b.min.x < a.max.x - eps && a.min.y < b.max.y - eps && b.min.y < a.max.y - eps;
}
