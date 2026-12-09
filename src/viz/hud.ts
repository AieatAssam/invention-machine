import type { Frame, SceneDescription } from '../core';
import type { HudData } from './types';

export function newHud(): HudData {
  return {
    time: 0, kinetic: 0, potential: 0, elastic: 0, actuatorEnergy: 0, actuatorPower: 0,
    com: { x: 0, y: 0 }, peakJointForce: 0, maxSpeed: 0, brokenJoints: 0, forceRef: 1, velocityScale: 1,
  };
}

/** Fill a reusable HudData from a frame (allocation-free). `com` must already be set by the caller. */
export function fillHud(h: HudData, scene: SceneDescription, frame: Frame, forceRef: number, velocityScale: number): HudData {
  const e = frame.energy;
  h.time = frame.time;
  h.kinetic = e[0] ?? 0; h.potential = e[1] ?? 0; h.elastic = e[2] ?? 0;
  h.actuatorEnergy = e[3] ?? 0; h.actuatorPower = e[4] ?? 0;
  let peak = 0, broken = 0;
  const J = frame.jointState;
  for (let i = 0; i < scene.joints.length; i++) {
    const f = Math.abs(J[i * 4] ?? 0);
    if (f > peak) peak = f;
    if ((J[i * 4 + 3] ?? 0) > 0.5) broken++;
  }
  let vmax = 0;
  const V = frame.velocities;
  for (let i = 0; i < scene.bodies.length; i++) {
    const s = Math.hypot(V[i * 3] ?? 0, V[i * 3 + 1] ?? 0);
    if (s > vmax) vmax = s;
  }
  h.peakJointForce = peak; h.brokenJoints = broken; h.maxSpeed = vmax;
  h.forceRef = forceRef; h.velocityScale = velocityScale;
  return h;
}
