/**
 * src/viz — public API (import only from this barrel).
 *
 *  loadLabViewport      lazily loads the Three.js instrument viewport (WebGL) — three.js is a
 *                       separate chunk, fetched only when a 3D view is actually wanted (M6)
 *  Canvas2DViewport     same core API on Canvas2D (fallback when !isSupported())
 *  createViewport       picks the right one (async: may load the 3D chunk)
 *  MiniViewport         many cheap animated previews (2D contexts + one shared ticker)
 *  renderThumbnail      stills via ONE shared offscreen WebGL context (or 2D)
 *  sceneFromGenome      genome → SceneDescription + static Frame, no physics
 *  sceneFromChallenge   challenge spec (+ optional genome at spawn) → scene + static frame
 */
// Type-only: importing the class value from this barrel would pull three.js into the importer's chunk.
export type { LabViewport, LabViewportOptions, CameraMode } from './three/viewport';
export type { ViewMode } from './three/cameraRig';
export { Canvas2DViewport, type Canvas2DViewportOptions } from './canvas/viewport2d';
export { MiniViewport, replayBounds, type MiniViewportOptions } from './canvas/mini';
export { drawSchematic, contentBounds, fitView, pickBody2D, worldToScreen, Trail, type View2D, type SchematicOptions, type Ctx2D } from './canvas/schematic';
export { renderThumbnail, disposeThumbnailRenderer, type ThumbnailOptions } from './thumbnail';
export { sceneFromGenome, partShapes, partArea, type SceneFromGenomeOptions } from './sceneFromGenome';
export { webglSupported } from './webgl';
export { sceneFromChallenge } from './sceneFromChallenge';
export { poseToMatrix, localToWorld, layerZ, machineCom, sampleReplay, createFrame } from './frameMath';
export { bodyOutline, bodyPieces, gearProfile, estimateTeeth, type BodyOutline, type OutlinePiece, type Finish } from './geometry/outline';
export { ACCENT, ENV, FINISH, REGION_COLOR, heatColor, logScale } from './palette';
export {
  DEFAULT_OVERLAYS,
  type OverlayOptions, type Quality, type PickResult, type HudData, type VizBody, type VizJoint, type SceneBodyHints, type SceneJointHints,
} from './types';

import type { LabViewport, LabViewportOptions } from './three/viewport';
import { Canvas2DViewport } from './canvas/viewport2d';
import { webglSupported } from './webgl';

/** True when a WebGL context can be created (does not load three.js). */
export function isSupported(): boolean { return webglSupported(); }

let labViewportModule: Promise<typeof import('./three/viewport')> | null = null;

/**
 * The Three.js viewport class, loaded on demand (its own chunk with three.js). Resolves to the
 * same class every time; a failed load (e.g. offline before the chunk was cached) can be retried.
 */
export function loadLabViewport(): Promise<typeof LabViewport> {
  labViewportModule ??= import('./three/viewport').catch((e) => { labViewportModule = null; throw e; });
  return labViewportModule.then((m) => m.LabViewport);
}

/** Create a WebGL LabViewport when possible, else the Canvas2D fallback. */
export async function createViewport(container: HTMLElement, opts: LabViewportOptions = {}): Promise<LabViewport | Canvas2DViewport> {
  if (webglSupported()) {
    try { return new (await loadLabViewport())(container, opts); } catch { /* fall through */ }
  }
  const v = new Canvas2DViewport(container, { interactive: opts.interactive });
  if (opts.overlays) v.setOverlays(opts.overlays);
  return v;
}
