/**
 * Dev-only capture page (vite dev server: /src/viz/demo/capture.html, not part of the build).
 * Renders a recorded simulation — `./capture.json` = { scene: SceneDescription, frames: Frame[] with plain
 * arrays } — at one frame, for screenshots of real machines. Query params: ?frame=N · ?view=2d ·
 * ?renderer=2d (Canvas2D fallback) · ?fit=machine · ?off=labels,… · ?on=…
 */
import { Canvas2DViewport, createViewport, loadLabViewport, type LabViewport, type OverlayOptions } from '../index';
import type { Frame, SceneDescription } from '../../core';

const q = new URLSearchParams(location.search);
const data = (await (await fetch(q.get('src') ?? './capture.json')).json()) as { scene: SceneDescription; frames: Record<string, number[] | number>[] };
const stage = document.getElementById('stage')!;
const LabViewportClass = await loadLabViewport();
const vp: LabViewport | Canvas2DViewport = q.get('renderer') === '2d'
  ? new Canvas2DViewport(stage)
  : await createViewport(stage, { quality: 'high', mode: q.get('view') === '2d' ? '2d' : '3d' });
const ov: Partial<OverlayOptions> = { velocities: false, forces: false, trails: false };
for (const k of (q.get('on') ?? '').split(',').filter(Boolean)) (ov as Record<string, boolean>)[k] = true;
for (const k of (q.get('off') ?? '').split(',').filter(Boolean)) (ov as Record<string, boolean>)[k] = false;
vp.setOverlays(ov);
vp.setScene(data.scene);
const toFrame = (f: Record<string, number[] | number>): Frame => ({
  time: f.time as number,
  transforms: Float32Array.from(f.transforms as number[]),
  velocities: Float32Array.from(f.velocities as number[]),
  jointState: Float32Array.from(f.jointState as number[]),
  contacts: Float32Array.from((f.contacts as number[]) ?? []),
  energy: Float32Array.from(f.energy as number[]),
});
const idx = Math.min(data.frames.length - 1, Number(q.get('frame') ?? data.frames.length - 1));
for (let i = 0; i <= idx; i++) vp.setFrame(toFrame(data.frames[i]));
if (vp instanceof LabViewportClass) (vp as LabViewport).fitScene(false, q.get('fit') === 'machine' ? 'machine' : 'scene');
else vp.fitScene();
document.body.dataset.ready = '1';
