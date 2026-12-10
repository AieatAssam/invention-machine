/**
 * Adapters from src/viz (Three.js LabViewport + Canvas2D schematic) to the app's
 * renderer seams (src/app/viewport/types.ts). Injected in src/main.tsx.
 *
 * three.js is NOT part of the entry chunk (M6): the 3D viewport class is fetched with
 * `loadLabViewport()` only when a 3D level is wanted. Until it arrives the Canvas2D drawing is
 * shown, then it is swapped for the 3D view with scene, frame, overlays and selection carried over.
 */
import type { Frame, SceneDescription } from '@/core';
import { Canvas2DViewport, contentBounds, drawSchematic, fitView, isSupported, loadLabViewport, type LabViewport, type Quality, type View2D } from '@/viz';
import type {
  CameraMode, MiniPreviewRenderer, ViewportOverlays, ViewportRenderer, ViewportRendererFactory, ViewportSelection,
} from '../viewport/types';

function emptyScene(): SceneDescription {
  return {
    challengeId: '', genomeId: null, bodies: [], joints: [], gears: [], regions: [], mounts: [],
    bounds: { min: { x: -1, y: -1 }, max: { x: 1, y: 1 } }, dt: 1 / 60,
  };
}

type Level = 'high' | 'medium' | 'low' | '2d';
const LEVELS: Level[] = ['high', 'medium', 'low', '2d'];

export type RendererPreference = 'auto' | '2d' | Quality;
const PREF_KEY = 'im.renderer';

/** `?renderer=2d|low|medium|high` (URL) or the saved preference (Settings / viewport 2D·3D toggle). */
function rendererPreference(): '2d' | Quality | null {
  let v: string | null = null;
  try { v = new URLSearchParams(location.search).get('renderer') ?? localStorage.getItem(PREF_KEY); } catch { /* ignore */ }
  return v === '2d' || v === 'low' || v === 'medium' || v === 'high' ? v : null;
}

/** The saved renderer preference (ignores the URL override). */
export function getRendererPreference(): RendererPreference {
  let v: string | null = null;
  try { v = localStorage.getItem(PREF_KEY); } catch { /* ignore */ }
  return v === '2d' || v === 'low' || v === 'medium' || v === 'high' ? v : 'auto';
}
export function setRendererPreference(p: RendererPreference): void {
  try { if (p === 'auto') localStorage.removeItem(PREF_KEY); else localStorage.setItem(PREF_KEY, p); } catch { /* private mode */ }
  sessionLevel = null;
}

/** True for software WebGL (SwiftShader, llvmpipe…): far too slow for the 3D viewport while workers evolve. */
let swCache: boolean | null = null;
function softwareWebGL(): boolean {
  if (swCache !== null) return swCache;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return (swCache = true);
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    swCache = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  } catch { swCache = true; }
  return swCache;
}

/** For the Settings screen: what this device can do. */
export function rendererDiagnostics(): { webgl: boolean; softwareGL: boolean; auto: '2d' | '3d' } {
  const webgl = isSupported();
  const sw = webgl ? softwareWebGL() : true;
  return { webgl, softwareGL: webgl && sw, auto: !webgl || sw ? '2d' : '3d' };
}

/** Renderer level for this page session (degrades when the 3D view can't keep up). */
let sessionLevel: Level | null = null;
function initialLevel(): { level: Level; pinned: boolean } {
  const pref = rendererPreference();
  if (pref === '2d') return { level: '2d', pinned: true };
  if (pref) return { level: pref, pinned: true };
  if (sessionLevel == null) sessionLevel = !isSupported() || softwareWebGL() ? '2d' : 'medium';
  return { level: sessionLevel, pinned: false };
}

type Vp = LabViewport | Canvas2DViewport;

/** The lazily loaded 3D viewport class (null until its chunk has been fetched). */
let LabVp: typeof LabViewport | null = null;
let labLoad: Promise<typeof LabViewport> | null = null;
function ensureLab(): Promise<typeof LabViewport> {
  labLoad ??= loadLabViewport().then((C) => (LabVp = C)).catch((e) => { labLoad = null; throw e; });
  return labLoad;
}
const isLab = (v: Vp): v is LabViewport => LabVp != null && v instanceof LabVp;

/**
 * Main viewport: WebGL LabViewport (Canvas2D on software GL / without WebGL).
 * Adaptive: if the 3D view renders below ~15 fps for 3 s while animating, it steps
 * down (medium → low quality → Canvas2D) so evolution never makes the UI sluggish —
 * unless the user explicitly chose a renderer (Settings or the viewport 2D/3D toggle).
 * Camera defaults to following the machine; the app's viewport chrome switches it.
 */
export const vizViewportFactory: ViewportRendererFactory = (host, opts) => {
  const init = initialLevel();
  let level = init.level;
  let pinned = init.pinned;
  // L10: an explicit 3D preference on a device without WebGL would give a blank viewport.
  if (level !== '2d' && !isSupported()) {
    console.info('[viewport] WebGL is unavailable; showing the 2D drawing');
    level = '2d';
    // tell the user why their 3D choice is not shown (deferred: the host is still wiring callbacks)
    if (pinned) queueMicrotask(() => { if (!disposed) opts.onNotice?.('The 3D view needs WebGL, which this browser does not provide (or has turned off). Showing the 2D drawing instead.'); });
  }
  let scene: SceneDescription | null = null;
  let frame: Frame | null = null;
  let overlays: ViewportOverlays | null = null;
  let selection: ViewportSelection | null = null;
  let camera: CameraMode = 'follow';
  let renders = 0, frames = 0, windowStart = performance.now(), badWindows = 0;
  let disposed = false;

  /** 3D wanted but its chunk is not loaded yet: show 2D now, swap when the chunk arrives. */
  const loadThenSwap = () => {
    ensureLab().then(
      () => { if (!disposed && level !== '2d' && !isLab(vp)) swap(level); },
      (e) => {
        if (disposed) return;
        console.warn('[viewport] the 3D view could not be loaded; showing the 2D drawing', e);
        if (level !== '2d') { level = '2d'; opts.onViewMode?.('2d'); opts.onNotice?.('The 3D view could not be loaded (offline or blocked). Showing the 2D drawing instead.'); }
      },
    );
  };

  const make = (): Vp => {
    let v: Vp;
    if (level === '2d') v = new Canvas2DViewport(host, { interactive: true });
    else if (!LabVp) { v = new Canvas2DViewport(host, { interactive: true }); loadThenSwap(); }
    else {
      try { v = new LabVp(host, { quality: level, interactive: true }); } catch (e) {
        console.warn('[viewport] the 3D view failed to start; showing the 2D drawing', e);
        level = '2d'; v = new Canvas2DViewport(host, { interactive: true });
        queueMicrotask(() => { if (!disposed) { opts.onViewMode?.('2d'); opts.onNotice?.('The 3D view could not start on this device (WebGL error). Showing the 2D drawing instead.'); } });
      }
    }
    v.onSelect = (p) => opts.onSelect(p ? ({ kind: p.kind, index: p.index, id: p.id } as ViewportSelection) : null);
    if (isLab(v)) v.onRender = () => { renders++; };
    v.onViewChange = (m) => { camera = m; opts.onCamera?.(m); };
    v.setFollow(camera === 'follow');
    return v;
  };
  let vp = make();

  /** Replace the renderer (2D ↔ 3D or after degrading), carrying scene, frame, overlays and selection over. */
  const swap = (next: Level) => {
    level = next;
    const keep = camera;
    vp.dispose();
    vp = make();
    if (keep === 'scene') vp.fitScene(); else vp.setFollow(keep === 'follow');
    if (scene) vp.setScene(scene);
    if (overlays) vp.setOverlays({ ...overlays });
    if (scene && frame) vp.setFrame(frame);
    if (selection) vp.select({ kind: selection.kind, index: selection.index, id: selection.id });
    opts.onViewMode?.(level === '2d' ? '2d' : '3d');
  };

  const degrade = () => {
    const next = LEVELS[LEVELS.indexOf(level) + 1];
    if (!next) return;
    console.info(`[viewport] 3D view too slow on this device; switching to ${next === '2d' ? 'the 2D drawing' : 'low quality'}`);
    sessionLevel = next;
    if (next !== '2d' && isLab(vp)) { level = next; vp.setQuality(next); return; }
    swap(next);
  };

  const monitor = () => {
    if (pinned || level === '2d' || !isLab(vp)) return;
    frames++;
    const now = performance.now(), el = now - windowStart;
    if (el < 1500) return;
    const fps = (renders * 1000) / el;
    const animating = frames >= 4;
    badWindows = animating && fps < 15 ? badWindows + 1 : 0;
    renders = 0; frames = 0; windowStart = now;
    if (badWindows >= 2) { badWindows = 0; degrade(); }
  };

  const r: ViewportRenderer = {
    setScene(s) {
      if (s === scene) return;
      scene = s; frame = null;
      vp.setScene(s ?? emptyScene());
      if (camera === 'follow') vp.setFollow(true);
    },
    setFrame(f: Frame) {
      // ignore frames recorded for another scene (a new replay can arrive before its scene is applied)
      if (!scene || f.transforms.length !== scene.bodies.length * 3) return;
      frame = f;
      vp.setFrame(f);
      monitor();
    },
    setOverlays(o: ViewportOverlays) { overlays = o; vp.setOverlays({ ...o }); },
    setSelection(sel) { selection = sel; vp.select(sel ? { kind: sel.kind, index: sel.index, id: sel.id } : null); },
    resize() { vp.resize(); },
    dispose() { disposed = true; vp.dispose(); },
    setCamera(mode) {
      camera = mode;
      if (mode === 'scene') vp.fitScene(); else vp.setFollow(true);
      opts.onCamera?.(mode);
    },
    getCamera: () => camera,
    setViewMode(mode) {
      const want: Level = mode === '2d' ? '2d' : (getRendererPreference() === 'low' || getRendererPreference() === 'high' ? (getRendererPreference() as Level) : 'medium');
      if ((mode === '2d') === (level === '2d')) return;
      if (mode === '3d' && !isSupported()) return;
      pinned = true;
      setRendererPreference(want === '2d' ? '2d' : want);
      swap(want);
    },
    getViewMode: () => (level === '2d' ? '2d' : '3d'),
    project: (x, y, out) => vp.project(x, y, out),
  };
  return r;
};

/**
 * Population previews: the viz Canvas2D schematic (no WebGL context per tile).
 * "Follow" framing: zoom fixed per scene (sized to the machine at its first drawn
 * frame), the view tracks the machine so locomotion reads as motion over the grid.
 */
const zoomByScene = new WeakMap<SceneDescription, { hw: number; hh: number }>();
const views = new WeakMap<HTMLCanvasElement, View2D>();

export const vizMiniRenderer: MiniPreviewRenderer = {
  draw(canvas, scene, frame, opts) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const attached = canvas.clientWidth > 0;
    const dpr = attached ? Math.min(2, globalThis.devicePixelRatio || 1) : 1;
    const cw = canvas.clientWidth || canvas.width || 120, ch = canvas.clientHeight || canvas.height || 64;
    const bw = Math.max(1, Math.round(cw * dpr)), bh = Math.max(1, Math.round(ch * dpr));
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    const cur = contentBounds(scene, frame, 'machine');
    let z = zoomByScene.get(scene);
    if (!z) {
      const w = cur[2] - cur[0], h = cur[3] - cur[1];
      z = { hw: Math.max(0.25, w * 0.85), hh: Math.max(0.2, h * 0.85) };
      zoomByScene.set(scene, z);
    }
    const cx = (cur[0] + cur[2]) / 2, cy = (cur[1] + cur[3]) / 2;
    const view = views.get(canvas) ?? { cx: 0, cy: 0, scale: 100, width: cw, height: ch, dpr };
    views.set(canvas, view);
    fitView([cx - z.hw, cy - z.hh, cx + z.hw, cy + z.hh], cw, ch, dpr, 0.06, view);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawSchematic(ctx, scene, frame, view, {
      detail: 'mini', labels: false, contacts: false, velocities: false, forces: false, trails: false, mounts: false,
    });
    if (opts.accent) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = opts.accent;
      ctx.fillRect(0, 0, Math.max(2, 2 * dpr), bh);
    }
  },
};
