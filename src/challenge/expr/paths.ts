/**
 * Target paths for trace-a-shape objectives (trackingError, pathCoverage).
 * Paths are pure data parametrised by u ∈ [0, 1]; here they are pre-sampled
 * once at compile time so per-step queries allocate nothing.
 */
import type { Vec2 } from '../../core';

export type TargetPath =
  | { type: 'line'; from: Vec2; to: Vec2 }
  | { type: 'circle'; center: Vec2; radius: number; phase?: number }
  | { type: 'polyline'; points: Vec2[]; closed?: boolean }
  | { type: 'lissajous'; center: Vec2; ax: number; ay: number; a: number; b: number; phase?: number };

const CURVE_SAMPLES = 128;

export interface PathGeometry {
  /** Polyline approximating the path: x0,y0,x1,y1,… */
  readonly pts: Float64Array;
  /** Cumulative arc length at each vertex. */
  readonly cum: Float64Array;
  readonly length: number;
  /** Writes the point at parameter u ∈ [0,1] into out[0], out[1]. */
  pointAt(u: number, out: Float64Array): void;
  /** Distance from (x, y) to the nearest point of the path. */
  distance(x: number, y: number): number;
}

/** Number of polyline segments `buildPathGeometry` will produce for a path (used by the cost model). */
export function pathSegmentCount(path: TargetPath): number {
  switch (path.type) {
    case 'line': return 1;
    case 'polyline': return Math.max(1, path.points.length - 1 + (path.closed ? 1 : 0));
    case 'circle': return CURVE_SAMPLES;
    case 'lissajous': return CURVE_SAMPLES * Math.max(1, Math.min(4, Math.max(path.a, path.b)));
    default: return CURVE_SAMPLES * 4;
  }
}

function samplePolyline(path: TargetPath): Float64Array {
  switch (path.type) {
    case 'line':
      return new Float64Array([path.from.x, path.from.y, path.to.x, path.to.y]);
    case 'polyline': {
      const n = path.points.length + (path.closed ? 1 : 0);
      const a = new Float64Array(n * 2);
      for (let i = 0; i < n; i++) {
        const q = path.points[i % path.points.length];
        a[i * 2] = q.x; a[i * 2 + 1] = q.y;
      }
      return a;
    }
    case 'circle': {
      const a = new Float64Array((CURVE_SAMPLES + 1) * 2);
      const ph = path.phase ?? 0;
      for (let i = 0; i <= CURVE_SAMPLES; i++) {
        const th = ph + (2 * Math.PI * i) / CURVE_SAMPLES;
        a[i * 2] = path.center.x + path.radius * Math.cos(th);
        a[i * 2 + 1] = path.center.y + path.radius * Math.sin(th);
      }
      return a;
    }
    case 'lissajous': {
      const N = CURVE_SAMPLES * Math.max(1, Math.min(4, Math.max(path.a, path.b)));
      const a = new Float64Array((N + 1) * 2);
      const ph = path.phase ?? 0;
      for (let i = 0; i <= N; i++) {
        const th = (2 * Math.PI * i) / N;
        a[i * 2] = path.center.x + path.ax * Math.sin(path.a * th + ph);
        a[i * 2 + 1] = path.center.y + path.ay * Math.sin(path.b * th);
      }
      return a;
    }
  }
}

export function buildPathGeometry(path: TargetPath): PathGeometry {
  const pts = samplePolyline(path);
  const nv = pts.length / 2;
  const cum = new Float64Array(nv);
  for (let i = 1; i < nv; i++) {
    cum[i] = cum[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  }
  const length = cum[nv - 1];

  const pointAt = (u: number, out: Float64Array): void => {
    if (!(u > 0)) u = 0; else if (u > 1) u = 1;
    if (path.type === 'circle') {
      const th = (path.phase ?? 0) + 2 * Math.PI * u;
      out[0] = path.center.x + path.radius * Math.cos(th);
      out[1] = path.center.y + path.radius * Math.sin(th);
      return;
    }
    if (path.type === 'lissajous') {
      const th = 2 * Math.PI * u;
      out[0] = path.center.x + path.ax * Math.sin(path.a * th + (path.phase ?? 0));
      out[1] = path.center.y + path.ay * Math.sin(path.b * th);
      return;
    }
    // arc-length parametrisation of the polyline
    if (length <= 0) { out[0] = pts[0]; out[1] = pts[1]; return; }
    const s = u * length;
    let lo = 0;
    let hi = nv - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid; else hi = mid;
    }
    const seg = cum[hi] - cum[lo];
    const f = seg > 0 ? (s - cum[lo]) / seg : 0;
    out[0] = pts[lo * 2] + (pts[hi * 2] - pts[lo * 2]) * f;
    out[1] = pts[lo * 2 + 1] + (pts[hi * 2 + 1] - pts[lo * 2 + 1]) * f;
  };

  const distance = (x: number, y: number): number => {
    let best = Infinity;
    if (nv === 1) return Math.hypot(x - pts[0], y - pts[1]);
    for (let i = 0; i + 1 < nv; i++) {
      const ax = pts[i * 2], ay = pts[i * 2 + 1];
      const dx = pts[i * 2 + 2] - ax, dy = pts[i * 2 + 3] - ay;
      const l2 = dx * dx + dy * dy;
      let t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const ex = ax + dx * t - x, ey = ay + dy * t - y;
      const d2 = ex * ex + ey * ey;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  };

  return { pts, cum, length, pointAt, distance };
}
