/** Small scheduling helpers shared by hosts, the main-thread fallback and the controller. */

export interface Clock {
  now(): number;
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
}

export const realClock: Clock = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/**
 * A clock that advances only while work runs inside `run()` — time spent sleeping (throttle duty
 * cycle), paused, backgrounded or waiting for the event loop is excluded. Evaluation time limits
 * measured with it depend on how much work was done, not on how long a hidden tab was throttled.
 */
export class BusyClock {
  private acc = 0;
  private since: number | null = null;
  constructor(private readonly base: () => number = realClock.now) {}
  /** Busy milliseconds so far (includes the running slice). */
  readonly now = (): number => this.acc + (this.since == null ? 0 : this.base() - this.since);
  run<T>(f: () => T): T {
    if (this.since != null) return f(); // re-entrant: already counting
    const t = this.base();
    this.since = t;
    try { return f(); } finally { this.acc += this.base() - t; this.since = null; }
  }
}

const isNode = typeof process !== 'undefined' && !!(process as { versions?: { node?: string } }).versions?.node;

/** Yield to the event loop as cheaply as possible (MessageChannel in browsers avoids the 4 ms timer clamp). */
export function yieldToEventLoop(): Promise<void> {
  if (!isNode && typeof MessageChannel !== 'undefined') {
    return new Promise((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => { ch.port1.close(); resolve(); };
      ch.port2.postMessage(0);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function sleep(ms: number, clock: Clock = realClock): Promise<void> {
  if (ms <= 0) return yieldToEventLoop();
  return new Promise((resolve) => clock.setTimeout(resolve, ms));
}

/** A resettable gate: `wait()` resolves while open. */
export class Gate {
  private openState = true;
  private waiters: (() => void)[] = [];
  get isOpen(): boolean { return this.openState; }
  open(): void { this.openState = true; for (const w of this.waiters.splice(0)) w(); }
  close(): void { this.openState = false; }
  wait(): Promise<void> { return this.openState ? Promise.resolve() : new Promise((r) => this.waiters.push(r)); }
}
