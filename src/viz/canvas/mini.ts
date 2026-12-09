/**
 * MiniViewport — cheap animated candidate previews. Each preview owns only a
 * 2D canvas context (browsers do not cap those like WebGL contexts); a single
 * shared ticker drives every preview from one requestAnimationFrame loop,
 * throttled to `MiniViewport.fps`, skipping previews that are off-screen
 * (IntersectionObserver) or paused, and stopping completely when idle or
 * when the tab is hidden.
 */
import type { Frame, Replay, SceneDescription } from '../../core';
import { createFrame, sampleReplay } from '../frameMath';
import { contentBounds, drawSchematic, fitView, Trail, type SchematicOptions, type View2D } from './schematic';

export interface MiniViewportOptions {
  /**
   * 'follow' (default): fixed zoom sized to the machine, camera tracks it (the grid scrolls, so motion reads);
   * 'machine': fits the whole machine path; 'scene': regions + objects + machine path.
   */
  fit?: 'follow' | 'scene' | 'machine';
  /** Overlay subset for the preview. */
  overlays?: SchematicOptions;
  /** Playback speed multiplier for replays. */
  speed?: number;
  loop?: boolean;
}

const minis = new Set<MiniViewport>();
let raf = 0;
let lastTick = 0;
let observer: IntersectionObserver | null = null;

function schedule(): void {
  if (raf || typeof requestAnimationFrame === 'undefined') return;
  if (typeof document !== 'undefined' && document.hidden) return;
  raf = requestAnimationFrame(tick);
}

function tick(now: number): void {
  raf = 0;
  const minDt = 1000 / MiniViewport.fps;
  let keepAlive = false;
  const due = now - lastTick >= minDt - 1;
  if (due) lastTick = now;
  for (const m of minis) {
    if (m.wantsFrame()) {
      keepAlive = true;
      if (due) m.tick(now);
    }
  }
  if (keepAlive) schedule();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { for (const m of minis) m.markDirty(); schedule(); } });
}

export class MiniViewport {
  /** Global frame-rate cap for all previews. */
  static fps = 30;
  static get activeCount(): number { return minis.size; }

  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  private scene: SceneDescription | null = null;
  private frame: Frame | null = null;
  private replay: Replay | null = null;
  private scratch: Frame | null = null;
  private view: View2D = { cx: 0, cy: 0, scale: 100, width: 1, height: 1, dpr: 1 };
  private opts: Required<Pick<MiniViewportOptions, 'fit' | 'speed' | 'loop'>> & { overlays: SchematicOptions };
  private playing = false;
  private t0 = 0;
  private offset = 0;
  private dirty = true;
  private visible = true;
  private trail = new Trail(120);
  private bounds: [number, number, number, number] | null = null;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, opts: MiniViewportOptions = {}) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;
    this.opts = {
      fit: opts.fit ?? 'follow', speed: opts.speed ?? 1, loop: opts.loop ?? true,
      overlays: { detail: 'mini', labels: false, contacts: false, velocities: false, forces: false, ...opts.overlays },
    };
    minis.add(this);
    if (typeof IntersectionObserver !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement) {
      observer ??= new IntersectionObserver((entries) => {
        for (const e of entries) for (const m of minis) if (m.canvas === e.target) { m.visible = e.isIntersecting; if (m.visible) { m.dirty = true; schedule(); } }
      });
      observer.observe(canvas);
    }
    this.resize();
  }

  setScene(scene: SceneDescription): void {
    this.scene = scene; this.replay = null; this.frame = null; this.bounds = null;
    this.trail.clear(); this.markDirty();
  }

  setFrame(frame: Frame): void {
    this.frame = frame;
    if (!this.bounds && this.scene) this.bounds = contentBounds(this.scene, frame, this.opts.fit === 'scene' ? 'scene' : 'machine');
    this.markDirty();
  }

  /** Animate a replay on the shared ticker. */
  setReplay(replay: Replay, autoplay = true): void {
    this.scene = replay.scene;
    this.replay = replay;
    this.scratch = createFrame(replay.scene);
    this.frame = this.scratch;
    this.trail.clear();
    this.bounds = this.opts.fit === 'follow' ? machineExtentBox(replay) : replayBounds(replay, this.opts.fit);
    sampleReplay(replay, 0, this.scratch);
    this.offset = 0;
    if (autoplay) this.play(); else this.markDirty();
  }

  play(): void { this.playing = true; this.t0 = performance.now() - this.offset * 1000 / this.opts.speed; schedule(); }
  pause(): void { this.playing = false; this.offset = this.currentTime(); }
  get isPlaying(): boolean { return this.playing; }
  seek(seconds: number): void { this.offset = seconds; this.t0 = performance.now() - seconds * 1000 / this.opts.speed; this.trail.clear(); this.markDirty(); }

  /** Re-read CSS size into the backing store. */
  resize(): void {
    const c = this.canvas;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    let w = c.width, h = c.height;
    if (typeof HTMLCanvasElement !== 'undefined' && c instanceof HTMLCanvasElement && c.clientWidth > 0) {
      w = c.clientWidth; h = c.clientHeight;
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      this.view.dpr = dpr;
    } else this.view.dpr = 1;
    this.view.width = Math.max(1, w); this.view.height = Math.max(1, h);
    this.markDirty();
  }

  markDirty(): void { this.dirty = true; schedule(); }
  /** @internal */
  wantsFrame(): boolean { return this.visible && (this.dirty || (this.playing && !!this.replay)); }

  /** @internal Advance + draw. Public for tests and manual driving. */
  tick(now = performance.now()): void {
    if (this.replay && this.playing && this.scratch) {
      const r = this.replay;
      const dur = Math.max(r.frameDt, (r.frameCount - 1) * r.frameDt);
      let t = ((now - this.t0) / 1000) * this.opts.speed;
      if (t > dur) {
        if (this.opts.loop) { t = t % (dur + 0.6); if (t > dur) t = dur; if (t < this.offset) this.trail.clear(); }
        else { t = dur; this.playing = false; }
      }
      this.offset = t;
      const fi = t / r.frameDt;
      sampleReplay(r, Math.floor(fi), this.scratch, fi - Math.floor(fi));
    }
    this.draw();
  }

  draw(): void {
    this.dirty = false;
    if (!this.scene || !this.frame) return;
    if (this.opts.fit === 'follow') {
      const ext = this.bounds ?? contentBounds(this.scene, this.frame, 'machine');
      const cur = contentBounds(this.scene, this.frame, 'machine');
      const cx = (cur[0] + cur[2]) / 2, cy = (cur[1] + cur[3]) / 2;
      const hw = Math.max(ext[2] - ext[0], cur[2] - cur[0]) / 2, hh = Math.max(ext[3] - ext[1], cur[3] - cur[1]) / 2;
      fitView([cx - hw, cy - hh, cx + hw, cy + hh], this.view.width, this.view.height, this.view.dpr, 0.1, this.view);
    } else {
      const b = this.bounds ?? contentBounds(this.scene, this.frame, this.opts.fit);
      fitView(b, this.view.width, this.view.height, this.view.dpr, 0.08, this.view);
    }
    drawSchematic(this.ctx, this.scene, this.frame, this.view, this.opts.overlays, null);
  }

  dispose(): void {
    minis.delete(this);
    if (observer && typeof HTMLCanvasElement !== 'undefined' && this.canvas instanceof HTMLCanvasElement) observer.unobserve(this.canvas);
    this.scene = null; this.frame = null; this.replay = null;
  }

  private currentTime(): number { return this.offset; }
}

/** Largest machine extent (w, h) over a replay, as a box centred on 0. */
export function machineExtentBox(replay: Replay): [number, number, number, number] {
  const f = createFrame(replay.scene);
  let w = 0, h = 0;
  const step = Math.max(1, Math.floor(replay.frameCount / 30));
  for (let i = 0; i < replay.frameCount; i += step) {
    sampleReplay(replay, i, f);
    const c = contentBounds(replay.scene, f, 'machine');
    w = Math.max(w, c[2] - c[0]); h = Math.max(h, c[3] - c[1]);
  }
  w *= 1.15; h *= 1.15;
  return [-w / 2, -h / 2, w / 2, h / 2];
}

/** Union of content bounds across every frame of a replay (machine path included). */
export function replayBounds(replay: Replay, fit: 'scene' | 'machine' | 'follow'): [number, number, number, number] {
  const scene = replay.scene;
  const f = createFrame(scene);
  sampleReplay(replay, 0, f);
  const b = contentBounds(scene, f, fit === 'scene' ? 'scene' : 'machine');
  const step = Math.max(1, Math.floor(replay.frameCount / 40));
  for (let i = step; i < replay.frameCount; i += step) {
    sampleReplay(replay, i, f);
    const c = contentBounds(scene, f, 'machine');
    b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[2]); b[3] = Math.max(b[3], c[3]);
  }
  return b;
}
