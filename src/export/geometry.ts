/**
 * Planar geometry for exporters: part outlines computed directly from genome
 * genes, areas / mass, polygon triangulation (ear clipping with hole
 * bridging) and extrusion into watertight or shaded meshes.
 *
 * Outlines follow the physics colliders as documented in src/core/types/genome.ts:
 *  - beam   → rectangle length × thickness about the centroid, local x along the length
 *             (optionally "rounded": stadium with semicircular ends centred on ±length/2,
 *             used for fabrication so pin holes at the beam ends have material around them)
 *  - plate  → rectangle width × height
 *  - wheel / weight → disc of `radius`
 *  - gear   → disc of pitch `radius` (teeth are NOT modelled — meshing is idealised)
 *  - cam    → convex hull of the base circle (at the origin) and the lobe circle
 *             (centred `eccentricity` along local +x). The physics collider is the union
 *             of the two circles; the hull fills the waist like a real plate cam.
 *  - polygon → convex hull of its vertices.
 */
import type { Genome, JointGene, PartGene, Pose, Vec2 } from '../core';

export interface OutlineOptions {
  /** Segments used for a full circle. Default 32. */
  segments?: number;
  /** Beams as stadiums (rounded ends) instead of rectangles. Default false. */
  roundedBeamEnds?: boolean;
}

const EPS = 1e-12;

export function cross3(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** Signed area (positive = counter-clockwise). */
export function signedArea(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    s += p.x * q.y - q.x * p.y;
  }
  return s / 2;
}

export function circlePoints(cx: number, cy: number, r: number, segments: number, startAngle = 0): Vec2[] {
  const n = Math.max(3, Math.floor(segments));
  const pts: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = startAngle + (i / n) * Math.PI * 2;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

/** Andrew's monotone chain. Returns CCW hull without collinear points. */
export function convexHull(points: readonly Vec2[]): Vec2[] {
  const pts = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const scale = pts.reduce((m, p) => Math.max(m, Math.abs(p.x), Math.abs(p.y)), 1e-9);
  const tol = 1e-12 * scale * scale;
  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross3(lower[lower.length - 2], lower[lower.length - 1], p) <= tol) lower.pop();
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross3(upper[upper.length - 2], upper[upper.length - 1], p) <= tol) upper.pop();
    upper.push(p);
  }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

/** Remove near-duplicate consecutive points and (near-)collinear vertices from a closed loop. */
export function cleanLoop(loop: readonly Vec2[], tol = 1e-9): Vec2[] {
  let pts = loop.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    const out: Vec2[] = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = out.length ? out[out.length - 1] : pts[pts.length - 1];
      const p = pts[i];
      const next = pts[(i + 1) % pts.length];
      if (Math.hypot(p.x - prev.x, p.y - prev.y) < tol) { changed = true; continue; }
      const len = Math.hypot(next.x - prev.x, next.y - prev.y);
      if (len > 0 && Math.abs(cross3(prev, p, next)) / len < tol * 1e-3) { changed = true; continue; }
      out.push(p);
    }
    pts = out;
  }
  return pts.length >= 3 ? pts : [];
}

/** Local-frame CCW outline of a part. Empty array when the gene is degenerate. */
export function partOutline(part: PartGene, opts: OutlineOptions = {}): Vec2[] {
  const seg = clampInt(opts.segments ?? 32, 8, 256);
  switch (part.kind) {
    case 'beam': {
      const L = part.length, t = part.thickness;
      if (!(L > 0 && t > 0)) return [];
      if (opts.roundedBeamEnds) {
        const r = t / 2, half = Math.max(4, Math.ceil(seg / 2));
        const pts: Vec2[] = [];
        for (let i = 0; i <= half; i++) { const a = -Math.PI / 2 + (i / half) * Math.PI; pts.push({ x: L / 2 + r * Math.cos(a), y: r * Math.sin(a) }); }
        for (let i = 0; i <= half; i++) { const a = Math.PI / 2 + (i / half) * Math.PI; pts.push({ x: -L / 2 + r * Math.cos(a), y: r * Math.sin(a) }); }
        return cleanLoop(pts, t * 1e-6);
      }
      return rect(L, t);
    }
    case 'plate':
      return part.width > 0 && part.height > 0 ? rect(part.width, part.height) : [];
    case 'wheel':
    case 'weight':
    case 'gear':
      return part.radius > 0 ? circlePoints(0, 0, part.radius, seg) : [];
    case 'cam': {
      const b = part.baseRadius, l = part.lobeRadius, e = part.eccentricity;
      if (!(b > 0) || !(l >= 0) || !Number.isFinite(e)) return [];
      const pts = circlePoints(0, 0, b, seg);
      if (l > 0) pts.push(...circlePoints(e, 0, l, seg));
      return cleanLoop(convexHull(pts), Math.max(b, l) * 1e-7);
    }
    case 'polygon': {
      if (!Array.isArray(part.vertices)) return [];
      const hull = convexHull(part.vertices);
      if (hull.length < 3 || Math.abs(signedArea(hull)) < 1e-12) return [];
      return hull;
    }
    default:
      return [];
  }
}

function rect(w: number, h: number): Vec2[] {
  return [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
}

function clampInt(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo;
}

/** Area of the union of two discs whose centres are distance d apart. */
export function circleUnionArea(r1: number, r2: number, d: number): number {
  const a1 = Math.PI * r1 * r1, a2 = Math.PI * r2 * r2;
  if (r1 <= 0) return Math.max(0, a2);
  if (r2 <= 0) return a1;
  d = Math.abs(d);
  if (d >= r1 + r2) return a1 + a2;
  if (d <= Math.abs(r1 - r2)) return Math.max(a1, a2);
  const c1 = Math.min(1, Math.max(-1, (d * d + r1 * r1 - r2 * r2) / (2 * d * r1)));
  const c2 = Math.min(1, Math.max(-1, (d * d + r2 * r2 - r1 * r1) / (2 * d * r2)));
  const lens = r1 * r1 * Math.acos(c1) + r2 * r2 * Math.acos(c2)
    - 0.5 * Math.sqrt(Math.max(0, (-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2)));
  return a1 + a2 - lens;
}

/** Planar collider area (m²) matching the simulation's mass model. */
export function partArea(part: PartGene): number {
  switch (part.kind) {
    case 'beam': return pos(part.length) * pos(part.thickness);
    case 'plate': return pos(part.width) * pos(part.height);
    case 'wheel': case 'weight': case 'gear': return Math.PI * pos(part.radius) ** 2;
    case 'cam': return circleUnionArea(pos(part.baseRadius), pos(part.lobeRadius), Number.isFinite(part.eccentricity) ? part.eccentricity : 0);
    case 'polygon': return Array.isArray(part.vertices) ? Math.abs(signedArea(convexHull(part.vertices))) : 0;
    default: return 0;
  }
}
function pos(v: number): number { return Number.isFinite(v) && v > 0 ? v : 0; }

export function partMass(part: PartGene): number {
  const d = Number.isFinite(part.density) && part.density > 0 ? part.density : 0;
  return d * partArea(part);
}

export function genomeMass(g: Genome): number {
  return g.parts.reduce((s, p) => s + partMass(p), 0);
}

export function transformPoint(pose: Pose, p: Vec2): Vec2 {
  const c = Math.cos(pose.angle), s = Math.sin(pose.angle);
  return { x: pose.x + c * p.x - s * p.y, y: pose.y + s * p.x + c * p.y };
}

/** Principal size label of a part (used for dimensions). */
export function partBoundingRadius(part: PartGene): number {
  const o = partOutline(part, { segments: 16 });
  return o.reduce((m, p) => Math.max(m, Math.hypot(p.x, p.y)), 0);
}

/** World (build-frame) anchor position of a joint end, when it is attached to a part. */
export function jointAnchorWorld(g: Genome, j: JointGene, end: 'a' | 'b', partIndex?: Map<string, PartGene>): Vec2 | null {
  const ref = end === 'a' ? j.a : j.b;
  const anchor = end === 'a' ? j.anchorA : j.anchorB;
  if (!ref || typeof ref !== 'object' || !('part' in ref)) return null;
  const part = partIndex ? partIndex.get(ref.part) : g.parts.find((p) => p.id === ref.part);
  if (!part) return null;
  return transformPoint(part, anchor);
}

// ───────────────────────────── triangulation ─────────────────────────────

function pointInTriangle(p: Vec2, a: Vec2, b: Vec2, c: Vec2, tol: number): boolean {
  return cross3(a, b, p) >= -tol && cross3(b, c, p) >= -tol && cross3(c, a, p) >= -tol;
}
function samePoint(p: Vec2, q: Vec2): boolean { return p.x === q.x && p.y === q.y; }

/**
 * Triangulate a simple CCW polygon with CW holes (holes strictly inside and
 * disjoint). Returns CCW triangles as indices into `[...outer, ...holes.flat()]`.
 */
export function triangulate(outer: readonly Vec2[], holes: readonly (readonly Vec2[])[] = []): number[] {
  const pts: Vec2[] = outer.slice();
  const holeStarts: number[] = [];
  for (const h of holes) { holeStarts.push(pts.length); pts.push(...h); }
  if (outer.length < 3) return [];
  let poly: number[] = outer.map((_, i) => i);
  const scale = pts.reduce((m, p) => Math.max(m, Math.abs(p.x), Math.abs(p.y)), 1e-9);
  const tol = 1e-14 * scale * scale;

  // Bridge holes, rightmost first.
  const order = holes.map((h, k) => ({ k, maxX: h.reduce((m, p) => Math.max(m, p.x), -Infinity) }))
    .filter((o) => holes[o.k].length >= 3)
    .sort((a, b) => b.maxX - a.maxX);
  for (const { k } of order) {
    const h = holes[k], base = holeStarts[k];
    let mi = 0;
    for (let i = 1; i < h.length; i++) if (h[i].x > h[mi].x || (h[i].x === h[mi].x && h[i].y < h[mi].y)) mi = i;
    const M = h[mi];
    const bridgePos = findBridge(pts, poly, M, tol);
    if (bridgePos < 0) continue;
    const holeIdx: number[] = [];
    for (let i = 0; i <= h.length; i++) holeIdx.push(base + ((mi + i) % h.length));
    poly = poly.slice(0, bridgePos + 1).concat(holeIdx, [poly[bridgePos]], poly.slice(bridgePos + 1));
  }

  // Ear clipping.
  const tris: number[] = [];
  let guard = 0;
  while (poly.length > 3 && guard++ < 100000) {
    const n = poly.length;
    let clipped = false;
    for (let i = 0; i < n; i++) {
      const ia = poly[(i + n - 1) % n], ib = poly[i], ic = poly[(i + 1) % n];
      const a = pts[ia], b = pts[ib], c = pts[ic];
      if (cross3(a, b, c) <= tol) continue;
      let ok = true;
      for (let j = 0; j < n; j++) {
        const p = pts[poly[j]];
        if (samePoint(p, a) || samePoint(p, b) || samePoint(p, c)) continue;
        if (pointInTriangle(p, a, b, c, tol)) { ok = false; break; }
      }
      if (!ok) continue;
      tris.push(ia, ib, ic);
      poly.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // Numerical fallback: clip the most convex vertex; drop degenerate spikes.
      let best = -1, bestCross = 0;
      for (let i = 0; i < n; i++) {
        const cr = cross3(pts[poly[(i + n - 1) % n]], pts[poly[i]], pts[poly[(i + 1) % n]]);
        if (cr > bestCross) { bestCross = cr; best = i; }
      }
      if (best < 0) break;
      tris.push(poly[(best + n - 1) % n], poly[best], poly[(best + 1) % n]);
      poly.splice(best, 1);
    }
  }
  if (poly.length === 3 && cross3(pts[poly[0]], pts[poly[1]], pts[poly[2]]) > tol) tris.push(poly[0], poly[1], poly[2]);
  return tris;
}

/** Eberly's visible-vertex search for hole bridging. Returns a position in `poly`. */
function findBridge(pts: Vec2[], poly: number[], M: Vec2, tol: number): number {
  let bestX = Infinity, edge = -1;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = pts[poly[i]], q = pts[poly[(i + 1) % n]];
    if ((p.y > M.y) === (q.y > M.y)) {
      // also accept an endpoint exactly on the ray
      if (p.y === M.y && p.x >= M.x && p.x < bestX) { bestX = p.x; edge = i; }
      continue;
    }
    const x = p.x + ((M.y - p.y) * (q.x - p.x)) / (q.y - p.y);
    if (x >= M.x && x < bestX) { bestX = x; edge = i; }
  }
  if (edge < 0) return -1;
  const ep = pts[poly[edge]], eq = pts[poly[(edge + 1) % n]];
  const I: Vec2 = { x: bestX, y: M.y };
  if (samePoint(ep, I)) return edge;
  if (samePoint(eq, I)) return (edge + 1) % n;
  let cand = ep.x > eq.x ? edge : (edge + 1) % n;
  const P = pts[poly[cand]];
  // Any vertex inside triangle (M, I, P) blocks visibility: choose the one with the smallest angle to the ray.
  const [ta, tb, tc] = cross3(M, I, P) > 0 ? [M, I, P] : [M, P, I];
  let bestAng = Infinity, bestDist = Infinity;
  for (let i = 0; i < n; i++) {
    const v = pts[poly[i]];
    if (i === cand || samePoint(v, P)) continue;
    if (v.x < M.x) continue;
    if (!pointInTriangle(v, ta, tb, tc, tol)) continue;
    const ang = Math.abs(Math.atan2(v.y - M.y, v.x - M.x));
    const d = Math.hypot(v.x - M.x, v.y - M.y);
    if (ang < bestAng - 1e-15 || (Math.abs(ang - bestAng) <= 1e-15 && d < bestDist)) { bestAng = ang; bestDist = d; cand = i; }
  }
  // A vertex may occur several times (earlier bridges): pick the occurrence whose interior sector contains M.
  const V = pts[poly[cand]];
  for (let k = 0; k < n; k++) {
    if (!samePoint(pts[poly[k]], V)) continue;
    const a = pts[poly[(k + n - 1) % n]], b = pts[poly[(k + 1) % n]];
    if (sectorContains(a, V, b, M)) return k;
  }
  return cand;
}

/** Is p inside the interior wedge at vertex v (prev a, next b) of a CCW polygon? */
function sectorContains(a: Vec2, v: Vec2, b: Vec2, p: Vec2): boolean {
  const left1 = cross3(a, v, p) > 0, left2 = cross3(v, b, p) > 0;
  return cross3(a, v, b) >= 0 ? left1 && left2 : left1 || left2;
}

// ───────────────────────────── extrusion ─────────────────────────────

export interface IndexedMesh {
  /** xyz triples */
  positions: number[];
  /** Triangles, CCW seen from outside. */
  indices: number[];
}
export interface ShadedMesh extends IndexedMesh {
  normals: number[];
}

/** Orient a profile: outer CCW, holes CW. */
export function orientProfile(outer: Vec2[], holes: Vec2[][]): { outer: Vec2[]; holes: Vec2[][] } {
  const o = signedArea(outer) < 0 ? outer.slice().reverse() : outer;
  const hs = holes.map((h) => (signedArea(h) > 0 ? h.slice().reverse() : h));
  return { outer: o, holes: hs };
}

/** Area of a profile (outer minus holes). */
export function profileArea(outer: readonly Vec2[], holes: readonly (readonly Vec2[])[] = []): number {
  return Math.abs(signedArea(outer)) - holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0);
}

/**
 * Watertight closed solid: shared vertices, every edge used by exactly two
 * triangles, outward-facing CCW winding. For STL and manifold tests.
 */
export function extrudeWatertight(outerIn: Vec2[], holesIn: Vec2[][], z0: number, z1: number): IndexedMesh {
  const { outer, holes } = orientProfile(outerIn, holesIn);
  const loops = [outer, ...holes];
  const flat = loops.flat();
  const N = flat.length;
  const positions: number[] = [];
  for (const p of flat) positions.push(p.x, p.y, z0);
  for (const p of flat) positions.push(p.x, p.y, z1);
  const indices: number[] = [];
  const tri = triangulate(outer, holes);
  for (let i = 0; i < tri.length; i += 3) {
    indices.push(N + tri[i], N + tri[i + 1], N + tri[i + 2]); // top (+z)
    indices.push(tri[i], tri[i + 2], tri[i + 1]); // bottom (−z)
  }
  let base = 0;
  for (const loop of loops) {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const bi = base + i, bj = base + ((i + 1) % n);
      indices.push(bi, bj, N + bj, bi, N + bj, N + bi);
    }
    base += n;
  }
  return { positions, indices };
}

/**
 * Extrusion for rendering: caps share vertices, side walls get per-edge
 * vertices with normals smoothed across shallow corners (curved outlines look round).
 */
export function extrudeShaded(outerIn: Vec2[], holesIn: Vec2[][], z0: number, z1: number, smoothAngleDeg = 25): ShadedMesh {
  const { outer, holes } = orientProfile(outerIn, holesIn);
  const loops = [outer, ...holes];
  const flat = loops.flat();
  const N = flat.length;
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  const tri = triangulate(outer, holes);
  for (const p of flat) { positions.push(p.x, p.y, z1); normals.push(0, 0, 1); }
  for (const p of flat) { positions.push(p.x, p.y, z0); normals.push(0, 0, -1); }
  for (let i = 0; i < tri.length; i += 3) {
    indices.push(tri[i], tri[i + 1], tri[i + 2]);
    indices.push(N + tri[i], N + tri[i + 2], N + tri[i + 1]);
  }
  const cosLim = Math.cos((smoothAngleDeg * Math.PI) / 180);
  for (const loop of loops) {
    const n = loop.length;
    const en: Vec2[] = [];
    for (let i = 0; i < n; i++) {
      const p = loop[i], q = loop[(i + 1) % n];
      const dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1;
      en.push({ x: dy / l, y: -dx / l });
    }
    const vn = (edge: number, vertexEnd: 0 | 1): Vec2 => {
      const other = vertexEnd === 0 ? (edge + n - 1) % n : (edge + 1) % n;
      const a = en[edge], b = en[other];
      if (a.x * b.x + a.y * b.y >= cosLim) {
        const sx = a.x + b.x, sy = a.y + b.y, l = Math.hypot(sx, sy) || 1;
        return { x: sx / l, y: sy / l };
      }
      return a;
    };
    for (let i = 0; i < n; i++) {
      const p = loop[i], q = loop[(i + 1) % n];
      const np = vn(i, 0), nq = vn(i, 1);
      const v0 = positions.length / 3;
      positions.push(p.x, p.y, z0, q.x, q.y, z0, q.x, q.y, z1, p.x, p.y, z1);
      normals.push(np.x, np.y, 0, nq.x, nq.y, 0, nq.x, nq.y, 0, np.x, np.y, 0);
      indices.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
    }
  }
  return { positions, normals, indices };
}

/** Signed volume of a closed triangle mesh (divergence theorem). */
export function meshVolume(m: IndexedMesh): number {
  let v = 0;
  const P = m.positions;
  for (let i = 0; i < m.indices.length; i += 3) {
    const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1])
      - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c])
      + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

/** Check that every undirected edge is used by exactly two triangles with opposite directions. */
export function manifoldReport(indices: readonly number[]): { ok: boolean; badEdges: number } {
  const dir = new Map<string, number>();
  for (let i = 0; i < indices.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = indices[i + e], b = indices[i + ((e + 1) % 3)];
      const k = a + ',' + b;
      dir.set(k, (dir.get(k) ?? 0) + 1);
    }
  }
  let bad = 0;
  for (const [k, c] of dir) {
    const [a, b] = k.split(',');
    if (c !== 1 || dir.get(b + ',' + a) !== 1) bad++;
  }
  return { ok: bad === 0, badEdges: bad };
}

export { EPS as GEOMETRY_EPS };
