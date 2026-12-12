/** Performance modes: pool sizing and worker throttling. */

export type PerfMode = 'battery' | 'balanced' | 'max';
export const PERF_MODES: readonly PerfMode[] = ['battery', 'balanced', 'max'];

export interface HardwareInfo {
  hardwareConcurrency?: number;
  /** navigator.deviceMemory (GiB), when exposed. */
  deviceMemory?: number;
  mobile?: boolean;
}

/** Worker-side duty cycle: run `sliceMs`, then sleep `sleepMs`. */
export interface Throttle { sliceMs: number; sleepMs: number }

export function detectHardware(): HardwareInfo {
  const nav = (typeof navigator !== 'undefined' ? navigator : undefined) as
    | (Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } })
    | undefined;
  if (!nav) return { hardwareConcurrency: 1 };
  const ua = typeof nav.userAgent === 'string' ? nav.userAgent : '';
  return {
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
    mobile: nav.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod|Mobile/i.test(ua),
  };
}

/** Upper bound of the balanced mode's pool (memory: each worker holds its own WASM heap). */
export const BALANCED_MAX = 8;

/** Number of evaluation workers for a perf mode. Always ≥ 1. */
export function poolSizeFor(mode: PerfMode, hw: HardwareInfo = detectHardware()): number {
  const cores = Math.max(1, Math.floor(hw.hardwareConcurrency ?? 2));
  let n: number;
  switch (mode) {
    case 'battery': return 1;
    // Balanced keeps one core for the UI thread and one for the live-view worker (2026-12-12; was ⌊cores/2⌋,
    // which left half of an 8-thread machine idle while evolving), at most BALANCED_MAX workers.
    case 'balanced': n = Math.min(BALANCED_MAX, Math.max(Math.floor(cores / 2), cores - 2)); break;
    case 'max': n = cores - 1; break;
    default: n = 1;
  }
  let cap = 16;
  if (hw.mobile) cap = mode === 'max' ? 4 : 2;
  if (hw.deviceMemory != null) {
    if (hw.deviceMemory <= 1) cap = Math.min(cap, 1);
    else if (hw.deviceMemory <= 2) cap = Math.min(cap, 2);
    else if (hw.deviceMemory <= 4) cap = Math.min(cap, 4);
  }
  return Math.max(1, Math.min(cap, n));
}

/** Worker duty cycle for a perf mode; `background` (tab hidden) throttles harder. */
export function throttleFor(mode: PerfMode, background = false): Throttle {
  if (background) return { sliceMs: 10, sleepMs: mode === 'max' ? 20 : 40 };
  switch (mode) {
    case 'battery': return { sliceMs: 10, sleepMs: 10 };
    case 'balanced': return { sliceMs: 40, sleepMs: 0 };
    case 'max': return { sliceMs: 100, sleepMs: 0 };
  }
}

/** Delay the controller inserts between generations. */
export function interGenerationDelayFor(mode: PerfMode, background: boolean): number {
  if (background) return 250;
  return mode === 'battery' ? 40 : 0;
}
