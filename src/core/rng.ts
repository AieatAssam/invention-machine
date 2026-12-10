/**
 * Deterministic, serialisable PRNG (sfc32). ALL randomness in genome
 * generation, evolution and challenge variation MUST flow through this —
 * never Math.random() — so seeded runs are reproducible.
 */
export interface RngState { a: number; b: number; c: number; d: number }

export class Rng {
  private a: number; private b: number; private c: number; private d: number;

  constructor(seed: number | RngState) {
    if (typeof seed === 'number') {
      // splitmix32 seeding
      let s = seed >>> 0;
      const next = () => {
        s = (s + 0x9e3779b9) >>> 0;
        let z = s;
        z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
        z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
        return (z ^ (z >>> 15)) >>> 0;
      };
      this.a = next(); this.b = next(); this.c = next(); this.d = next();
      for (let i = 0; i < 12; i++) this.nextU32();
    } else {
      this.a = seed.a >>> 0; this.b = seed.b >>> 0; this.c = seed.c >>> 0; this.d = seed.d >>> 0;
    }
  }

  getState(): RngState { return { a: this.a, b: this.b, c: this.c, d: this.d }; }

  nextU32(): number {
    const t = (((this.a + this.b) >>> 0) + this.d) >>> 0;
    this.d = (this.d + 1) >>> 0;
    this.a = (this.b ^ (this.b >>> 9)) >>> 0;
    this.b = (this.c + (this.c << 3)) >>> 0;
    this.c = ((this.c << 21) | (this.c >>> 11)) >>> 0;
    this.c = (this.c + t) >>> 0;
    return t;
  }

  /** Uniform in [0, 1). */
  next(): number { return this.nextU32() / 4294967296; }
  /** Uniform in [lo, hi). */
  range(lo: number, hi: number): number { return lo + (hi - lo) * this.next(); }
  /** Integer in [lo, hi] inclusive. */
  int(lo: number, hi: number): number { return lo + Math.floor(this.next() * (hi - lo + 1)); }
  bool(p = 0.5): boolean { return this.next() < p; }
  /** Standard normal (Box–Muller). */
  gauss(mean = 0, sd = 1): number {
    let u = 0; while (u === 0) u = this.next();
    const v = this.next();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  pick<T>(arr: readonly T[]): T { return arr[Math.floor(this.next() * arr.length)]; }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  /** Short deterministic id, e.g. "p-3f9a1c2e". */
  id(prefix = 'x'): string { return `${prefix}-${this.nextU32().toString(16).padStart(8, '0')}`; }
  /** Independent child stream. */
  fork(): Rng { return new Rng(this.nextU32()); }
}

/** Stable 32-bit hash of a string (FNV-1a) — for deriving seeds. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
