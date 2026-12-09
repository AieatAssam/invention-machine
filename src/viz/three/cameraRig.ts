/**
 * Camera rig with orbit / pan / zoom (mouse, wheel, touch pinch), a 2D
 * orthographic schematic mode and a 3D perspective mode, plus eased
 * transitions. Render-on-demand friendly: `update()` returns true while it
 * is still easing so the viewport can keep scheduling frames.
 */
import * as THREE from 'three';

export type ViewMode = '2d' | '3d';

export interface RigState { tx: number; ty: number; tz: number; height: number; yaw: number; pitch: number }

const FOV = 32;
const DEFAULT_YAW = -0.34;
const DEFAULT_PITCH = 0.16;

export class CameraRig {
  readonly persp = new THREE.PerspectiveCamera(FOV, 1, 0.01, 2000);
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -1000, 1000);
  mode: ViewMode = '3d';
  /** Current and goal state; `height` = visible world height at the target plane. */
  cur: RigState = { tx: 0, ty: 0, tz: 0, height: 4, yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH };
  goal: RigState = { ...this.cur };
  aspect = 1;
  onChange: (() => void) | null = null;
  minHeight = 0.05;
  maxHeight = 800;

  get camera(): THREE.Camera { return this.mode === '2d' ? this.ortho : this.persp; }

  setMode(mode: ViewMode, animate = true): void {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === '2d') { this.goal.yaw = 0; this.goal.pitch = 0; }
    else { this.goal.yaw = DEFAULT_YAW; this.goal.pitch = DEFAULT_PITCH; }
    if (!animate) { this.cur.yaw = this.goal.yaw; this.cur.pitch = this.goal.pitch; }
    this.onChange?.();
  }

  /** Frame a world-space AABB (xy) with a margin. */
  fit(minX: number, minY: number, maxX: number, maxY: number, margin = 1.12, animate = true): void {
    const w = Math.max(1e-3, maxX - minX), h = Math.max(1e-3, maxY - minY);
    this.goal.tx = (minX + maxX) / 2;
    this.goal.ty = (minY + maxY) / 2;
    this.goal.tz = 0;
    this.goal.height = clamp(Math.max(h, w / this.aspect) * margin, this.minHeight, this.maxHeight);
    if (this.mode === '3d') { this.goal.yaw = DEFAULT_YAW; this.goal.pitch = DEFAULT_PITCH; }
    if (!animate) Object.assign(this.cur, this.goal);
    this.onChange?.();
  }

  setTarget(x: number, y: number, immediate = false): void {
    this.goal.tx = x; this.goal.ty = y;
    if (immediate) { this.cur.tx = x; this.cur.ty = y; }
  }

  orbit(dxPx: number, dyPx: number): void {
    if (this.mode === '2d') return;
    this.goal.yaw = clamp(this.goal.yaw - dxPx * 0.006, -1.45, 1.45);
    this.goal.pitch = clamp(this.goal.pitch + dyPx * 0.006, -0.6, 1.35);
    this.cur.yaw = this.goal.yaw; this.cur.pitch = this.goal.pitch;
    this.onChange?.();
  }

  /** Pan by a screen delta (pixels), viewport height in pixels. */
  pan(dxPx: number, dyPx: number, viewportH: number): void {
    const k = this.cur.height / Math.max(1, viewportH);
    // pan in the camera's screen plane projected back onto world xy
    const cy = Math.cos(this.cur.yaw);
    this.goal.tx -= (dxPx * k) / Math.max(0.3, cy);
    this.goal.ty += dyPx * k;
    this.cur.tx = this.goal.tx; this.cur.ty = this.goal.ty;
    this.onChange?.();
  }

  /** Zoom by factor (>1 = zoom out) toward a world point on the target plane (optional). */
  zoom(factor: number, toward?: { x: number; y: number }): void {
    const h0 = this.goal.height;
    const h1 = clamp(h0 * factor, this.minHeight, this.maxHeight);
    if (toward) {
      const f = 1 - h1 / h0;
      this.goal.tx += (toward.x - this.goal.tx) * f;
      this.goal.ty += (toward.y - this.goal.ty) * f;
    }
    this.goal.height = h1;
    this.onChange?.();
  }

  /** Ease current toward goal. Returns true while still moving. */
  update(dt: number): boolean {
    const k = 1 - Math.exp(-dt * 14);
    let moving = false;
    const c = this.cur as unknown as Record<string, number>, g = this.goal as unknown as Record<string, number>;
    for (const key of ['tx', 'ty', 'tz', 'yaw', 'pitch'] as const) {
      const d = g[key] - c[key];
      if (Math.abs(d) > 1e-5 * Math.max(1, this.cur.height)) { c[key] += d * k; moving = true; } else c[key] = g[key];
    }
    const lh = Math.log(g.height / c.height);
    if (Math.abs(lh) > 1e-4) { c.height *= Math.exp(lh * k); moving = true; } else c.height = g.height;
    this.apply();
    return moving;
  }

  apply(): void {
    const s = this.cur;
    const dist = s.height / 2 / Math.tan((FOV * Math.PI) / 360);
    const cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
    const ox = Math.sin(s.yaw) * cp, oy = sp, oz = Math.cos(s.yaw) * cp;
    this.persp.aspect = this.aspect;
    this.persp.near = Math.max(0.005, dist * 0.02);
    this.persp.far = dist * 40 + 50;
    this.persp.position.set(s.tx + ox * dist, s.ty + oy * dist, s.tz + oz * dist);
    this.persp.up.set(0, 1, 0);
    this.persp.lookAt(s.tx, s.ty, s.tz);
    this.persp.updateProjectionMatrix();
    this.persp.updateMatrixWorld();

    const hh = s.height / 2, hw = hh * this.aspect;
    this.ortho.left = -hw; this.ortho.right = hw; this.ortho.top = hh; this.ortho.bottom = -hh;
    this.ortho.near = -dist * 20 - 100; this.ortho.far = dist * 20 + 100;
    this.ortho.position.set(s.tx + ox * dist, s.ty + oy * dist, s.tz + oz * dist);
    this.ortho.lookAt(s.tx, s.ty, s.tz);
    this.ortho.updateProjectionMatrix();
    this.ortho.updateMatrixWorld();
  }

  /** Intersect a screen ray (NDC) with the plane z = 0. */
  ndcToPlane(nx: number, ny: number, out: { x: number; y: number }, ray = new THREE.Raycaster()): boolean {
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    if (Math.abs(d.z) < 1e-6) return false;
    const t = -o.z / d.z;
    out.x = o.x + d.x * t; out.y = o.y + d.y * t;
    return true;
  }
}

function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }
