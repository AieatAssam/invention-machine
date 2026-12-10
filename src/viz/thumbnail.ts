/**
 * Thumbnails. One shared, lazily created offscreen LabViewport (a single
 * WebGL context for the whole app) renders 3D stills; requests are queued.
 * When WebGL is unavailable — or `mode: '2d'` — the Canvas2D schematic is used.
 */
import type { Frame, SceneDescription } from '../core';
import type { LabViewport } from './three/viewport';
import { webglSupported } from './webgl';
import { contentBounds, drawSchematic, fitView } from './canvas/schematic';
import type { OverlayOptions } from './types';

export interface ThumbnailOptions {
  width: number;
  height: number;
  /** 'auto' = 3D when WebGL is available, else 2D schematic. */
  mode?: 'auto' | '3d' | '2d';
  /** 3D camera style. Default '3d' (perspective three-quarter). */
  view?: '2d' | '3d';
  format?: 'dataURL' | 'bitmap';
  overlays?: Partial<OverlayOptions>;
}

let shared: LabViewport | null = null;
let sharedCanvas: HTMLCanvasElement | null = null;
let queue: Promise<unknown> = Promise.resolve();
let idleTimer: ReturnType<typeof setTimeout> | null = null;

async function getShared(): Promise<LabViewport> {
  if (!shared) {
    // three.js lives in its own chunk; it is only fetched for a 3D thumbnail.
    const { LabViewport: Vp } = await import('./three/viewport');
    if (!shared) {
      sharedCanvas = document.createElement('canvas');
      shared = new Vp(sharedCanvas, { interactive: false, quality: 'medium', preserveDrawingBuffer: true });
    }
  }
  if (idleTimer) clearTimeout(idleTimer);
  // free the context when thumbnails have not been requested for a while
  idleTimer = setTimeout(disposeThumbnailRenderer, 30_000);
  return shared;
}

/** Release the shared thumbnail WebGL context (it is recreated on demand). */
export function disposeThumbnailRenderer(): void {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  shared?.dispose();
  shared = null; sharedCanvas = null;
}

async function output(canvas: HTMLCanvasElement | OffscreenCanvas, format: 'dataURL' | 'bitmap'): Promise<ImageBitmap | string> {
  if (format === 'bitmap' && typeof createImageBitmap !== 'undefined') return createImageBitmap(canvas);
  if ('toDataURL' in canvas) return canvas.toDataURL('image/png');
  const blob = await (canvas as OffscreenCanvas).convertToBlob({ type: 'image/png' });
  return await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(blob); });
}

export function renderThumbnail(scene: SceneDescription, frame: Frame, opts: ThumbnailOptions): Promise<ImageBitmap | string> {
  const mode = opts.mode ?? 'auto';
  const use3d = mode === '3d' || (mode === 'auto' && webglSupported());
  const format = opts.format ?? 'dataURL';
  const job = async () => {
    if (use3d) {
      const vp = await getShared();
      vp.setSize(opts.width, opts.height);
      vp.setOverlays({ labels: false, contacts: false, velocities: false, forces: false, trails: false, ...opts.overlays });
      vp.setMode(opts.view ?? '3d');
      vp.setScene(scene);
      vp.setFrame(frame);
      vp.fitScene(false);
      vp.renderNow();
      return output(sharedCanvas!, format);
    }
    return renderSchematicThumbnail(scene, frame, opts, format);
  };
  const p = queue.then(job, job);
  queue = p.catch(() => undefined);
  return p;
}

async function renderSchematicThumbnail(scene: SceneDescription, frame: Frame, opts: ThumbnailOptions, format: 'dataURL' | 'bitmap'): Promise<ImageBitmap | string> {
  const canvas: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(opts.width, opts.height)
    : Object.assign(document.createElement('canvas'), { width: opts.width, height: opts.height });
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  const view = fitView(contentBounds(scene, frame, 'scene'), opts.width, opts.height, 1, 0.08);
  drawSchematic(ctx, scene, frame, view, { detail: 'mini', labels: false, contacts: false, ...opts.overlays });
  return output(canvas, format);
}
