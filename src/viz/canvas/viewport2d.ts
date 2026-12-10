/**
 * Canvas2DViewport — the WebGL-free fallback with the same core API as
 * LabViewport (setScene / setFrame / setReplayFrame / setOverlays / pick /
 * onSelect / fitScene / follow / resize / dispose). Simple but correct.
 *
 * Camera: 'follow' (default once setFollow(true)) frames the machine with a few
 * metres of context and tracks its centre of mass, zooming out smoothly when
 * the machine outgrows the view; 'scene' fits everything; dragging / wheel
 * switches to 'free'. `onViewChange` reports camera-mode changes.
 */
import type { Frame, Replay, SceneDescription } from '../../core';
import { createFrame, machineCom, sampleReplay } from '../frameMath';
import { DEFAULT_OVERLAYS, type HudData, type OverlayOptions, type PickResult, type VizJoint } from '../types';
import { contentBounds, drawSchematic, fitView, pickBody2D, prepareScene, screenToWorld, Trail, worldToScreen, type View2D } from './schematic';
import { localToWorld } from '../frameMath';
import { fillHud, newHud } from '../hud';

export interface Canvas2DViewportOptions {
  /** Attach pointer/wheel controls (default true). */
  interactive?: boolean;
}

export class Canvas2DViewport {
  readonly canvas: HTMLCanvasElement;
  onSelect: ((p: PickResult | null) => void) | null = null;
  onHud: ((h: HudData) => void) | null = null;
  /** Camera mode changed ('follow' | 'scene' | 'free'), e.g. the user dragged the view. */
  onViewChange: ((mode: 'follow' | 'scene' | 'free') => void) | null = null;
  private ctx: CanvasRenderingContext2D;
  private scene: SceneDescription | null = null;
  private frame: Frame | null = null;
  private scratch: Frame | null = null;
  private overlays: OverlayOptions = { ...DEFAULT_OVERLAYS };
  private view: View2D = { cx: 0, cy: 0, scale: 100, width: 1, height: 1, dpr: 1 };
  private trail = new Trail(300);
  private following = false;
  private raf = 0;
  private selBody = -1;
  private selJoint = -1;
  private ownsCanvas: boolean;
  private hud = newHud();
  private cleanup: (() => void)[] = [];
  private fitted = false;
  private camMode: 'follow' | 'scene' | 'free' = 'scene';
  /** Smoothed follow zoom target (px per metre). */
  private followScale = 0;

  constructor(target: HTMLElement | HTMLCanvasElement, opts: Canvas2DViewportOptions = {}) {
    if (target instanceof HTMLCanvasElement) { this.canvas = target; this.ownsCanvas = false; }
    else {
      this.canvas = document.createElement('canvas');
      this.canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';
      target.appendChild(this.canvas);
      this.ownsCanvas = true;
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas2D unavailable');
    this.ctx = ctx;
    if (opts.interactive !== false) this.attachControls();
    this.resize();
  }

  setScene(scene: SceneDescription): void {
    this.scene = scene;
    this.scratch = createFrame(scene);
    this.frame = null;
    this.trail.clear();
    this.selBody = this.selJoint = -1;
    this.fitted = false;
    this.invalidate();
  }

  setFrame(frame: Frame): void {
    if (!this.scene) return;
    this.frame = frame;
    if (!this.fitted) { this.fitted = true; if (this.following) this.fitMachine(); else this.fitScene(); }
    const com = this.hud.com;
    if (machineCom(this.scene, frame.transforms, com) > 0) {
      this.trail.push(com.x, com.y);
      if (this.following) {
        this.view.cx += (com.x - this.view.cx) * 0.2; this.view.cy += (com.y - this.view.cy) * 0.2;
        // zoom out (smoothly) when the machine no longer fits comfortably, back in when it shrinks a lot
        const want = this.machineScale();
        if (want > 0) {
          if (want < this.view.scale * 0.98 || want > this.view.scale * 1.6) this.followScale = want;
          if (this.followScale > 0) {
            this.view.scale += (this.followScale - this.view.scale) * 0.15;
            if (Math.abs(this.followScale - this.view.scale) < this.followScale * 0.01) this.followScale = 0;
          }
        }
      }
    }
    if (this.onHud && this.overlays.energy) { fillHud(this.hud, this.scene, frame, prepareScene(this.scene).forceRef, 1); this.onHud(this.hud); }
    this.invalidate();
  }

  setReplayFrame(replay: Replay, i: number, t = 0): void {
    if (this.scene !== replay.scene) this.setScene(replay.scene);
    sampleReplay(replay, i, this.scratch!, t);
    this.setFrame(this.scratch!);
  }

  setOverlays(o: Partial<OverlayOptions>): void { Object.assign(this.overlays, o); this.invalidate(); }
  getOverlays(): OverlayOptions { return { ...this.overlays }; }

  /** Frame everything (machine, objects, regions, mounts) and stop following. */
  fitScene(): void {
    if (!this.scene) return;
    fitView(contentBounds(this.scene, this.frame, 'scene'), this.view.width, this.view.height, this.view.dpr, 0.08, this.view);
    this.following = false;
    this.setCamMode('scene');
    this.invalidate();
  }
  /** Frame the machine with a few metres of context (does not change the follow state). */
  fitMachine(): void {
    if (!this.scene) return;
    const b = this.machineBox();
    // no machine (challenge-only scene): show everything but stay in follow mode
    if (!b) { fitView(contentBounds(this.scene, this.frame, 'scene'), this.view.width, this.view.height, this.view.dpr, 0.08, this.view); this.invalidate(); return; }
    fitView(b, this.view.width, this.view.height, this.view.dpr, 0.04, this.view);
    this.followScale = 0;
    this.invalidate();
  }
  /** Follow the machine: frame it with context and keep its centre of mass in view. */
  setFollow(on: boolean): void {
    this.following = on;
    if (on) { this.setCamMode('follow'); if (this.frame) this.fitMachine(); }
    else if (this.camMode === 'follow') this.setCamMode('free');
    this.invalidate();
  }
  getFollow(): boolean { return this.following; }
  getCameraMode(): 'follow' | 'scene' | 'free' { return this.camMode; }

  /** World → CSS pixels relative to the canvas. Returns false before the first frame. */
  project(x: number, y: number, out: { x: number; y: number }): boolean {
    if (!this.scene || !this.frame) return false;
    worldToScreen(this.view, x, y, out);
    return true;
  }

  private setCamMode(m: 'follow' | 'scene' | 'free'): void {
    if (m === this.camMode) return;
    this.camMode = m;
    this.onViewChange?.(m);
  }

  /** Machine bounds padded with context: ≥ 1.5 m (or ~1 machine size) on each side. */
  private machineBox(): [number, number, number, number] | null {
    if (!this.scene || !this.frame) return null;
    const m = contentBounds(this.scene, this.frame, 'machine');
    if (!m.every(Number.isFinite) || m[2] < m[0] || !this.scene.bodies.some((b) => b.source === 'machine')) return null;
    const size = Math.max(m[2] - m[0], m[3] - m[1], 0.2);
    const pad = Math.max(1.5, size * 0.9);
    return [m[0] - pad, m[1] - pad * 0.6, m[2] + pad, m[3] + pad * 0.8];
  }
  private machineScale(): number {
    const b = this.machineBox();
    if (!b) return 0;
    const w = b[2] - b[0], h = b[3] - b[1];
    return Math.min((this.view.width * 0.92) / w, (this.view.height * 0.92) / h);
  }
  clearTrails(): void { this.trail.clear(); this.invalidate(); }

  pick(clientX: number, clientY: number): PickResult | null {
    if (!this.scene || !this.frame) return null;
    const r = this.canvas.getBoundingClientRect();
    const w = { x: 0, y: 0 };
    screenToWorld(this.view, clientX - r.left, clientY - r.top, w);
    const tol = 8 / this.view.scale;
    const p = { x: 0, y: 0 };
    for (const sj of this.scene.joints) {
      const j = sj as VizJoint;
      localToWorld(this.frame.transforms, j.bodyB, j.anchorB.x, j.anchorB.y, p);
      if (Math.hypot(p.x - w.x, p.y - w.y) < tol) return { kind: 'joint', id: j.id, index: j.index };
    }
    const bi = pickBody2D(this.scene, this.frame, w.x, w.y);
    return bi >= 0 ? { kind: 'body', id: this.scene.bodies[bi].id, index: bi } : null;
  }

  select(p: PickResult | null): void {
    this.selBody = p?.kind === 'body' ? p.index : -1;
    this.selJoint = p?.kind === 'joint' ? p.index : -1;
    this.invalidate();
  }

  resize(): void {
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = Math.max(1, this.canvas.clientWidth || this.canvas.width), h = Math.max(1, this.canvas.clientHeight || this.canvas.height);
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.view.width = w; this.view.height = h; this.view.dpr = dpr;
    this.invalidate();
  }

  render(): void {
    this.raf = 0;
    if (!this.scene || !this.frame) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.fillStyle = '#0a0d10'; this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    drawSchematic(this.ctx, this.scene, this.frame, this.view, {
      ...this.overlays, detail: 'full', selectedBody: this.selBody, selectedJoint: this.selJoint,
    }, this.trail);
  }

  invalidate(): void {
    if (this.raf || typeof requestAnimationFrame === 'undefined') return;
    if (typeof document !== 'undefined' && document.hidden) return;
    this.raf = requestAnimationFrame(() => this.render());
  }

  dispose(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    for (const c of this.cleanup) c();
    this.cleanup = [];
    if (this.ownsCanvas) this.canvas.remove();
    this.scene = null; this.frame = null;
  }

  private attachControls(): void {
    const c = this.canvas;
    const pointers = new Map<number, { x: number; y: number }>();
    let downAt = { x: 0, y: 0 }, moved = false, pinch = 0;
    const onDown = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      downAt = { x: e.clientX, y: e.clientY }; moved = false;
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    };
    const onMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      if (Math.hypot(cur.x - downAt.x, cur.y - downAt.y) > 4) moved = true;
      if (pointers.size === 1) {
        this.view.cx -= (cur.x - prev.x) / this.view.scale;
        this.view.cy += (cur.y - prev.y) / this.view.scale;
        if (moved) { this.following = false; this.setCamMode('free'); }
      }
      pointers.set(e.pointerId, cur);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0) this.view.scale *= d / pinch;
        pinch = d;
        this.followScale = 0;
      }
      this.invalidate();
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (!moved && pointers.size === 0) { const p = this.pick(e.clientX, e.clientY); this.select(p); this.onSelect?.(p); }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const before = { x: 0, y: 0 }, after = { x: 0, y: 0 };
      screenToWorld(this.view, e.clientX - r.left, e.clientY - r.top, before);
      this.view.scale *= Math.exp(-e.deltaY * 0.0015);
      this.followScale = 0;
      if (this.camMode === 'scene') this.setCamMode('free');
      screenToWorld(this.view, e.clientX - r.left, e.clientY - r.top, after);
      this.view.cx += before.x - after.x; this.view.cy += before.y - after.y;
      this.invalidate();
    };
    const onVis = () => { if (!document.hidden) this.invalidate(); };
    c.addEventListener('pointerdown', onDown);
    c.addEventListener('pointermove', onMove);
    c.addEventListener('pointerup', onUp);
    c.addEventListener('pointercancel', onUp);
    c.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('visibilitychange', onVis);
    this.cleanup.push(() => {
      c.removeEventListener('pointerdown', onDown); c.removeEventListener('pointermove', onMove);
      c.removeEventListener('pointerup', onUp); c.removeEventListener('pointercancel', onUp);
      c.removeEventListener('wheel', onWheel); document.removeEventListener('visibilitychange', onVis);
    });
  }
}
