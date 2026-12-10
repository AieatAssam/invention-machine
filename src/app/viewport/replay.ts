import type { Frame, Replay } from '@/core';

const EMPTY = new Float32Array(0);

/**
 * Build a renderable Frame from a recorded Replay at frame `index` (fractional indices are floored).
 *
 * Replays record transforms, energy and (usually) joint state only. Body velocities are derived here
 * from successive recorded transforms (central difference, shortest-arc for angles) so the Velocity
 * overlay works in Replay mode. Contacts are not recorded: they come from a re-simulation
 * (see `withPhysics`) or stay empty.
 */
export function replayFrame(replay: Replay, index: number, opts: { velocities?: boolean } = {}): Frame {
  const n = Math.max(1, replay.frameCount);
  const i = Math.max(0, Math.min(n - 1, Math.floor(index)));
  const nb = replay.scene.bodies.length, nj = replay.scene.joints.length;
  return {
    time: i * replay.frameDt,
    transforms: replay.transforms.subarray(i * nb * 3, (i + 1) * nb * 3),
    velocities: opts.velocities === false ? EMPTY : replayVelocities(replay, i),
    jointState: replay.jointState ? replay.jointState.subarray(i * nj * 4, (i + 1) * nj * 4) : EMPTY,
    contacts: EMPTY,
    energy: replay.energy.subarray(i * 5, (i + 1) * 5),
  };
}

/** [vx, vy, ω] × bodies at recorded frame i, by finite differences of the recorded poses. */
export function replayVelocities(replay: Replay, i: number): Float32Array {
  const nb = replay.scene.bodies.length;
  const n = replay.frameCount;
  const out = new Float32Array(nb * 3);
  if (n < 2 || !(replay.frameDt > 0)) return out;
  const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
  if (b === a) return out;
  const inv = 1 / ((b - a) * replay.frameDt);
  const tr = replay.transforms;
  for (let k = 0; k < nb * 3; k++) {
    const pa = tr[a * nb * 3 + k], pb = tr[b * nb * 3 + k];
    if (!Number.isFinite(pa) || !Number.isFinite(pb)) continue;
    let d = pb - pa;
    if (k % 3 === 2) d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    out[k] = d * inv;
  }
  return out;
}

export function replayDuration(replay: Replay): number {
  return Math.max(0, (replay.frameCount - 1) * replay.frameDt);
}

/**
 * Scored time of a replay frame expressed on the simulation clock. Recording starts with the first
 * scored step (sim time = one timestep), so replay time t corresponds to sim time t + dt.
 */
export function replayToSimTime(replay: Replay, t: number): number {
  return t + (replay.scene.dt > 0 ? replay.scene.dt : 0);
}

/** How far (s) a re-simulated frame may be from the replay instant and still be drawn with it. */
export function physicsTolerance(replay: Replay): number {
  return Math.max(0.1, 2 * replay.frameDt);
}

/**
 * Merge a re-simulated frame (same genome, seed and variation, from the live simulator) into a replay
 * frame: contacts, exact velocities, joint state when the replay has none, and controller signals.
 * The replay's poses stay authoritative. A re-simulated frame further than `physicsTolerance` from the
 * replay instant is ignored (its contacts would be drawn in the wrong place).
 */
export function withPhysics(replay: Replay, base: Frame, sim: Frame | null, tolerance = physicsTolerance(replay)): Frame {
  if (!sim || sim.transforms.length !== base.transforms.length) return base;
  if (Math.abs(sim.time - replayToSimTime(replay, base.time)) > tolerance) return base;
  return {
    ...base,
    velocities: sim.velocities.length === base.transforms.length ? sim.velocities : base.velocities,
    jointState: base.jointState.length ? base.jointState : sim.jointState,
    contacts: sim.contacts,
    signals: sim.signals,
  };
}

/** Small LRU for preview replays keyed by genome id. */
export class LruCache<V> {
  private map = new Map<string, V>();
  constructor(private readonly capacity: number) {}
  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v !== undefined) { this.map.delete(key); this.map.set(key, v); }
    return v;
  }
  set(key: string, v: V): void {
    this.map.delete(key); this.map.set(key, v);
    while (this.map.size > this.capacity) this.map.delete(this.map.keys().next().value as string);
  }
  get size(): number { return this.map.size; }
}
