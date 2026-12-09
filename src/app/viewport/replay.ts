import type { Frame, Replay } from '@/core';

const EMPTY = new Float32Array(0);

/** Build a renderable Frame from a recorded Replay (no velocities/contacts — those come from live sessions). */
export function replayFrame(replay: Replay, index: number): Frame {
  const i = Math.max(0, Math.min(replay.frameCount - 1, Math.floor(index)));
  const nb = replay.scene.bodies.length, nj = replay.scene.joints.length;
  return {
    time: i * replay.frameDt,
    transforms: replay.transforms.subarray(i * nb * 3, (i + 1) * nb * 3),
    velocities: EMPTY,
    jointState: replay.jointState ? replay.jointState.subarray(i * nj * 4, (i + 1) * nj * 4) : EMPTY,
    contacts: EMPTY,
    energy: replay.energy.subarray(i * 5, (i + 1) * 5),
  };
}

export function replayDuration(replay: Replay): number {
  return Math.max(0, (replay.frameCount - 1) * replay.frameDt);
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
