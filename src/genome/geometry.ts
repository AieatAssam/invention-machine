/**
 * Geometry & mass properties of genome parts. All local coordinates are about
 * the part's local origin (centroid for every kind except `cam`, whose origin
 * is the base-circle centre = rotation axis; see partCentroid).
 */
import { GENOME_LIMITS } from '../core';
import type { Genome, PartGene, Pose, Vec2 } from '../core';
import {
  type AABB, boxAddPoint, boxUnion, clamp, closestOnSegment, composePose, cross, dist, emptyBox, len, sub, toWorld,
} from './math';

export const MIN_DIM = GENOME_LIMITS.minDimension;
export const MAX_DIM = GENOME_LIMITS.maxDimension;
export const MAX_RADIUS = GENOME_LIMITS.maxDimension / 2;
export const MIN_TEETH = 6;
export const MAX_TEETH = 200;
/** Max distance (m) a joint anchor may lie outside its part's outline. */
export const ANCHOR_TOLERANCE = 0.02;
/** Max build-frame mismatch (m) between the two anchors of a revolute / prismatic / weld joint. */
export const JOINT_TOLERANCE = 0.002;
/** Max offset (m) of a joint anchor expressed relative to a mount point. */
export const MOUNT_ANCHOR_TOLERANCE = 0.05;
/** Min polygon edge length (m). */
export const MIN_POLY_EDGE = 0.005;

// ───────────────────────── polygons ─────────────────────────

export function polygonSignedArea(vs: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < vs.length; i++) {
    const p = vs[i], q = vs[(i + 1) % vs.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

export function polygonCentroid(vs: Vec2[]): Vec2 {
  let cx = 0, cy = 0, a = 0;
  for (let i = 0; i < vs.length; i++) {
    const p = vs[i], q = vs[(i + 1) % vs.length];
    const c = p.x * q.y - q.x * p.y;
    a += c; cx += (p.x + q.x) * c; cy += (p.y + q.y) * c;
  }
  if (Math.abs(a) < 1e-15) {
    const n = Math.max(1, vs.length);
    return { x: vs.reduce((s, p) => s + p.x, 0) / n, y: vs.reduce((s, p) => s + p.y, 0) / n };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** True when strictly convex and counter-clockwise. */
export function isConvexCCW(vs: Vec2[]): boolean {
  if (vs.length < 3) return false;
  for (let i = 0; i < vs.length; i++) {
    const a = vs[i], b = vs[(i + 1) % vs.length], c = vs[(i + 2) % vs.length];
    if (cross(sub(b, a), sub(c, b)) <= 1e-12) return false;
  }
  return polygonSignedArea(vs) > 0;
}

/** Second moment of area about the origin (per unit density). */
function polygonInertiaAboutOrigin(vs: Vec2[]): number {
  let num = 0;
  for (let i = 0; i < vs.length; i++) {
    const p = vs[i], q = vs[(i + 1) % vs.length];
    const c = p.x * q.y - q.x * p.y;
    num += c * (p.x * p.x + p.x * q.x + q.x * q.x + p.y * p.y + p.y * q.y + q.y * q.y);
  }
  return Math.abs(num) / 12;
}

// ───────────────────────── circles ─────────────────────────

export function circleUnionArea(r1: number, r2: number, d: number): number {
  if (d >= r1 + r2) return Math.PI * (r1 * r1 + r2 * r2);
  if (d <= Math.abs(r1 - r2)) return Math.PI * Math.max(r1, r2) ** 2;
  const a1 = r1 * r1 * Math.acos(clamp((d * d + r1 * r1 - r2 * r2) / (2 * d * r1), -1, 1));
  const a2 = r2 * r2 * Math.acos(clamp((d * d + r2 * r2 - r1 * r1) / (2 * d * r2), -1, 1));
  const k = 0.5 * Math.sqrt(Math.max(0, (-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2)));
  return Math.PI * (r1 * r1 + r2 * r2) - (a1 + a2 - k);
}

// ───────────────────────── mass properties ─────────────────────────

/** Planar area of a part (m²). */
export function partArea(p: PartGene): number {
  switch (p.kind) {
    case 'beam': return p.length * p.thickness;
    case 'plate': return p.width * p.height;
    case 'wheel': case 'gear': case 'weight': return Math.PI * p.radius * p.radius;
    case 'cam': return circleUnionArea(p.baseRadius, p.lobeRadius, p.eccentricity);
    case 'polygon': return Math.abs(polygonSignedArea(p.vertices));
  }
}

/** Mass (kg) = areal density × area. */
export function partMass(p: PartGene): number {
  return p.density * partArea(p);
}

/** Moment of inertia (kg·m²) about the part's local origin. Cam: overlap-corrected two-disc approximation. */
export function partInertia(p: PartGene): number {
  const m = partMass(p);
  switch (p.kind) {
    case 'beam': return (m * (p.length ** 2 + p.thickness ** 2)) / 12;
    case 'plate': return (m * (p.width ** 2 + p.height ** 2)) / 12;
    case 'wheel': case 'gear': case 'weight': return (m * p.radius * p.radius) / 2;
    case 'cam': {
      const ab = Math.PI * p.baseRadius ** 2, al = Math.PI * p.lobeRadius ** 2;
      const i = ab * p.baseRadius ** 2 / 2 + al * (p.lobeRadius ** 2 / 2 + p.eccentricity ** 2);
      return (p.density * i * partArea(p)) / (ab + al);
    }
    case 'polygon': return p.density * polygonInertiaAboutOrigin(p.vertices);
  }
}

/** Centre of mass in part-local coordinates (origin for all kinds but cam). */
export function partCentroid(p: PartGene): Vec2 {
  if (p.kind !== 'cam') return { x: 0, y: 0 };
  const ab = Math.PI * p.baseRadius ** 2, al = Math.PI * p.lobeRadius ** 2;
  return { x: (al * p.eccentricity) / (ab + al), y: 0 };
}

export function genomeMass(g: Genome): number {
  let m = 0;
  for (const p of g.parts) m += partMass(p);
  return m;
}

export function genomeMaterialArea(g: Genome): number {
  let a = 0;
  for (const p of g.parts) a += partArea(p);
  return a;
}

/** Largest distance from the local origin to the outline. */
export function partBoundingRadius(p: PartGene): number {
  switch (p.kind) {
    case 'beam': return Math.hypot(p.length, p.thickness) / 2;
    case 'plate': return Math.hypot(p.width, p.height) / 2;
    case 'wheel': case 'gear': case 'weight': return p.radius;
    case 'cam': return Math.max(p.baseRadius, p.eccentricity + p.lobeRadius);
    case 'polygon': return p.vertices.reduce((m, v) => Math.max(m, len(v)), 0);
  }
}

/** Characteristic size (max local extent), m. */
export function partSize(p: PartGene): number {
  switch (p.kind) {
    case 'beam': return p.length;
    case 'plate': return Math.max(p.width, p.height);
    case 'wheel': case 'gear': case 'weight': return 2 * p.radius;
    case 'cam': return p.baseRadius + Math.max(p.baseRadius, p.eccentricity + p.lobeRadius);
    case 'polygon': return 2 * partBoundingRadius(p);
  }
}

// ───────────────────────── outlines ─────────────────────────

function circlePts(cx: number, cy: number, r: number, n: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return out;
}

/** Outline polygon (CCW, part-local) for rendering / export. Circles are sampled with `segments` points. */
export function partOutline(p: PartGene, segments = 32): Vec2[] {
  const n = Math.max(8, Math.floor(segments));
  switch (p.kind) {
    case 'beam': { const hx = p.length / 2, hy = p.thickness / 2; return [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }]; }
    case 'plate': { const hx = p.width / 2, hy = p.height / 2; return [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }]; }
    case 'wheel': case 'weight': return circlePts(0, 0, p.radius, n);
    case 'gear': {
      // Decorative toothed outline (collision is the pitch disc).
      const teeth = clamp(Math.round(p.teeth), MIN_TEETH, MAX_TEETH);
      const pts: Vec2[] = [];
      const depth = Math.min(p.radius * 0.12, (Math.PI * p.radius) / teeth * 0.6);
      const m = teeth * 4;
      for (let i = 0; i < m; i++) {
        const a = (i / m) * Math.PI * 2;
        const r = p.radius + ((i % 4 === 1 || i % 4 === 2) ? depth / 2 : -depth / 2);
        pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
      }
      return pts;
    }
    case 'cam': {
      // Union of base circle and lobe circle, sampled radially (star-shaped about the origin).
      const pts: Vec2[] = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const c = Math.cos(a), s = Math.sin(a);
        let r = p.baseRadius;
        const e = p.eccentricity, rl = p.lobeRadius;
        const disc = rl * rl - e * e * s * s;
        if (disc >= 0) { const t = e * c + Math.sqrt(disc); if (t > r) r = t; }
        pts.push({ x: r * c, y: r * s });
      }
      return pts;
    }
    case 'polygon': return p.vertices.map((v) => ({ x: v.x, y: v.y }));
  }
}

// ───────────────────────── attachment points ─────────────────────────

export interface AttachmentPoint { name: string; x: number; y: number }

/** Named, validated anchor points in part-local coordinates (all lie inside the outline). */
export function attachmentPoints(p: PartGene): AttachmentPoint[] {
  switch (p.kind) {
    case 'beam': {
      const h = p.length / 2;
      return [
        { name: 'end-a', x: -h, y: 0 }, { name: 'quarter-a', x: -h / 2, y: 0 }, { name: 'centre', x: 0, y: 0 },
        { name: 'quarter-b', x: h / 2, y: 0 }, { name: 'end-b', x: h, y: 0 },
      ];
    }
    case 'plate': {
      const hx = p.width / 2, hy = p.height / 2;
      return [
        { name: 'centre', x: 0, y: 0 },
        { name: 'corner-bl', x: -hx, y: -hy }, { name: 'corner-br', x: hx, y: -hy },
        { name: 'corner-tr', x: hx, y: hy }, { name: 'corner-tl', x: -hx, y: hy },
        { name: 'mid-bottom', x: 0, y: -hy }, { name: 'mid-right', x: hx, y: 0 },
        { name: 'mid-top', x: 0, y: hy }, { name: 'mid-left', x: -hx, y: 0 },
      ];
    }
    case 'wheel': case 'gear': case 'weight': {
      const r = p.radius * 0.85;
      return [
        { name: 'centre', x: 0, y: 0 },
        { name: 'rim-0', x: r, y: 0 }, { name: 'rim-90', x: 0, y: r }, { name: 'rim-180', x: -r, y: 0 }, { name: 'rim-270', x: 0, y: -r },
      ];
    }
    case 'cam': {
      const tip = p.eccentricity + p.lobeRadius * 0.85;
      return [
        { name: 'centre', x: 0, y: 0 },
        { name: 'lobe-centre', x: p.eccentricity, y: 0 },
        { name: 'lobe-tip', x: Math.max(tip, 0), y: 0 },
        { name: 'rim-90', x: 0, y: p.baseRadius * 0.85 },
        { name: 'rim-180', x: -p.baseRadius * 0.85, y: 0 },
        { name: 'rim-270', x: 0, y: -p.baseRadius * 0.85 },
      ];
    }
    case 'polygon': {
      const out: AttachmentPoint[] = [{ name: 'centre', x: 0, y: 0 }];
      const vs = p.vertices;
      vs.forEach((v, i) => out.push({ name: `vertex-${i}`, x: v.x * 0.9, y: v.y * 0.9 }));
      vs.forEach((v, i) => {
        const w = vs[(i + 1) % vs.length];
        out.push({ name: `edge-${i}`, x: (v.x + w.x) / 2 * 0.95, y: (v.y + w.y) / 2 * 0.95 });
      });
      return out;
    }
  }
}

// ───────────────────────── point queries ─────────────────────────

function rectDistance(hx: number, hy: number, q: Vec2): number {
  const dx = Math.max(Math.abs(q.x) - hx, 0), dy = Math.max(Math.abs(q.y) - hy, 0);
  return Math.hypot(dx, dy);
}

function polygonDistance(vs: Vec2[], q: Vec2): number {
  let inside = vs.length >= 3;
  for (let i = 0; i < vs.length && inside; i++) {
    const a = vs[i], b = vs[(i + 1) % vs.length];
    if (cross(sub(b, a), sub(q, a)) < 0) inside = false;
  }
  if (inside) return 0;
  let best = Infinity;
  for (let i = 0; i < vs.length; i++) {
    const c = closestOnSegment(q, vs[i], vs[(i + 1) % vs.length]);
    best = Math.min(best, dist(c, q));
  }
  return best;
}

/** Distance (m) from a part-local point to the part's solid outline (0 when inside). */
export function pointPartDistance(p: PartGene, q: Vec2): number {
  switch (p.kind) {
    case 'beam': return rectDistance(p.length / 2, p.thickness / 2, q);
    case 'plate': return rectDistance(p.width / 2, p.height / 2, q);
    case 'wheel': case 'gear': case 'weight': return Math.max(0, len(q) - p.radius);
    case 'cam': return Math.max(0, Math.min(len(q) - p.baseRadius, Math.hypot(q.x - p.eccentricity, q.y) - p.lobeRadius));
    case 'polygon': return polygonDistance(p.vertices, q);
  }
}

function projectCircle(cx: number, cy: number, r: number, q: Vec2): Vec2 {
  const dx = q.x - cx, dy = q.y - cy;
  const l = Math.hypot(dx, dy);
  if (l <= r) return { x: q.x, y: q.y };
  return { x: cx + (dx / l) * r, y: cy + (dy / l) * r };
}

/** Nearest point inside the part outline (identity when already inside). */
export function projectOntoPart(p: PartGene, q: Vec2): Vec2 {
  if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) return { x: 0, y: 0 };
  switch (p.kind) {
    case 'beam': return { x: clamp(q.x, -p.length / 2, p.length / 2), y: clamp(q.y, -p.thickness / 2, p.thickness / 2) };
    case 'plate': return { x: clamp(q.x, -p.width / 2, p.width / 2), y: clamp(q.y, -p.height / 2, p.height / 2) };
    case 'wheel': case 'gear': case 'weight': return projectCircle(0, 0, p.radius, q);
    case 'cam': {
      const a = projectCircle(0, 0, p.baseRadius, q), b = projectCircle(p.eccentricity, 0, p.lobeRadius, q);
      return dist(a, q) <= dist(b, q) ? a : b;
    }
    case 'polygon': {
      if (polygonDistance(p.vertices, q) === 0) return { x: q.x, y: q.y };
      let best = { x: 0, y: 0 }, bd = Infinity;
      const vs = p.vertices;
      for (let i = 0; i < vs.length; i++) {
        const c = closestOnSegment(q, vs[i], vs[(i + 1) % vs.length]);
        const d = dist(c, q);
        if (d < bd) { bd = d; best = c; }
      }
      return best;
    }
  }
}

// ───────────────────────── bounds ─────────────────────────

/** AABB of a part in its parent frame (build frame), optionally composed with an outer frame (e.g. build.spawn → world). */
export function partAABB(p: PartGene, frame?: Pose): AABB {
  const pose: Pose = frame ? composePose(frame, p) : { x: p.x, y: p.y, angle: p.angle };
  const b = emptyBox();
  switch (p.kind) {
    case 'wheel': case 'gear': case 'weight':
      boxAddPoint(b, { x: pose.x - p.radius, y: pose.y - p.radius });
      boxAddPoint(b, { x: pose.x + p.radius, y: pose.y + p.radius });
      return b;
    case 'cam': {
      const lc = toWorld(pose, { x: p.eccentricity, y: 0 });
      boxAddPoint(b, { x: pose.x - p.baseRadius, y: pose.y - p.baseRadius });
      boxAddPoint(b, { x: pose.x + p.baseRadius, y: pose.y + p.baseRadius });
      boxAddPoint(b, { x: lc.x - p.lobeRadius, y: lc.y - p.lobeRadius });
      boxAddPoint(b, { x: lc.x + p.lobeRadius, y: lc.y + p.lobeRadius });
      return b;
    }
    default:
      for (const v of partOutline(p)) boxAddPoint(b, toWorld(pose, v));
      return b;
  }
}

/** Union AABB of all parts in the machine build frame. Empty genome → zero box at origin. */
export function genomeBounds(g: Genome, frame?: Pose): AABB {
  if (g.parts.length === 0) return { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
  let b = emptyBox();
  for (const p of g.parts) b = boxUnion(b, partAABB(p, frame));
  return b;
}

/** Convex outline in the parent frame (cam: convex hull of its outline is used by overlap tests). */
export function partWorldOutline(p: PartGene, segments = 16): Vec2[] {
  return partOutline(p, segments).map((v) => toWorld(p, v));
}
