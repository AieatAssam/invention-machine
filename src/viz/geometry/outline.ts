/**
 * Pure 2D outline construction for every ShapeSpec and PartKind.
 *
 * No Three.js, no DOM: the same outlines feed the WebGL extruder, the
 * Canvas2D schematic renderer, picking and the tests. Contours are flat
 * Float32Arrays [x0, y0, x1, y1, …] in the body's local frame, implicitly
 * closed. Orientation is not guaranteed (consumers normalise / use even-odd).
 */
import type { ShapeSpec, Vec2 } from '../../core';
import type { VizBody } from '../types';

export type Finish =
  | 'frame' | 'link' | 'hub' | 'rubber' | 'steel' | 'gear' | 'cam' | 'weight' | 'poly'
  | 'object' | 'terrain' | 'terrainEdge';

export interface OutlinePiece {
  finish: Finish;
  outer: Float32Array;
  holes: Float32Array[];
  /** Extrusion depth as a multiple of the body's nominal depth. */
  depth: number;
}

export interface BodyOutline {
  pieces: OutlinePiece[];
  /** Local-frame AABB [minX, minY, maxX, maxY]. */
  aabb: [number, number, number, number];
  /** Distance from the local origin to the farthest outline point. */
  radius: number;
  /** Characteristic size (used for bevels, label sizes). */
  size: number;
  /** Extra stroke-only polylines (local frame), e.g. index marks; flat pairs per polyline. */
  marks: Float32Array[];
}

const TAU = Math.PI * 2;

export function circleSegments(r: number): number {
  return Math.max(20, Math.min(96, Math.round(24 + r * 60)));
}

export function circle(cx: number, cy: number, r: number, n = circleSegments(r)): Float32Array {
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    out[i * 2] = cx + Math.cos(a) * r;
    out[i * 2 + 1] = cy + Math.sin(a) * r;
  }
  return out;
}

/** Rectangle centred at (cx,cy), rotated by `angle`, optional rounded corners. */
export function rect(cx: number, cy: number, w: number, h: number, angle = 0, corner = 0): Float32Array {
  const hw = w / 2, hh = h / 2;
  const c = Math.min(Math.max(corner, 0), hw * 0.999, hh * 0.999);
  const pts: number[] = [];
  if (c <= 1e-6) {
    pts.push(-hw, -hh, hw, -hh, hw, hh, -hw, hh);
  } else {
    const k = 4;
    const corners: [number, number, number][] = [
      [hw - c, -hh + c, -Math.PI / 2], [hw - c, hh - c, 0], [-hw + c, hh - c, Math.PI / 2], [-hw + c, -hh + c, Math.PI],
    ];
    for (const [x, y, a0] of corners) {
      for (let i = 0; i <= k; i++) {
        const a = a0 + (i / k) * (Math.PI / 2);
        pts.push(x + Math.cos(a) * c, y + Math.sin(a) * c);
      }
    }
  }
  return transform(new Float32Array(pts), cx, cy, angle);
}

/** Stadium (slot) along local x: overall length L, width t, rounded ends. */
export function stadium(cx: number, cy: number, L: number, t: number): Float32Array {
  const r = t / 2;
  const half = Math.max(L / 2 - r, 0);
  const n = Math.max(8, Math.round(circleSegments(r) / 2));
  const pts = new Float32Array((n + 1) * 4);
  let o = 0;
  for (let i = 0; i <= n; i++) { // right cap, -90° → 90°
    const a = -Math.PI / 2 + (i / n) * Math.PI;
    pts[o++] = cx + half + Math.cos(a) * r; pts[o++] = cy + Math.sin(a) * r;
  }
  for (let i = 0; i <= n; i++) { // left cap, 90° → 270°
    const a = Math.PI / 2 + (i / n) * Math.PI;
    pts[o++] = cx - half + Math.cos(a) * r; pts[o++] = cy + Math.sin(a) * r;
  }
  return pts;
}

export function transform(c: Float32Array, x: number, y: number, angle: number): Float32Array {
  if (x === 0 && y === 0 && angle === 0) return c;
  const cs = Math.cos(angle), sn = Math.sin(angle);
  for (let i = 0; i < c.length; i += 2) {
    const px = c[i], py = c[i + 1];
    c[i] = x + cs * px - sn * py;
    c[i + 1] = y + sn * px + cs * py;
  }
  return c;
}

/** Signed area (positive = CCW). */
export function signedArea(c: ArrayLike<number>): number {
  let a = 0;
  const n = c.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += c[i * 2] * c[j * 2 + 1] - c[j * 2] * c[i * 2 + 1];
  }
  return a / 2;
}

/** Andrew's monotone chain. Input flat pairs; output CCW hull. */
export function convexHull(flat: ArrayLike<number>): Float32Array {
  const n = flat.length / 2;
  const idx: number[] = [];
  for (let i = 0; i < n; i++) idx.push(i);
  idx.sort((a, b) => flat[a * 2] - flat[b * 2] || flat[a * 2 + 1] - flat[b * 2 + 1]);
  const cross = (o: number, a: number, b: number) =>
    (flat[a * 2] - flat[o * 2]) * (flat[b * 2 + 1] - flat[o * 2 + 1]) -
    (flat[a * 2 + 1] - flat[o * 2 + 1]) * (flat[b * 2] - flat[o * 2]);
  const lower: number[] = [];
  for (const p of idx) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: number[] = [];
  for (let k = idx.length - 1; k >= 0; k--) {
    const p = idx[k];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop(); lower.pop();
  const hull = lower.concat(upper);
  const out = new Float32Array(hull.length * 2);
  hull.forEach((p, i) => { out[i * 2] = flat[p * 2]; out[i * 2 + 1] = flat[p * 2 + 1]; });
  return out;
}

/** Annular sector (for wheel spoke windows). */
function annularSector(r0: number, r1: number, a0: number, a1: number, n = 10): Float32Array {
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * (i / n); pts.push(Math.cos(a) * r1, Math.sin(a) * r1); }
  for (let i = n; i >= 0; i--) { const a = a0 + (a1 - a0) * (i / n); pts.push(Math.cos(a) * r0, Math.sin(a) * r0); }
  return new Float32Array(pts);
}

/** Bore with a small keyway notch, so shaft rotation reads even on plain discs. */
function keyedBore(r: number): Float32Array {
  const n = 24, kw = r * 0.45, kd = r * 0.4;
  const pts: number[] = [];
  const half = Math.asin(Math.min(0.95, kw / 2 / r));
  for (let i = 0; i <= n; i++) {
    const a = half + (i / n) * (TAU - 2 * half);
    pts.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  pts.push(r + kd, -kw / 2, r + kd, kw / 2);
  return new Float32Array(pts);
}

// ───────────────────────────── gears ─────────────────────────────

const PRESSURE = (20 * Math.PI) / 180;
const inv = (a: number) => Math.tan(a) - a;

export function estimateTeeth(radius: number): number {
  return Math.max(8, Math.min(80, Math.round((2 * radius) / 0.025)));
}

/** Involute spur gear outline: pitch radius r, N teeth (module = 2r/N). */
export function gearProfile(r: number, teeth: number): Float32Array {
  const N = Math.max(6, Math.min(200, Math.round(teeth)));
  const m = (2 * r) / N;
  const ra = r + m;
  const rf = Math.max(r - 1.25 * m, r * 0.45);
  const rb = r * Math.cos(PRESSURE);
  const psiP = Math.PI / (2 * N) + inv(PRESSURE); // half tooth angle at the pitch circle + involute offset
  const rStart = Math.max(rf, rb);
  const K = 5;
  const halfAt = (rho: number) => {
    const a = Math.acos(Math.min(1, rb / Math.max(rho, rb)));
    return Math.max(psiP - inv(a), 0.08 * Math.PI / N);
  };
  const pts: number[] = [];
  for (let t = 0; t < N; t++) {
    const c = (t / N) * TAU;
    const hRoot = halfAt(rStart);
    // root (dedendum) point on the trailing side
    pts.push(Math.cos(c - hRoot) * rf, Math.sin(c - hRoot) * rf);
    for (let k = 0; k <= K; k++) { // trailing flank, root → tip
      const rho = rStart + ((ra - rStart) * k) / K;
      const h = halfAt(rho);
      pts.push(Math.cos(c - h) * rho, Math.sin(c - h) * rho);
    }
    for (let k = K; k >= 0; k--) { // leading flank, tip → root
      const rho = rStart + ((ra - rStart) * k) / K;
      const h = halfAt(rho);
      pts.push(Math.cos(c + h) * rho, Math.sin(c + h) * rho);
    }
    pts.push(Math.cos(c + hRoot) * rf, Math.sin(c + hRoot) * rf);
  }
  return new Float32Array(pts);
}

// ───────────────────────────── part kinds ─────────────────────────────

function piece(finish: Finish, outer: Float32Array, holes: Float32Array[] = [], depth = 1): OutlinePiece {
  return { finish, outer, holes, depth };
}

function beamPieces(L: number, t: number): OutlinePiece[] {
  const r = t / 2;
  const holeR = Math.max(t * 0.2, 0.004);
  const cx = Math.max(L / 2 - r, 0);
  const holes: Float32Array[] = [];
  if (L > t * 1.6) {
    holes.push(circle(-cx, 0, holeR, 20), circle(cx, 0, holeR, 20));
    if (L > t * 7) holes.push(stadium(0, 0, L - t * 3.4, t * 0.3));
  } else {
    holes.push(circle(0, 0, holeR, 20));
  }
  return [piece('link', stadium(0, 0, L, t), holes)];
}

function platePieces(w: number, h: number): OutlinePiece[] {
  const m = Math.min(w, h);
  const corner = m * 0.08;
  const holes: Float32Array[] = [];
  const inset = Math.min(m * 0.14, 0.05);
  const hr = Math.min(m * 0.04, 0.014);
  if (m > 0.06) {
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) holes.push(circle(sx * (w / 2 - inset), sy * (h / 2 - inset), hr, 16));
  }
  if (w > 0.35 && h > 0.18) {
    // lightening window, like a machined chassis plate
    holes.push(rect(0, 0, w - inset * 4, h - inset * 4, 0, m * 0.06));
  }
  return [piece('frame', rect(0, 0, w, h, 0, corner), holes)];
}

function wheelPieces(r: number): OutlinePiece[] {
  const N = Math.max(12, Math.min(48, Math.round(r * 60)));
  const treadDepth = r * 0.035;
  const pts: number[] = [];
  const sub = 4;
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < sub * 2; k++) {
      const a = ((i + k / (sub * 2)) / N) * TAU;
      const rr = k < sub ? r : r - treadDepth;
      pts.push(Math.cos(a) * rr, Math.sin(a) * rr);
    }
  }
  const rimR = r * 0.8;
  const tyre = piece('rubber', new Float32Array(pts), [circle(0, 0, rimR * 0.985)], 1.15);
  const spokes = 5;
  const windows: Float32Array[] = [];
  const sw = 0.36; // spoke half-gap (rad)
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * TAU + Math.PI / spokes;
    windows.push(annularSector(r * 0.3, r * 0.68, a - (Math.PI / spokes - sw / 2), a + (Math.PI / spokes - sw / 2)));
  }
  const rim = piece('hub', circle(0, 0, rimR), windows, 0.8);
  const hub = piece('steel', circle(0, 0, r * 0.2), [keyedBore(r * 0.06)], 1.35);
  return [tyre, rim, hub];
}

function gearPieces(r: number, teeth: number): OutlinePiece[] {
  const m = (2 * r) / Math.max(6, teeth);
  const rf = Math.max(r - 1.25 * m, r * 0.45);
  const holes: Float32Array[] = [circle(0, 0, r * 0.24)];
  if (rf > r * 0.55 && r > 0.06) {
    const n = 6, ringR = (rf + r * 0.3) / 2, hr = (rf - r * 0.3) * 0.32;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      holes.push(circle(Math.cos(a) * ringR, Math.sin(a) * ringR, hr, 18));
    }
  }
  const body = piece('gear', gearProfile(r, teeth), holes);
  const hub = piece('steel', circle(0, 0, r * 0.3), [keyedBore(r * 0.1)], 1.5);
  return [body, hub];
}

function camPieces(base: { r: number; x: number; y: number }, lobe: { r: number; x: number; y: number } | null): OutlinePiece[] {
  const pts: number[] = [];
  const add = (c: Float32Array) => { for (let i = 0; i < c.length; i++) pts.push(c[i]); };
  add(circle(base.x, base.y, base.r, 64));
  if (lobe) add(circle(lobe.x, lobe.y, lobe.r, 64));
  const hull = convexHull(pts);
  const bore = keyedBore(base.r * 0.18);
  transform(bore, base.x, base.y, 0);
  return [piece('cam', hull, [bore])];
}

function weightPieces(r: number): OutlinePiece[] {
  return [
    piece('weight', circle(0, 0, r), [circle(0, 0, r * 0.12)], 1.6),
    piece('steel', circle(0, 0, r * 0.32), [circle(0, 0, r * 0.12)], 2.0),
  ];
}

// ───────────────────────────── shapes ─────────────────────────────

/** Polyline / heightfield → points. */
export function terrainPoints(shape: ShapeSpec): Vec2[] {
  if (shape.type === 'polyline') return shape.points;
  if (shape.type === 'heightfield') return shape.heights.map((h, i) => ({ x: i * shape.spacing, y: h }));
  return [];
}

/**
 * How an open terrain chain is filled. `floorY`: x-monotonic ground chains are filled down to it (local frame);
 * `ceiling` (m): the chain is the underside of rock (a duct / tunnel ceiling with ground below it) and is drawn as a
 * band of this thickness ABOVE the chain, so the passage under it stays open.
 */
export interface TerrainFill { floorY?: number; ceiling?: number }

/** Ground strip for an open chain. x-monotonic chains become one solid fill to `floorY` (or a ceiling band, see TerrainFill); others become thick per-segment slabs. */
export function terrainStripPieces(points: Vec2[], fill?: number | TerrainFill): OutlinePiece[] {
  if (points.length < 2) return [];
  const f: TerrainFill = typeof fill === 'number' ? { floorY: fill } : fill ?? {};
  const floorY = f.floorY;
  let minY = Infinity, minX = Infinity, maxX = -Infinity;
  for (const p of points) { minY = Math.min(minY, p.y); minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); }
  const span = maxX - minX;
  const bottom = floorY ?? minY - Math.min(6, Math.max(0.6, span * 0.08));
  let increasing = true, decreasing = true;
  for (let i = 1; i < points.length; i++) {
    if (!(points[i].x > points[i - 1].x)) increasing = false;
    if (!(points[i].x < points[i - 1].x)) decreasing = false;
  }
  if ((increasing || decreasing) && f.ceiling && f.ceiling > 0) {
    const pts = increasing ? points : [...points].reverse();
    const flat: number[] = [];
    for (const p of pts) flat.push(p.x, p.y);
    for (let i = pts.length - 1; i >= 0; i--) flat.push(pts[i].x, pts[i].y + f.ceiling);
    return [piece('terrain', new Float32Array(flat))];
  }
  if (increasing || decreasing) {
    const pts = increasing ? points : [...points].reverse();
    const flat: number[] = [];
    for (const p of pts) flat.push(p.x, p.y);
    flat.push(pts[pts.length - 1].x, Math.min(bottom, minY - 0.05), pts[0].x, Math.min(bottom, minY - 0.05));
    return [piece('terrain', new Float32Array(flat))];
  }
  const T = Math.max(0.05, Math.min(0.25, span * 0.01));
  const out: OutlinePiece[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    // slab hangs on the right-hand side of the walking direction
    const nx = dy / len * T, ny = -dx / len * T;
    out.push(piece('terrain', new Float32Array([a.x, a.y, b.x, b.y, b.x + nx, b.y + ny, a.x + nx, a.y + ny])));
  }
  return out;
}

/** Generic outline for a collision shape (objects, terrain, unknown parts). */
export function shapePieces(shape: ShapeSpec, finish: Finish, floorY?: number | TerrainFill): OutlinePiece[] {
  switch (shape.type) {
    case 'box': {
      const o = shape.offset;
      const m = Math.min(shape.width, shape.height);
      return [piece(finish, rect(o?.x ?? 0, o?.y ?? 0, shape.width, shape.height, o?.angle ?? 0, finish === 'terrain' ? 0 : m * 0.04))];
    }
    case 'circle': {
      const o = shape.offset;
      return [piece(finish, circle(o?.x ?? 0, o?.y ?? 0, shape.radius))];
    }
    case 'polygon': {
      if (shape.vertices.length < 3) return [];
      const flat = new Float32Array(shape.vertices.length * 2);
      shape.vertices.forEach((v, i) => { flat[i * 2] = v.x; flat[i * 2 + 1] = v.y; });
      return [piece(finish, flat)];
    }
    case 'polyline':
    case 'heightfield':
      return terrainStripPieces(terrainPoints(shape), floorY);
  }
}

function circlesOf(shapes: ShapeSpec[]) {
  return shapes.filter((s): s is Extract<ShapeSpec, { type: 'circle' }> => s.type === 'circle')
    .map((s) => ({ r: s.radius, x: s.offset?.x ?? 0, y: s.offset?.y ?? 0 }));
}

/** Pieces for a scene body, using its part kind when present. */
export function bodyPieces(body: VizBody, floorY?: number | TerrainFill): OutlinePiece[] {
  const shapes = body.shapes ?? [];
  const s0 = shapes[0];
  if (body.source === 'machine' && body.partKind && s0) {
    switch (body.partKind) {
      case 'beam':
        if (s0.type === 'box') return offsetPieces(beamPieces(s0.width, s0.height), s0.offset);
        break;
      case 'plate':
        if (s0.type === 'box') return offsetPieces(platePieces(s0.width, s0.height), s0.offset);
        break;
      case 'wheel':
        if (s0.type === 'circle') return offsetPieces(wheelPieces(s0.radius), s0.offset);
        break;
      case 'gear':
        if (s0.type === 'circle') return offsetPieces(gearPieces(s0.radius, body.teeth ?? estimateTeeth(s0.radius)), s0.offset);
        break;
      case 'weight':
        if (s0.type === 'circle') return offsetPieces(weightPieces(s0.radius), s0.offset);
        break;
      case 'cam': {
        const cs = circlesOf(shapes);
        if (cs.length) {
          cs.sort((a, b) => b.r - a.r);
          // base circle = the one nearest the origin
          const byDist = [...cs].sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
          const base = byDist[0];
          const lobe = byDist.find((c) => c !== base) ?? null;
          return camPieces(base, lobe);
        }
        break;
      }
      case 'polygon':
        if (s0.type === 'polygon') return shapePieces(s0, 'poly');
        break;
    }
  }
  const finish: Finish = body.source === 'terrain' ? 'terrain' : body.source === 'object' ? 'object' : 'poly';
  const out: OutlinePiece[] = [];
  for (const s of shapes) out.push(...shapePieces(s, finish, floorY));
  return out;
}

function offsetPieces(pieces: OutlinePiece[], off?: { x: number; y: number; angle?: number }): OutlinePiece[] {
  if (!off || (off.x === 0 && off.y === 0 && !off.angle)) return pieces;
  for (const p of pieces) {
    transform(p.outer, off.x, off.y, off.angle ?? 0);
    for (const h of p.holes) transform(h, off.x, off.y, off.angle ?? 0);
  }
  return pieces;
}

export function bodyOutline(body: VizBody, floorY?: number | TerrainFill): BodyOutline {
  const pieces = bodyPieces(body, floorY);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, radius = 0;
  for (const p of pieces) {
    const c = p.outer;
    for (let i = 0; i < c.length; i += 2) {
      const x = c[i], y = c[i + 1];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      const d = Math.hypot(x, y); if (d > radius) radius = d;
    }
  }
  if (!pieces.length) { minX = minY = -0.01; maxX = maxY = 0.01; radius = 0.01; }
  const marks: Float32Array[] = [];
  const kind = body.partKind;
  const s0 = body.shapes[0];
  if (body.source === 'machine' && s0?.type === 'circle' && (kind === 'wheel' || kind === 'weight')) {
    // radial index mark — makes rotation unambiguous in the schematic
    const ox = s0.offset?.x ?? 0, oy = s0.offset?.y ?? 0;
    marks.push(new Float32Array([ox + s0.radius * 0.25, oy, ox + s0.radius * (kind === 'wheel' ? 0.78 : 0.9), oy]));
  }
  const size = Math.max(1e-3, Math.min(maxX - minX, maxY - minY));
  return { pieces, aabb: [minX, minY, maxX, maxY], radius, size, marks };
}

/** Area of a body's collider set (for sceneFromGenome masses). */
export function shapeArea(shape: ShapeSpec): number {
  switch (shape.type) {
    case 'box': return shape.width * shape.height;
    case 'circle': return Math.PI * shape.radius * shape.radius;
    case 'polygon': {
      const flat: number[] = [];
      for (const v of shape.vertices) flat.push(v.x, v.y);
      return Math.abs(signedArea(flat));
    }
    default: return 0;
  }
}

/** Point-in-polygon (even-odd over outer + holes). */
export function pointInPiece(p: OutlinePiece, x: number, y: number): boolean {
  if (!pointInContour(p.outer, x, y)) return false;
  for (const h of p.holes) if (pointInContour(h, x, y)) return false;
  return true;
}
export function pointInContour(c: ArrayLike<number>, x: number, y: number): boolean {
  let inside = false;
  const n = c.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = c[i * 2], yi = c[i * 2 + 1], xj = c[j * 2], yj = c[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ───────────────────────────── terrain plan ─────────────────────────────

export interface TerrainPlanEntry extends TerrainFill {
  /** Draw order / depth rank among terrain bodies: 0 = walkable ground in front, higher = further back. */
  rank: number;
}

/**
 * Scene-level terrain layout (world poses known): a common floor for ground fills (in each body's LOCAL frame),
 * and which x-monotonic chains are CEILINGS — another chain runs below them within a few metres over most of their
 * span (ducts, tunnels, alcove roofs). Ceilings are drawn as a band above the chain instead of a fill down to the
 * floor, which used to bury the passage under one solid, coplanar slab (z-fighting with the ground fill).
 * Pure and deterministic; poses default to the identity.
 */
export function terrainPlan(
  bodies: readonly { index: number; source: string; shapes: ShapeSpec[] }[],
  poseOf: (index: number) => { x: number; y: number; angle: number } | null = () => null,
): Map<number, TerrainPlanEntry> {
  type Chain = { i: number; pts: Vec2[]; minX: number; maxX: number; mono: boolean };
  const chains: Chain[] = [];
  let tMin = Infinity, tMinX = Infinity, tMaxX = -Infinity;
  const world = (i: number, p: Vec2): Vec2 => {
    const q = poseOf(i);
    if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y)) return p;
    const c = Math.cos(q.angle || 0), s = Math.sin(q.angle || 0);
    return { x: q.x + c * p.x - s * p.y, y: q.y + s * p.x + c * p.y };
  };
  for (const b of bodies) {
    if (b.source !== 'terrain') continue;
    for (const sh of b.shapes) {
      const pts = terrainPoints(sh).map((p) => world(b.index, p));
      if (pts.length < 2) continue;
      let inc = true, dec = true, minX = Infinity, maxX = -Infinity;
      for (let k = 0; k < pts.length; k++) {
        const p = pts[k];
        tMin = Math.min(tMin, p.y); tMinX = Math.min(tMinX, p.x); tMaxX = Math.max(tMaxX, p.x);
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        if (k && !(p.x > pts[k - 1].x)) inc = false;
        if (k && !(p.x < pts[k - 1].x)) dec = false;
      }
      chains.push({ i: b.index, pts: inc ? pts : dec ? [...pts].reverse() : pts, minX, maxX, mono: inc || dec });
    }
  }
  const yAt = (c: Chain, x: number): number | null => {
    if (!c.mono || x < c.minX || x > c.maxX) return null;
    const P = c.pts;
    for (let k = 1; k < P.length; k++) if (x <= P[k].x) { const t = (x - P[k - 1].x) / Math.max(1e-9, P[k].x - P[k - 1].x); return P[k - 1].y + t * (P[k].y - P[k - 1].y); }
    return P[P.length - 1].y;
  };
  const floorW = Number.isFinite(tMin) ? tMin - Math.min(6, Math.max(0.6, (tMaxX - tMinX) * 0.05)) : undefined;
  const ceilingOf = new Map<number, number>();
  for (const c of chains) {
    if (!c.mono || c.maxX - c.minX < 1e-6) continue;
    const N = 24;
    let hits = 0, gapSum = 0;
    for (let k = 0; k <= N; k++) {
      const x = c.minX + ((c.maxX - c.minX) * k) / N, y = yAt(c, x)!;
      let best = Infinity;
      for (const o of chains) {
        if (o === c) continue;
        const yo = yAt(o, x);
        if (yo !== null && yo < y - 0.02 && y - yo < best) best = y - yo;
      }
      if (best <= 4) { hits++; gapSum += best; }
    }
    if (hits >= 0.6 * (N + 1)) ceilingOf.set(c.i, Math.min(1, Math.max(0.15, (gapSum / hits) * 0.6)));
  }
  const out = new Map<number, TerrainPlanEntry>();
  let rank = 0;
  // walkable chains first (front), then solids, then ceilings (cut away to the back)
  const order = bodies.filter((b) => b.source === 'terrain').map((b) => {
    const isChain = chains.some((c) => c.i === b.index);
    return { b, key: ceilingOf.has(b.index) ? 2 : isChain ? 0 : 1 };
  }).sort((a, b) => a.key - b.key || a.b.index - b.b.index);
  for (const { b } of order) {
    const q = poseOf(b.index);
    // floor in the body's local frame (vertical offset only: terrain chains are not rotated in practice)
    const floorY = floorW === undefined ? undefined : floorW - (q && Number.isFinite(q.y) ? q.y : 0);
    out.set(b.index, { floorY, ceiling: ceilingOf.get(b.index), rank: rank++ });
  }
  return out;
}
