/**
 * Planar geometry helpers: part → shapes, exact areal mass properties,
 * bounding information and convex-hull sanitising. Pure functions, no Rapier.
 */
import type { PartGene, Pose, Vec2 } from '../core/types/genome';
import { GENOME_LIMITS } from '../core/types/genome';
import type { ShapeSpec } from '../core/types/challenge';

export interface MassProps {
  /** Area, m². */
  area: number;
  /** Centroid in the body's local frame. */
  cx: number; cy: number;
  /** Second moment of AREA about the centroid (multiply by density for inertia), m⁴. */
  j: number;
}

export interface PartGeometry {
  shapes: ShapeSpec[];
  mass: MassProps;
  /** Max distance from the local origin to any point of the part. */
  boundingRadius: number;
  /** Smallest characteristic dimension (thickness / diameter). */
  minDim: number;
  /** Convex vertex loops (local) used for AABBs; circles stored separately. */
  polys: number[][];
  circles: number[]; // [cx, cy, r] × n
  /** Cam needs explicit mass properties (overlapping circles). */
  explicitMass: boolean;
}

const L = GENOME_LIMITS;

export const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const clampDim = (v: number) => clamp(v, L.minDimension, L.maxDimension);

export function wrapAngle(a: number): number {
  if (a > Math.PI || a <= -Math.PI) {
    a = a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
    if (a <= -Math.PI) a += 2 * Math.PI;
  }
  return a;
}

/** Compose poses: world = parent ∘ local. */
export function composePose(parent: Pose, local: Pose): Pose {
  const c = Math.cos(parent.angle), s = Math.sin(parent.angle);
  return { x: parent.x + c * local.x - s * local.y, y: parent.y + s * local.x + c * local.y, angle: parent.angle + local.angle };
}

/** Convex hull (Andrew's monotone chain), CCW, collinear points removed. Returns [] when degenerate. */
export function convexHull(pts: Vec2[]): Vec2[] {
  const p = pts.filter((v) => v && finite(v.x) && finite(v.y)).map((v) => ({ x: v.x, y: v.y }));
  p.sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  if (p.length < 3) return [];
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const v of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], v) <= 1e-12) lower.pop(); lower.push(v); }
  const upper: Vec2[] = [];
  for (let i = p.length - 1; i >= 0; i--) { const v = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], v) <= 1e-12) upper.pop(); upper.push(v); }
  upper.pop(); lower.pop();
  const hull = lower.concat(upper);
  return hull.length >= 3 ? hull : [];
}

/** Area properties of a simple CCW polygon. */
export function polygonProps(v: Vec2[]): MassProps {
  let a = 0, cx = 0, cy = 0, jo = 0;
  for (let i = 0; i < v.length; i++) {
    const p = v[i], q = v[(i + 1) % v.length];
    const cr = p.x * q.y - q.x * p.y;
    a += cr; cx += (p.x + q.x) * cr; cy += (p.y + q.y) * cr;
    jo += cr * (p.x * p.x + p.x * q.x + q.x * q.x + p.y * p.y + p.y * q.y + q.y * q.y);
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-12) return { area: 0, cx: 0, cy: 0, j: 0 };
  cx /= 6 * a; cy /= 6 * a; jo /= 12;
  const area = Math.abs(a);
  const j = Math.abs(jo) - area * (cx * cx + cy * cy);
  return { area, cx, cy, j: Math.max(j, 0) };
}

/** Union of two circles centred on the local x axis: base (0,0,R1) and lobe (e,0,R2). Integrated by Simpson strips. */
export function camProps(R1: number, R2: number, e: number): MassProps {
  const x0 = Math.min(-R1, e - R2), x1 = Math.max(R1, e + R2);
  const N = 600; // even
  const h = (x1 - x0) / N;
  let A = 0, Mx = 0, J = 0;
  for (let i = 0; i <= N; i++) {
    const x = x0 + i * h;
    const d1 = R1 * R1 - x * x, d2 = R2 * R2 - (x - e) * (x - e);
    const H = Math.max(d1 > 0 ? Math.sqrt(d1) : 0, d2 > 0 ? Math.sqrt(d2) : 0);
    const w = i === 0 || i === N ? 1 : i % 2 === 1 ? 4 : 2;
    A += w * 2 * H; Mx += w * x * 2 * H; J += w * (x * x * 2 * H + (2 * H * H * H) / 3);
  }
  A *= h / 3; Mx *= h / 3; J *= h / 3;
  const cx = A > 0 ? Mx / A : 0;
  return { area: A, cx, cy: 0, j: Math.max(J - A * cx * cx, 0) };
}

function boxPoly(w: number, h: number, off?: Pose): number[] {
  const hw = w / 2, hh = h / 2;
  const ox = off?.x ?? 0, oy = off?.y ?? 0, oa = off?.angle ?? 0;
  const c = Math.cos(oa), s = Math.sin(oa);
  const out: number[] = [];
  for (const [x, y] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]) out.push(ox + c * x - s * y, oy + s * x + c * y);
  return out;
}

/**
 * Build the geometry of a machine part. Dimensions are clamped to GENOME_LIMITS;
 * returns null if the gene is unusable (non-finite numbers, degenerate polygon…).
 */
export function partGeometry(p: PartGene): PartGeometry | null {
  const shapes: ShapeSpec[] = [];
  const polys: number[][] = [];
  const circles: number[] = [];
  let mass: MassProps; let minDim: number; let explicitMass = false;
  switch (p.kind) {
    case 'beam': case 'plate': {
      const w0 = p.kind === 'beam' ? p.length : p.width, h0 = p.kind === 'beam' ? p.thickness : p.height;
      if (!finite(w0) || !finite(h0) || w0 <= 0 || h0 <= 0) return null;
      const w = clampDim(w0), h = clampDim(h0);
      shapes.push({ type: 'box', width: w, height: h });
      polys.push(boxPoly(w, h));
      mass = { area: w * h, cx: 0, cy: 0, j: (w * h * (w * w + h * h)) / 12 };
      minDim = Math.min(w, h);
      break;
    }
    case 'wheel': case 'gear': case 'weight': {
      if (!finite(p.radius) || p.radius <= 0) return null;
      const r = clampDim(p.radius);
      shapes.push({ type: 'circle', radius: r });
      circles.push(0, 0, r);
      mass = { area: Math.PI * r * r, cx: 0, cy: 0, j: (Math.PI * r ** 4) / 2 };
      minDim = 2 * r;
      break;
    }
    case 'cam': {
      if (!finite(p.baseRadius) || !finite(p.lobeRadius) || !finite(p.eccentricity) || p.baseRadius <= 0 || p.lobeRadius <= 0) return null;
      const R1 = clampDim(p.baseRadius), R2 = clampDim(p.lobeRadius), e = clamp(Math.abs(p.eccentricity), 0, L.maxDimension);
      shapes.push({ type: 'circle', radius: R1 });
      shapes.push({ type: 'circle', radius: R2, offset: { x: e, y: 0 } });
      circles.push(0, 0, R1, e, 0, R2);
      mass = camProps(R1, R2, e);
      explicitMass = true;
      minDim = 2 * Math.min(R1, R2);
      break;
    }
    case 'polygon': {
      if (!Array.isArray(p.vertices) || p.vertices.length < 3 || p.vertices.length > 64) return null;
      const verts = p.vertices.slice(0, L.maxPolygonVertices).map((v) => ({ x: v && finite(v.x) ? clamp(v.x, -L.maxDimension, L.maxDimension) : NaN, y: v && finite(v.y) ? clamp(v.y, -L.maxDimension, L.maxDimension) : NaN }));
      if (verts.some((v) => !finite(v.x) || !finite(v.y))) return null;
      const hull = convexHull(verts);
      if (hull.length < 3) return null;
      mass = polygonProps(hull);
      if (mass.area < L.minDimension * L.minDimension * 0.5) return null;
      shapes.push({ type: 'polygon', vertices: hull });
      const flat: number[] = []; for (const v of hull) flat.push(v.x, v.y);
      polys.push(flat);
      // Min dimension ≈ minimal width over edge normals.
      let mw = Infinity;
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i], b = hull[(i + 1) % hull.length];
        const ex = b.x - a.x, ey = b.y - a.y, len = Math.hypot(ex, ey) || 1;
        const nx = -ey / len, ny = ex / len;
        let lo = Infinity, hi = -Infinity;
        for (const v of hull) { const d = v.x * nx + v.y * ny; if (d < lo) lo = d; if (d > hi) hi = d; }
        mw = Math.min(mw, hi - lo);
      }
      minDim = mw;
      break;
    }
    default: return null;
  }
  let br = 0;
  for (const poly of polys) for (let i = 0; i < poly.length; i += 2) br = Math.max(br, Math.hypot(poly[i], poly[i + 1]));
  for (let i = 0; i < circles.length; i += 3) br = Math.max(br, Math.hypot(circles[i], circles[i + 1]) + circles[i + 2]);
  return { shapes, mass, boundingRadius: br, minDim, polys, circles, explicitMass };
}

/** Local geometry summary of an arbitrary ShapeSpec list (objects / terrain). */
export function shapeOutline(shapes: ShapeSpec[]): { polys: number[][]; circles: number[]; boundingRadius: number; minDim: number } {
  const polys: number[][] = [], circles: number[] = [];
  let minDim = Infinity;
  for (const s of shapes) {
    switch (s.type) {
      case 'box': polys.push(boxPoly(s.width, s.height, s.offset)); minDim = Math.min(minDim, s.width, s.height); break;
      case 'circle': circles.push(s.offset?.x ?? 0, s.offset?.y ?? 0, s.radius); minDim = Math.min(minDim, 2 * s.radius); break;
      case 'polygon': { const f: number[] = []; for (const v of s.vertices) f.push(v.x, v.y); polys.push(f); minDim = Math.min(minDim, 0.05); break; }
      case 'polyline': { const f: number[] = []; for (const v of s.points) f.push(v.x, v.y); polys.push(f); break; }
      case 'heightfield': { const f: number[] = []; s.heights.forEach((h, i) => f.push(i * s.spacing, h)); f.push(0, Math.min(0, ...s.heights) - 0.01); polys.push(f); break; }
    }
  }
  let br = 0;
  for (const poly of polys) for (let i = 0; i < poly.length; i += 2) br = Math.max(br, Math.hypot(poly[i], poly[i + 1]));
  for (let i = 0; i < circles.length; i += 3) br = Math.max(br, Math.hypot(circles[i], circles[i + 1]) + circles[i + 2]);
  return { polys, circles, boundingRadius: br, minDim: Number.isFinite(minDim) ? minDim : 0.05 };
}

/** World AABB of local outline at pose (x,y,angle). Writes into out[0..3] = minX,minY,maxX,maxY (accumulating). */
export function accumulateAabb(polys: number[][], circles: number[], x: number, y: number, a: number, out: Float64Array | number[]): void {
  const c = Math.cos(a), s = Math.sin(a);
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i += 2) {
      const wx = x + c * poly[i] - s * poly[i + 1], wy = y + s * poly[i] + c * poly[i + 1];
      if (wx < out[0]) out[0] = wx; if (wy < out[1]) out[1] = wy; if (wx > out[2]) out[2] = wx; if (wy > out[3]) out[3] = wy;
    }
  }
  for (let i = 0; i < circles.length; i += 3) {
    const wx = x + c * circles[i] - s * circles[i + 1], wy = y + s * circles[i] + c * circles[i + 1], r = circles[i + 2];
    if (wx - r < out[0]) out[0] = wx - r; if (wy - r < out[1]) out[1] = wy - r; if (wx + r > out[2]) out[2] = wx + r; if (wy + r > out[3]) out[3] = wy + r;
  }
}

/** Area of a ShapeSpec (closed shapes only; open chains → 0). */
export function shapeArea(s: ShapeSpec): number {
  switch (s.type) {
    case 'box': return s.width * s.height;
    case 'circle': return Math.PI * s.radius * s.radius;
    case 'polygon': { const h = convexHull(s.vertices); return h.length >= 3 ? polygonProps(h).area : 0; }
    default: return 0;
  }
}
