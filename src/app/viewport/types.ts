/**
 * Renderer seams for the 3D viewport and the population thumbnails.
 *
 * Plug the real Three.js viewport (src/viz `LabViewport`) by passing a factory to
 * <App renderers={{ main: (host, opts) => new LabViewport(host, opts) }} /> in
 * src/main.tsx (or via <RenderersProvider>). When none is supplied, the
 * Canvas2D stand-in in ./canvas2d.ts is used.
 */
import type { Frame, SceneDescription } from '@/core';

export interface ViewportOverlays {
  forces: boolean;
  velocities: boolean;
  contacts: boolean;
  energy: boolean;
  joints: boolean;
  regions: boolean;
}
export const DEFAULT_OVERLAYS: ViewportOverlays = { forces: false, velocities: false, contacts: true, energy: true, joints: true, regions: true };

/** What the user picked in the viewport. Indices refer to SceneDescription.bodies / .joints. */
export type ViewportSelection =
  | { kind: 'body'; index: number; id: string }
  | { kind: 'joint'; index: number; id: string };

export interface ViewportRendererOptions {
  /** Called when the user clicks/taps a body or joint (null = empty space). */
  onSelect: (sel: ViewportSelection | null) => void;
  reducedMotion: boolean;
}

/** Shape of src/viz LabViewport as consumed by the app. */
export interface ViewportRenderer {
  setScene(scene: SceneDescription | null): void;
  setFrame(frame: Frame): void;
  setOverlays(overlays: ViewportOverlays): void;
  /** Highlight a selection (optional). */
  setSelection?(sel: ViewportSelection | null): void;
  /** Re-measure the host element. */
  resize(): void;
  dispose(): void;
}

/** `host` is an empty, absolutely sized <div>; the renderer appends its own canvas. */
export type ViewportRendererFactory = (host: HTMLElement, opts: ViewportRendererOptions) => ViewportRenderer;

/**
 * Draws many small previews. Implementations should share one GL context (e.g.
 * render offscreen and drawImage into each 2D canvas) — browsers cap live WebGL
 * contexts at ~16, and a population grid may show 100+ tiles.
 */
export interface MiniPreviewRenderer {
  draw(canvas: HTMLCanvasElement, scene: SceneDescription, frame: Frame, opts: { accent?: string }): void;
  dispose?(): void;
}

export interface Renderers {
  main?: ViewportRendererFactory;
  mini?: MiniPreviewRenderer;
}
