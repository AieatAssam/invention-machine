/**
 * src/viz — public API (import only from this barrel).
 *
 *  LabViewport          Three.js instrument viewport (WebGL)
 *  Canvas2DViewport     same core API on Canvas2D (fallback when !LabViewport.isSupported())
 *  createViewport       picks the right one
 *  MiniViewport         many cheap animated previews (2D contexts + one shared ticker)
 *  renderThumbnail      stills via ONE shared offscreen WebGL context (or 2D)
 *  sceneFromGenome      genome → SceneDescription + static Frame, no physics
 *  sceneFromChallenge   challenge spec (+ optional genome at spawn) → scene + static frame
 */
export { LabViewport, type LabViewportOptions, type CameraMode } from './three/viewport';
export type { ViewMode } from './three/cameraRig';
export { Canvas2DViewport, type Canvas2DViewportOptions } from './canvas/viewport2d';
export { MiniViewport, replayBounds, type MiniViewportOptions } from './canvas/mini';
export { drawSchematic, contentBounds, fitView, pickBody2D, worldToScreen, Trail, type View2D, type SchematicOptions, type Ctx2D } from './canvas/schematic';
export { renderThumbnail, disposeThumbnailRenderer, type ThumbnailOptions } from './thumbnail';
export { sceneFromGenome, partShapes, partArea, type SceneFromGenomeOptions } from './sceneFromGenome';
export { sceneFromChallenge } from './sceneFromChallenge';
export { poseToMatrix, localToWorld, layerZ, machineCom, sampleReplay, createFrame } from './frameMath';
export { bodyOutline, bodyPieces, gearProfile, estimateTeeth, type BodyOutline, type OutlinePiece, type Finish } from './geometry/outline';
export { ACCENT, ENV, FINISH, REGION_COLOR, heatColor, logScale } from './palette';
export {
  DEFAULT_OVERLAYS,
  type OverlayOptions, type Quality, type PickResult, type HudData, type VizBody, type VizJoint, type SceneBodyHints, type SceneJointHints,
} from './types';

import { LabViewport, type LabViewportOptions } from './three/viewport';
import { Canvas2DViewport } from './canvas/viewport2d';

export function isSupported(): boolean { return LabViewport.isSupported(); }

/** Create a WebGL LabViewport when possible, else the Canvas2D fallback. */
export function createViewport(container: HTMLElement, opts: LabViewportOptions = {}): LabViewport | Canvas2DViewport {
  if (LabViewport.isSupported()) {
    try { return new LabViewport(container, opts); } catch { /* fall through */ }
  }
  const v = new Canvas2DViewport(container, { interactive: opts.interactive });
  if (opts.overlays) v.setOverlays(opts.overlays);
  return v;
}
