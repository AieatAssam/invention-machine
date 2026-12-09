/**
 * Allocation-free pose / frame math shared by every renderer.
 */
import type { Frame, Replay, SceneDescription } from '../core';

/**
 * Write a column-major 4×4 matrix (Three.js `Matrix4.elements` layout) for a
 * planar pose (x, y, angle) placed at depth z. Optional uniform depth scale
 * `sz` scales the z axis only (used for layer flattening).
 */
export function poseToMatrix(x: number, y: number, angle: number, z: number, out: { [i: number]: number }, sz = 1): void {
  const c = Math.cos(angle), s = Math.sin(angle);
  out[0] = c; out[1] = s; out[2] = 0; out[3] = 0;
  out[4] = -s; out[5] = c; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = sz; out[11] = 0;
  out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
}

/** Transform a body-local point by the pose of body `i` in a transforms array. Writes into `out`. */
export function localToWorld(transforms: ArrayLike<number>, i: number, lx: number, ly: number, out: { x: number; y: number }): void {
  if (i < 0) { out.x = lx; out.y = ly; return; }
  const x = transforms[i * 3], y = transforms[i * 3 + 1], a = transforms[i * 3 + 2];
  const c = Math.cos(a), s = Math.sin(a);
  out.x = x + c * lx - s * ly;
  out.y = y + s * lx + c * ly;
}

/** Map a collision layer (0..3) to a z offset. */
export function layerZ(layer: number, pitch: number): number {
  const l = Number.isFinite(layer) ? Math.max(0, Math.min(3, layer)) : 0;
  return (l - 1.5) * pitch;
}

/** Mass-weighted centre of mass of machine bodies. Returns total mass (0 if none). */
export function machineCom(scene: SceneDescription, transforms: ArrayLike<number>, out: { x: number; y: number }): number {
  let m = 0, sx = 0, sy = 0;
  for (const b of scene.bodies) {
    if (b.source !== 'machine') continue;
    const w = b.mass > 0 ? b.mass : 1;
    sx += transforms[b.index * 3] * w; sy += transforms[b.index * 3 + 1] * w; m += w;
  }
  if (m > 0) { out.x = sx / m; out.y = sy / m; }
  return m;
}

/**
 * Fill `frame` (whose arrays must be pre-sized) with replay frame `i`,
 * linearly interpolating towards i+1 by `t` (0..1). Allocation-free.
 */
export function sampleReplay(replay: Replay, i: number, frame: Frame, t = 0): void {
  const nb = replay.scene.bodies.length;
  const nj = replay.scene.joints.length;
  const fc = Math.max(1, replay.frameCount);
  const a = Math.max(0, Math.min(fc - 1, Math.floor(i)));
  const b = Math.min(fc - 1, a + 1);
  const f = b === a ? 0 : Math.max(0, Math.min(1, t));
  const tr = replay.transforms, out = frame.transforms, vel = frame.velocities;
  const dtInv = replay.frameDt > 0 ? 1 / replay.frameDt : 0;
  for (let k = 0; k < nb * 3; k++) {
    const va = tr[a * nb * 3 + k], vb = tr[b * nb * 3 + k];
    if (k % 3 === 2) {
      // shortest-arc angle interpolation
      let d = vb - va;
      if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
      out[k] = va + d * f;
      if (vel.length > k) vel[k] = b === a ? 0 : d * dtInv;
    } else {
      out[k] = va + (vb - va) * f;
      if (vel.length > k) vel[k] = b === a ? 0 : (vb - va) * dtInv;
    }
  }
  for (let k = 0; k < 5 && k < frame.energy.length; k++) {
    const ea = replay.energy[a * 5 + k] ?? 0, eb = replay.energy[b * 5 + k] ?? 0;
    frame.energy[k] = ea + (eb - ea) * f;
  }
  if (replay.jointState && frame.jointState.length >= nj * 4) {
    const src = replay.jointState;
    for (let k = 0; k < nj * 4; k++) frame.jointState[k] = src[a * nj * 4 + k] ?? 0;
  } else {
    frame.jointState.fill(0);
  }
  frame.time = (a + f) * replay.frameDt;
}

/** Allocate an empty frame sized for a scene. */
export function createFrame(scene: SceneDescription): Frame {
  return {
    time: 0,
    transforms: new Float32Array(scene.bodies.length * 3),
    velocities: new Float32Array(scene.bodies.length * 3),
    jointState: new Float32Array(scene.joints.length * 4),
    contacts: new Float32Array(0),
    energy: new Float32Array(5),
  };
}
