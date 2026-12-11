/**
 * Canvas2D schematic renderer — the dependency-free drawing core behind
 * Canvas2DViewport (WebGL fallback), MiniViewport (many live previews) and
 * 2D thumbnails. Uses only the basic CanvasRenderingContext2D path API (no
 * Path2D) so it runs against any 2D context, including test mocks and
 * OffscreenCanvas in workers.
 */
import type { Frame, SceneDescription } from '../../core';
import { bodyOutline, terrainPlan, type BodyOutline } from '../geometry/outline';
import { localToWorld, machineCom } from '../frameMath';
import { ACCENT, ENV, FINISH, FONT_MONO, REGION_COLOR, logScale, heatColor } from '../palette';
import type { OverlayOptions, VizBody, VizJoint } from '../types';

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface View2D {
  /** World point at the canvas centre. */
  cx: number; cy: number;
  /** CSS pixels per metre. */
  scale: number;
  /** CSS pixel size of the drawing area. */
  width: number; height: number;
  /** Device pixel ratio of the backing store. */
  dpr: number;
}

export interface SchematicOptions extends Partial<OverlayOptions> {
  /** 'mini' drops labels, ticks and fine detail. */
  detail?: 'mini' | 'full';
  background?: boolean;
  selectedBody?: number;
  selectedJoint?: number;
}

interface Prepared {
  outlines: BodyOutline[];
  /** Draw order: terrain, then objects/machine by layer. */
  order: number[];
  forceRef: number;
  sizeRef: number;
  /** Terrain outlines re-planned with world poses (ceilings, common floor) at the first drawn frame. */
  terrainPlanned: boolean;
  /** More than one machine layer in use: draw layer cues (back layers darker, halo where parts cross). */
  multiLayer: boolean;
}

const prepCache = new WeakMap<SceneDescription, Prepared>();

export function prepareScene(scene: SceneDescription): Prepared {
  let p = prepCache.get(scene);
  if (p) return p;
  const outlines = scene.bodies.map((b) => bodyOutline(b as VizBody));
  const order = scene.bodies.map((_, i) => i).sort((a, b) => rank(scene.bodies[a]) - rank(scene.bodies[b]));
  let total = 0, sizes: number[] = [];
  for (const b of scene.bodies) if (b.dynamic) total += b.mass;
  scene.bodies.forEach((b, i) => { if (b.source === 'machine') sizes.push(outlines[i].radius); });
  sizes.sort((a, b) => a - b);
  const sizeRef = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0.3;
  const layers = new Set(scene.bodies.filter((b) => b.source === 'machine').map((b) => b.layer));
  p = { outlines, order, forceRef: Math.max(1, total * 9.81 * 0.1), sizeRef, terrainPlanned: false, multiLayer: layers.size > 1 };
  prepCache.set(scene, p);
  return p;
}

function rank(b: { source: string; layer: number; passThrough?: boolean }): number {
  // pass-through scenery sits behind every machine layer
  return b.source === 'terrain' ? -10 : b.source === 'object' ? (b.passThrough ? -5 : b.layer - 0.5) : b.layer;
}

/** Re-plan terrain outlines (ceilings drawn as bands, fills to a common floor) once world poses are known. */
function planTerrain(scene: SceneDescription, prep: Prepared, T: ArrayLike<number>): void {
  prep.terrainPlanned = true;
  const plan = terrainPlan(scene.bodies, (i) => {
    const x = T[i * 3], y = T[i * 3 + 1], a = T[i * 3 + 2];
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y, angle: Number.isFinite(a) ? a : 0 } : null;
  });
  for (const [i, e] of plan) prep.outlines[i] = bodyOutline(scene.bodies[i] as VizBody, e);
}

/** Content bounds [minX, minY, maxX, maxY] for fitting a view. */
export function contentBounds(scene: SceneDescription, frame: Frame | null, which: 'machine' | 'scene' = 'scene'): [number, number, number, number] {
  const prep = prepareScene(scene);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x: number, y: number, r: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r); minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
  };
  const hasMachine = scene.bodies.some((b) => b.source === 'machine');
  for (const b of scene.bodies) {
    if (b.source === 'terrain') {
      // no machine yet: frame named terrain features (a duct, an alcove) too; a tall wall adds ≤ 2 m of height
      if (hasMachine || which !== 'scene' || !b.label) continue;
      const x = frame ? frame.transforms[b.index * 3] : 0, y = frame ? frame.transforms[b.index * 3 + 1] : 0, bb = prep.outlines[b.index].aabb;
      add(x + bb[0], y + bb[1], 0); add(x + bb[2], y + Math.min(bb[3], bb[1] + 2), 0);
      continue;
    }
    if (which === 'machine' && b.source !== 'machine') continue;
    const x = frame ? frame.transforms[b.index * 3] : 0, y = frame ? frame.transforms[b.index * 3 + 1] : 0;
    add(x, y, prep.outlines[b.index].radius);
  }
  if (which === 'scene') {
    for (const r of scene.regions ?? []) {
      const ext = r.shape.type === 'box' ? Math.hypot(r.shape.width, r.shape.height) / 2 : r.shape.radius;
      if (!r.attachedTo) add(r.pose.x, r.pose.y, ext);
    }
    for (const m of scene.mounts ?? []) add(m.x, m.y, 0.05);
  }
  if (!Number.isFinite(minX)) {
    const b = scene.bounds;
    return [b.min.x, b.min.y, b.max.x, b.max.y];
  }
  return [minX, minY, maxX, maxY];
}

export function fitView(bounds: [number, number, number, number], width: number, height: number, dpr: number, margin = 0.12, view?: View2D): View2D {
  const w = Math.max(1e-3, bounds[2] - bounds[0]), h = Math.max(1e-3, bounds[3] - bounds[1]);
  const scale = Math.min((width * (1 - 2 * margin)) / w, (height * (1 - 2 * margin)) / h);
  const v = view ?? { cx: 0, cy: 0, scale: 1, width, height, dpr };
  v.cx = (bounds[0] + bounds[2]) / 2; v.cy = (bounds[1] + bounds[3]) / 2;
  v.scale = Number.isFinite(scale) && scale > 0 ? scale : 100;
  v.width = width; v.height = height; v.dpr = dpr;
  return v;
}

/** Trail ring-buffer for COM traces (allocation-free after construction). */
export class Trail {
  readonly data: Float32Array;
  count = 0;
  constructor(readonly capacity = 240) { this.data = new Float32Array(capacity * 2); }
  push(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (this.count > 0) {
      const lx = this.data[(this.count - 1) * 2], ly = this.data[(this.count - 1) * 2 + 1];
      if (Math.abs(lx - x) + Math.abs(ly - y) < 1e-4) return;
    }
    if (this.count === this.capacity) { this.data.copyWithin(0, 2); this.count--; }
    this.data[this.count * 2] = x; this.data[this.count * 2 + 1] = y; this.count++;
  }
  clear(): void { this.count = 0; }
}

const tmpA = { x: 0, y: 0 }, tmpB = { x: 0, y: 0 }, tmpC = { x: 0, y: 0 };
const heat = { r: 0, g: 0, b: 0 };

function trace(ctx: Ctx2D, c: Float32Array): void {
  ctx.moveTo(c[0], c[1]);
  for (let i = 2; i < c.length; i += 2) ctx.lineTo(c[i], c[i + 1]);
  ctx.closePath();
}

function worldTransform(ctx: Ctx2D, v: View2D): void {
  const k = v.dpr * v.scale;
  ctx.setTransform(k, 0, 0, -k, v.dpr * (v.width / 2 - v.cx * v.scale), v.dpr * (v.height / 2 + v.cy * v.scale));
}

export function worldToScreen(v: View2D, x: number, y: number, out: { x: number; y: number }): void {
  out.x = v.width / 2 + (x - v.cx) * v.scale;
  out.y = v.height / 2 - (y - v.cy) * v.scale;
}
export function screenToWorld(v: View2D, sx: number, sy: number, out: { x: number; y: number }): void {
  out.x = v.cx + (sx - v.width / 2) / v.scale;
  out.y = v.cy - (sy - v.height / 2) / v.scale;
}

function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

/**
 * Draw one complete schematic image of `frame` into `ctx` using `view`.
 * `trail` (optional) is drawn as the COM trace.
 */
export function drawSchematic(ctx: Ctx2D, scene: SceneDescription, frame: Frame, view: View2D, opts: SchematicOptions = {}, trail?: Trail | null): void {
  const prep = prepareScene(scene);
  const full = opts.detail !== 'mini';
  const px = 1 / view.scale; // one CSS pixel in metres
  const T = frame.transforms;
  if (!prep.terrainPlanned) planTerrain(scene, prep, T);

  // background
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  if (opts.background !== false) {
    ctx.fillStyle = ENV.background;
    ctx.fillRect(0, 0, view.width, view.height);
  }

  // grid
  if (opts.grid !== false) drawGrid(ctx, view, full);

  worldTransform(ctx, view);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // regions
  if (opts.regions !== false) {
    for (const r of scene.regions ?? []) {
      const col = REGION_COLOR[r.role] ?? REGION_COLOR.info;
      let x = r.pose.x, y = r.pose.y, a = r.pose.angle ?? 0;
      if (r.attachedTo) {
        const host = scene.bodies.find((b) => b.id === r.attachedTo);
        if (host) { localToWorld(T, host.index, x, y, tmpA); x = tmpA.x; y = tmpA.y; a += T[host.index * 3 + 2]; }
      }
      ctx.save();
      ctx.transform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), x, y);
      ctx.beginPath();
      if (r.shape.type === 'box') ctx.rect(-r.shape.width / 2, -r.shape.height / 2, r.shape.width, r.shape.height);
      else ctx.arc(0, 0, r.shape.radius, 0, Math.PI * 2);
      ctx.globalAlpha = r.role === 'forbidden' ? 0.14 : 0.1;
      ctx.fillStyle = col; ctx.fill();
      ctx.globalAlpha = 0.85;
      ctx.setLineDash(r.role === 'forbidden' ? [] : [6 * px, 4 * px]);
      ctx.lineWidth = 1.2 * px; ctx.strokeStyle = col; ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  }

  // bodies
  const heatMode = opts.heat ?? 'none';
  const stress = heatMode === 'stress' ? bodyStress(scene, frame) : null;
  for (const i of prep.order) {
    const b = scene.bodies[i] as VizBody;
    const o = prep.outlines[i];
    const x = T[i * 3], y = T[i * 3 + 1], a = T[i * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    ctx.save();
    ctx.transform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), x, y);
    let heatFill: string | null = null;
    if (b.source === 'machine' && heatMode !== 'none') {
      let t = 0;
      if (heatMode === 'speed') {
        const vx = frame.velocities[i * 3] ?? 0, vy = frame.velocities[i * 3 + 1] ?? 0, w = frame.velocities[i * 3 + 2] ?? 0;
        t = Math.min(1, (Math.hypot(vx, vy) + Math.abs(w) * o.radius) / 5);
      } else if (stress) t = Math.min(1, logScale(stress[i], prep.forceRef) / 2);
      heatColor(t, heat);
      heatFill = `rgb(${(heat.r * 200) | 0},${(heat.g * 200) | 0},${(heat.b * 200) | 0})`;
    }
    const ghost = b.source === 'object' && !!b.passThrough;
    const layerCue = full && prep.multiLayer && b.source === 'machine';
    if (ghost) ctx.globalAlpha = 0.32;
    for (const p of o.pieces) {
      const st = FINISH[p.finish];
      ctx.beginPath();
      trace(ctx, p.outer);
      if (full || p.holes.length < 4) for (const h of p.holes) trace(ctx, h);
      if (layerCue) {
        // a thin background-coloured halo: where a part crosses one on a lower layer it reads as "over", not "in"
        ctx.lineWidth = 3.2 * px; ctx.strokeStyle = ENV.background; ctx.stroke();
      }
      ctx.fillStyle = heatFill ?? (b.color && b.source !== 'machine' ? b.color : st.fill);
      ctx.fill('evenodd');
      if (layerCue && b.layer < 3) {
        // back layers are drawn darker (as in the 3D view, where they sit further away)
        ctx.globalAlpha = 0.09 * (3 - Math.max(0, b.layer));
        ctx.fillStyle = ENV.background; ctx.fill('evenodd');
        ctx.globalAlpha = 1;
      }
      if (b.source === 'terrain') {
        ctx.lineWidth = 1.5 * px; ctx.strokeStyle = ENV.terrainEdge;
      } else {
        ctx.lineWidth = (opts.selectedBody === i ? 2.2 : 1) * px;
        ctx.strokeStyle = opts.selectedBody === i ? ACCENT.cyan : st.stroke;
      }
      if (ghost) ctx.setLineDash([5 * px, 4 * px]);
      ctx.stroke();
      if (ghost) ctx.setLineDash([]);
    }
    if (ghost) ctx.globalAlpha = 1;
    if (o.marks.length) {
      ctx.beginPath();
      for (const m of o.marks) { ctx.moveTo(m[0], m[1]); for (let k = 2; k < m.length; k += 2) ctx.lineTo(m[k], m[k + 1]); }
      ctx.lineWidth = 1.6 * px; ctx.strokeStyle = ACCENT.white; ctx.stroke();
    }
    ctx.restore();
  }

  // joints
  if (opts.joints !== false) drawJoints(ctx, scene, frame, px, opts, full, prep);

  // mounts
  if (opts.mounts !== false) {
    for (const m of scene.mounts ?? []) {
      const s = 7 * px;
      ctx.beginPath();
      ctx.moveTo(m.x, m.y); ctx.lineTo(m.x - s, m.y - s * 1.4); ctx.lineTo(m.x + s, m.y - s * 1.4); ctx.closePath();
      ctx.fillStyle = '#2a333b'; ctx.fill();
      ctx.lineWidth = 1 * px; ctx.strokeStyle = '#9fb2c2'; ctx.stroke();
      ctx.beginPath();
      for (let k = -2; k <= 2; k++) { ctx.moveTo(m.x + k * s * 0.5, m.y - s * 1.4); ctx.lineTo(m.x + k * s * 0.5 - s * 0.4, m.y - s * 1.9); }
      ctx.stroke();
    }
  }

  // trail + COM
  if (opts.trails !== false) {
    if (trail && trail.count > 1) {
      ctx.beginPath();
      ctx.moveTo(trail.data[0], trail.data[1]);
      for (let k = 1; k < trail.count; k++) ctx.lineTo(trail.data[k * 2], trail.data[k * 2 + 1]);
      ctx.lineWidth = 1.2 * px; ctx.strokeStyle = ACCENT.cyan; ctx.globalAlpha = 0.6; ctx.stroke(); ctx.globalAlpha = 1;
    }
    if (machineCom(scene, T, tmpC) > 0) drawCom(ctx, tmpC.x, tmpC.y, (full ? 6 : 4) * px);
  }

  // velocities
  if (opts.velocities) {
    ctx.strokeStyle = ACCENT.cyan; ctx.fillStyle = ACCENT.cyan; ctx.lineWidth = 1.4 * px;
    const k = Math.max(prep.sizeRef, 0.1) * 0.6;
    for (const b of scene.bodies) {
      if (!b.dynamic) continue;
      const i = b.index;
      const vx = frame.velocities[i * 3] ?? 0, vy = frame.velocities[i * 3 + 1] ?? 0;
      const sp = Math.hypot(vx, vy);
      if (sp < 1e-3) continue;
      arrow(ctx, T[i * 3], T[i * 3 + 1], vx * k, vy * k, px * 6);
    }
  }

  // contacts
  if (opts.contacts !== false) {
    const C = frame.contacts;
    ctx.strokeStyle = ACCENT.white; ctx.fillStyle = ACCENT.white; ctx.lineWidth = 1.2 * px;
    const len = Math.max(prep.sizeRef, 0.1) * 0.8;
    for (let k = 0; k + 4 < C.length; k += 5) {
      const s = logScale(C[k + 4], prep.forceRef) * len;
      ctx.beginPath(); ctx.arc(C[k], C[k + 1], 2 * px, 0, Math.PI * 2); ctx.fill();
      if (s > 2 * px) arrow(ctx, C[k], C[k + 1], C[k + 2] * s, C[k + 3] * s, px * 5);
    }
  }

  // labels
  if (full && opts.labels !== false) {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.font = `10px ${FONT_MONO}`;
    ctx.textBaseline = 'bottom';
    for (const r of scene.regions ?? []) {
      if (r.attachedTo) continue;
      const ext = r.shape.type === 'box' ? r.shape.height / 2 : r.shape.radius;
      const ox = r.shape.type === 'box' ? -r.shape.width / 2 : -r.shape.radius;
      worldToScreen(view, r.pose.x + ox, r.pose.y + ext, tmpA);
      ctx.fillStyle = REGION_COLOR[r.role] ?? REGION_COLOR.info;
      ctx.fillText(`${(r.label ?? r.id).toUpperCase()}`, tmpA.x + 3, tmpA.y - 3);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function drawGrid(ctx: Ctx2D, v: View2D, full: boolean): void {
  const wMin = v.cx - v.width / 2 / v.scale, wMax = v.cx + v.width / 2 / v.scale;
  const hMin = v.cy - v.height / 2 / v.scale, hMax = v.cy + v.height / 2 / v.scale;
  const major = niceStep(80 / v.scale);
  const minor = major / 5;
  const sx = (x: number) => v.width / 2 + (x - v.cx) * v.scale;
  const sy = (y: number) => v.height / 2 - (y - v.cy) * v.scale;
  ctx.lineWidth = 1;
  if (full || minor * v.scale > 6) {
    ctx.beginPath();
    for (let x = Math.ceil(wMin / minor) * minor; x <= wMax; x += minor) { const X = Math.round(sx(x)) + 0.5; ctx.moveTo(X, 0); ctx.lineTo(X, v.height); }
    for (let y = Math.ceil(hMin / minor) * minor; y <= hMax; y += minor) { const Y = Math.round(sy(y)) + 0.5; ctx.moveTo(0, Y); ctx.lineTo(v.width, Y); }
    ctx.strokeStyle = ENV.gridMinor; ctx.stroke();
  }
  ctx.beginPath();
  for (let x = Math.ceil(wMin / major) * major; x <= wMax; x += major) { const X = Math.round(sx(x)) + 0.5; ctx.moveTo(X, 0); ctx.lineTo(X, v.height); }
  for (let y = Math.ceil(hMin / major) * major; y <= hMax; y += major) { const Y = Math.round(sy(y)) + 0.5; ctx.moveTo(0, Y); ctx.lineTo(v.width, Y); }
  ctx.strokeStyle = ENV.gridMajor; ctx.stroke();
  if (full) {
    ctx.font = `9px ${FONT_MONO}`;
    ctx.fillStyle = ENV.tickText;
    ctx.textBaseline = 'bottom';
    const dec = major < 1 ? Math.min(3, Math.ceil(-Math.log10(major))) : 0;
    for (let x = Math.ceil(wMin / major) * major; x <= wMax; x += major) ctx.fillText(`${x.toFixed(dec)} m`, sx(x) + 3, v.height - 3);
    for (let y = Math.ceil(hMin / major) * major; y <= hMax; y += major) ctx.fillText(`${y.toFixed(dec)}`, 3, sy(y) - 2);
  }
}

function arrow(ctx: Ctx2D, x: number, y: number, dx: number, dy: number, head: number): void {
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return;
  const ux = dx / len, uy = dy / len;
  const h = Math.min(head, len * 0.5);
  ctx.beginPath();
  ctx.moveTo(x, y); ctx.lineTo(x + dx - ux * h * 0.8, y + dy - uy * h * 0.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + dx, y + dy);
  ctx.lineTo(x + dx - ux * h - uy * h * 0.45, y + dy - uy * h + ux * h * 0.45);
  ctx.lineTo(x + dx - ux * h + uy * h * 0.45, y + dy - uy * h - ux * h * 0.45);
  ctx.closePath(); ctx.fill();
}

function drawCom(ctx: Ctx2D, x: number, y: number, r: number): void {
  // classic quartered centre-of-mass symbol
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = '#0a0d10'; ctx.fill();
  ctx.fillStyle = ACCENT.cyan;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, 0, Math.PI / 2); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, Math.PI, Math.PI * 1.5); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.lineWidth = r * 0.18; ctx.strokeStyle = ACCENT.cyan; ctx.stroke();
}

/** Per-body stress proxy: largest reaction force of any attached joint. */
export function bodyStress(scene: SceneDescription, frame: Frame, out?: Float32Array): Float32Array {
  const s = out ?? new Float32Array(scene.bodies.length);
  s.fill(0);
  const J = frame.jointState;
  for (const j of scene.joints) {
    const f = Math.abs(J[j.index * 4] ?? 0);
    if (j.bodyA >= 0 && f > s[j.bodyA]) s[j.bodyA] = f;
    if (j.bodyB >= 0 && f > s[j.bodyB]) s[j.bodyB] = f;
  }
  return s;
}

function drawJoints(ctx: Ctx2D, scene: SceneDescription, frame: Frame, px: number, opts: SchematicOptions, full: boolean, prep: Prepared): void {
  const T = frame.transforms, J = frame.jointState;
  const r = (full ? 3.2 : 1.8) * px;
  for (const sj of scene.joints) {
    const j = sj as VizJoint;
    localToWorld(T, j.bodyA, j.anchorA.x, j.anchorA.y, tmpA);
    localToWorld(T, j.bodyB, j.anchorB.x, j.anchorB.y, tmpB);
    const broken = (J[j.index * 4 + 3] ?? 0) > 0.5;
    const sel = opts.selectedJoint === j.index;
    if (broken) {
      ctx.strokeStyle = ACCENT.red; ctx.lineWidth = 1.6 * px;
      for (const p of [tmpA, tmpB]) {
        ctx.beginPath(); ctx.moveTo(p.x - r, p.y - r); ctx.lineTo(p.x + r, p.y + r); ctx.moveTo(p.x - r, p.y + r); ctx.lineTo(p.x + r, p.y - r); ctx.stroke();
      }
      continue;
    }
    switch (j.kind) {
      case 'spring': {
        const dx = tmpB.x - tmpA.x, dy = tmpB.y - tmpA.y, L = Math.hypot(dx, dy);
        if (L < 1e-6) break;
        const ux = dx / L, uy = dy / L, w = Math.max(prep.sizeRef * 0.12, 4 * px);
        ctx.beginPath(); ctx.moveTo(tmpA.x, tmpA.y);
        const n = 12, lead = 0.12;
        ctx.lineTo(tmpA.x + dx * lead, tmpA.y + dy * lead);
        for (let k = 0; k < n; k++) {
          const t = lead + ((k + 0.5) / n) * (1 - 2 * lead), s = k % 2 ? -w : w;
          ctx.lineTo(tmpA.x + dx * t - uy * s, tmpA.y + dy * t + ux * s);
        }
        ctx.lineTo(tmpA.x + dx * (1 - lead), tmpA.y + dy * (1 - lead)); ctx.lineTo(tmpB.x, tmpB.y);
        ctx.lineWidth = 1.2 * px; ctx.strokeStyle = sel ? ACCENT.cyan : ACCENT.idealised; ctx.stroke();
        break;
      }
      case 'distance': {
        ctx.beginPath(); ctx.moveTo(tmpA.x, tmpA.y); ctx.lineTo(tmpB.x, tmpB.y);
        ctx.setLineDash(j.rope ? [2 * px, 3 * px] : [7 * px, 4 * px]);
        ctx.lineWidth = 1.4 * px; ctx.strokeStyle = sel ? ACCENT.cyan : ACCENT.idealised; ctx.stroke();
        ctx.setLineDash([]);
        break;
      }
      case 'prismatic': {
        const ax = j.axis ?? { x: 1, y: 0 };
        const ang = j.bodyA >= 0 ? T[j.bodyA * 3 + 2] : 0;
        const c = Math.cos(ang), s = Math.sin(ang);
        const wx = c * ax.x - s * ax.y, wy = s * ax.x + c * ax.y;
        const lo = j.limits?.[0] ?? -prep.sizeRef, hi = j.limits?.[1] ?? prep.sizeRef;
        ctx.beginPath();
        ctx.moveTo(tmpA.x + wx * lo, tmpA.y + wy * lo); ctx.lineTo(tmpA.x + wx * hi, tmpA.y + wy * hi);
        ctx.lineWidth = 3 * px; ctx.strokeStyle = j.motorised ? ACCENT.amber : '#9fb2c2'; ctx.globalAlpha = 0.7; ctx.stroke(); ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.rect(tmpB.x - r, tmpB.y - r, 2 * r, 2 * r); ctx.fillStyle = sel ? ACCENT.cyan : '#cfd8e0'; ctx.fill();
        break;
      }
      case 'weld': {
        ctx.beginPath(); ctx.rect(tmpB.x - r, tmpB.y - r, 2 * r, 2 * r);
        ctx.fillStyle = '#26303a'; ctx.fill(); ctx.lineWidth = 1 * px; ctx.strokeStyle = sel ? ACCENT.cyan : '#b7c5d1'; ctx.stroke();
        break;
      }
      default: { // revolute
        ctx.beginPath(); ctx.arc(tmpB.x, tmpB.y, r, 0, Math.PI * 2);
        ctx.fillStyle = '#11161b'; ctx.fill();
        const pw = Math.abs(J[j.index * 4 + 2] ?? 0);
        ctx.lineWidth = (j.motorised ? 1.8 : 1.2) * px;
        ctx.strokeStyle = sel ? ACCENT.cyan : j.motorised ? ACCENT.amber : '#d5e0ea';
        if (j.motorised) ctx.globalAlpha = 0.55 + 0.45 * Math.min(1, logScale(pw, 5));
        ctx.stroke(); ctx.globalAlpha = 1;
        if (j.motorised && full) { ctx.beginPath(); ctx.arc(tmpB.x, tmpB.y, r * 2, 0.3, Math.PI * 1.4); ctx.stroke(); }
      }
    }
    if (opts.forces) {
      const f = J[j.index * 4] ?? 0;
      if (f > 0) {
        const rr = r + logScale(f, prep.forceRef) * 10 * px;
        ctx.beginPath(); ctx.arc(tmpB.x, tmpB.y, rr, 0, Math.PI * 2);
        heatColor(Math.min(1, logScale(f, prep.forceRef) / 2), heat);
        ctx.strokeStyle = `rgb(${(heat.r * 255) | 0},${(heat.g * 255) | 0},${(heat.b * 255) | 0})`;
        ctx.lineWidth = 1 * px; ctx.stroke();
      }
    }
  }
  // gear couplings
  if (scene.gears?.length) {
    ctx.setLineDash([3 * px, 3 * px]); ctx.lineWidth = 1 * px; ctx.strokeStyle = ACCENT.idealised;
    for (const g of scene.gears) {
      const ja = scene.joints[g.jointA], jb = scene.joints[g.jointB];
      if (!ja || !jb) continue;
      localToWorld(T, ja.bodyB, ja.anchorB.x, ja.anchorB.y, tmpA);
      localToWorld(T, jb.bodyB, jb.anchorB.x, jb.anchorB.y, tmpB);
      ctx.beginPath(); ctx.moveTo(tmpA.x, tmpA.y); ctx.lineTo(tmpB.x, tmpB.y); ctx.stroke();
    }
    ctx.setLineDash([]);
  }
}

/** Hit-test bodies (topmost first) at a world point. Returns body index or -1. */
export function pickBody2D(scene: SceneDescription, frame: Frame, wx: number, wy: number, includeTerrain = false): number {
  const prep = prepareScene(scene);
  for (let k = prep.order.length - 1; k >= 0; k--) {
    const i = prep.order[k];
    const b = scene.bodies[i];
    if (b.source === 'terrain' && !includeTerrain) continue;
    const x = frame.transforms[i * 3], y = frame.transforms[i * 3 + 1], a = frame.transforms[i * 3 + 2];
    const c = Math.cos(-a), s = Math.sin(-a);
    const lx = c * (wx - x) - s * (wy - y), ly = s * (wx - x) + c * (wy - y);
    const o = prep.outlines[i];
    if (lx < o.aabb[0] || lx > o.aabb[2] || ly < o.aabb[1] || ly > o.aabb[3]) continue;
    for (const p of o.pieces) if (pointInPieceOuter(p.outer, lx, ly)) return i;
  }
  return -1;
}
function pointInPieceOuter(c: Float32Array, x: number, y: number): boolean {
  let inside = false;
  const n = c.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = c[i * 2], yi = c[i * 2 + 1], xj = c[j * 2], yj = c[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
