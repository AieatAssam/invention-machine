import type { Frame } from '@/core';

/** Latest frame of the featured viewport, for panels that sample it (inspector, HUD). */
type L = (f: Frame) => void;
const listeners = new Set<L>();
let latest: Frame | null = null;

export const frameBus = {
  publish(f: Frame) { latest = f; listeners.forEach((l) => l(f)); },
  subscribe(l: L) { listeners.add(l); return () => { listeners.delete(l); }; },
  latest: () => latest,
  clear() { latest = null; },
};
