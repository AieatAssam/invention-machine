/**
 * Adapters from src/viz (Three.js LabViewport + Canvas2D schematic) to the app's
 * renderer seams (src/app/viewport/types.ts). Injected in src/main.tsx.
 */
import type { Frame, SceneDescription } from '@/core';
import { Canvas2DViewport, contentBounds, drawSchematic, fitView, isSupported, LabViewport, type Quality, type View2D } from '@/viz';
import type {
  MiniPreviewRenderer, ViewportOverlays, ViewportRenderer, ViewportRendererFactory, ViewportSelection,
} from '../viewport/types';

function emptyScene(): SceneDescription {
  return {
    challengeId: '', genomeId: null, bodies: [], joints: [], gears: [], regions: [], mounts: [],
    bounds: { min: { x: -1, y: -1 }, max: { x: 1, y: 1 } }, dt: 1 / 60,
  };
}

type Level = 'medium' | 'low' | '2d';
const LEVELS: Level[] = ['medium', 'low', '2d'];

/** `?renderer=2d|low|medium|high` (or localStorage 'im.renderer') overrides the viewport renderer. */
function rendererPreference(): '2d' | Quality | null {
  let v: string | null = null;
  try { v = new URLSearchParams(location.search).get('renderer') ?? localStorage.getItem('im.renderer'); } catch { /* ignore */ }
  return v === '2d' || v === 'low' || v === 'medium' || v === 'high' ? v : null;
}

/** True for software WebGL (SwiftShader, llvmpipe…): far too slow for the 3D viewport while workers evolve. */
function softwareWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  } catch { return true; }
}

/** Renderer level for this page session (degrades when the 3D view can't keep up). */
let sessionLevel: Level | null = null;
function initialLevel(): { level: Level; quality: Quality; pinned: boolean } {
  const pref = rendererPreference();
  if (pref === '2d') return { level: '2d', quality: 'low', pinned: true };
  if (pref) return { level: pref === 'low' ? 'low' : 'medium', quality: pref, pinned: true };
  if (sessionLevel == null) sessionLevel = !isSupported() || softwareWebGL() ? '2d' : 'medium';
  return { level: sessionLevel, quality: sessionLevel === 'low' ? 'low' : 'medium', pinned: false };
}

type Vp = LabViewport | Canvas2DViewport;

/**
 * Main viewport: WebGL LabViewport (Canvas2D on software GL / without WebGL).
 * Adaptive: if the 3D view renders below ~15 fps for 3 s while animating, it steps
 * down (medium → low quality → Canvas2D) so evolution never makes the UI sluggish.
 */
export const vizViewportFactory: ViewportRendererFactory = (host, opts) => {
  const init = initialLevel();
  let level = init.level;
  let scene: SceneDescription | null = null;
  let frame: Frame | null = null;
  let overlays: ViewportOverlays | null = null;
  let selection: ViewportSelection | null = null;
  let renders = 0, frames = 0, windowStart = performance.now(), badWindows = 0;

  const make = (): Vp => {
    let v: Vp;
    if (level === '2d') v = new Canvas2DViewport(host, { interactive: true });
    else {
      try { v = new LabViewport(host, { quality: level === 'low' ? 'low' : init.quality, interactive: true }); } catch {
        level = '2d'; v = new Canvas2DViewport(host, { interactive: true });
      }
    }
    v.onSelect = (p) => opts.onSelect(p ? ({ kind: p.kind, index: p.index, id: p.id } as ViewportSelection) : null);
    if (v instanceof LabViewport) v.onRender = () => { renders++; };
    v.setFollow(true);
    return v;
  };
  let vp = make();

  const degrade = () => {
    const next = LEVELS[LEVELS.indexOf(level) + 1];
    if (!next) return;
    console.info(`[viewport] 3D view too slow on this device; switching to ${next === '2d' ? 'the 2D drawing' : 'low quality'}`);
    level = next;
    sessionLevel = next;
    if (next === 'low' && vp instanceof LabViewport) { vp.setQuality('low'); return; }
    vp.dispose();
    vp = make();
    vp.setScene(scene ?? emptyScene());
    if (overlays) vp.setOverlays({ ...overlays });
    if (scene && frame) vp.setFrame(frame);
    if (selection) vp.select({ kind: selection.kind, index: selection.index, id: selection.id });
  };

  const monitor = () => {
    if (init.pinned || level === '2d') return;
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
      scene = s; frame = null;
      vp.setScene(s ?? emptyScene());
      vp.setFollow(true);
    },
    setFrame(f: Frame) {
      if (!scene) return;
      frame = f;
      vp.setFrame(f);
      monitor();
    },
    setOverlays(o: ViewportOverlays) { overlays = o; vp.setOverlays({ ...o }); },
    setSelection(sel) { selection = sel; vp.select(sel ? { kind: sel.kind, index: sel.index, id: sel.id } : null); },
    resize() { vp.resize(); },
    dispose() { vp.dispose(); },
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
