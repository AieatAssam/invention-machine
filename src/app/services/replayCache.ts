/**
 * Byte-budgeted LRU for recorded replays (population previews and full-rate replays), M3.
 *
 * A replay is `scene` (a JSON-like description: bodies with their shapes, joints, regions…) plus
 * typed-array frames. The old caches were bounded by ENTRY COUNT (600 previews), and every entry
 * held its own structured-clone copy of the scene: with a valid maximum-size imported challenge
 * (≈400 KB of terrain per scene, ≈1.3 MiB per preview) that is ≈0.8 GiB of JS heap.
 *
 * Here:
 *  - the budget is in BYTES (typed-array byteLength exactly; scenes by a structural estimate),
 *    default ≈96 MiB on desktops and less on low-memory / mobile devices (`replayBudgetBytes`);
 *  - eviction is least-recently-used across all groups, plus optional per-group entry caps;
 *  - scenes are interned: ONE scene object per (challenge, genome) is shared by every entry that
 *    recorded an identical scene, and the static world bodies' shape arrays (terrain polylines,
 *    heightfields — the heavy part) are shared across genomes of the same challenge. Shared parts
 *    are counted once and freed when their last entry is evicted.
 *
 * Interned scenes are shared, so they must be treated as immutable (the renderers only read them).
 */
import type { Replay, SceneBody, SceneDescription } from '@/core';

const MiB = 1024 * 1024;
/** Per-entry bookkeeping overhead (object headers, map slot, small fields). */
const ENTRY_OVERHEAD = 256;

// ───────────────────────────── budget ─────────────────────────────

export interface DeviceHints {
  /** navigator.deviceMemory (GiB, coarse: 0.25 … 8). */
  deviceMemory?: number;
  userAgent?: string;
  /** (pointer: coarse) matches — touch-first device. */
  coarsePointer?: boolean;
}

export function deviceHints(): DeviceHints {
  const nav = (typeof navigator !== 'undefined' ? navigator : undefined) as (Navigator & { deviceMemory?: number }) | undefined;
  let coarsePointer = false;
  try { coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches; } catch { /* no media queries */ }
  return { deviceMemory: nav?.deviceMemory, userAgent: nav?.userAgent, coarsePointer };
}

/**
 * Replay-cache budget: 96 MiB on a desktop; on devices reporting little memory ≈12 MiB per GiB
 * (minimum 16 MiB); mobile / touch-first devices at most 48 MiB (mobile browsers kill big tabs).
 */
export function replayBudgetBytes(h: DeviceHints = deviceHints()): number {
  let budget = 96 * MiB;
  if (typeof h.deviceMemory === 'number' && Number.isFinite(h.deviceMemory) && h.deviceMemory > 0) {
    budget = Math.min(budget, Math.max(16 * MiB, Math.round(h.deviceMemory * 12 * MiB)));
  }
  if (h.coarsePointer || /Android|iPhone|iPad|iPod|Mobile/i.test(h.userAgent ?? '')) budget = Math.min(budget, 48 * MiB);
  return budget;
}

// ───────────────────────────── sizes & equality ─────────────────────────────

/** Structural size estimate of a JSON-like value (V8-ish: 8 B per number slot, headers, strings). */
export function estimateBytes(v: unknown, depth = 0): number {
  if (v === null || v === undefined) return 8;
  switch (typeof v) {
    case 'number': return 8;
    case 'boolean': return 4;
    case 'string': return 16 + 2 * v.length;
    case 'object': {
      if (depth > 24) return 64;
      if (ArrayBuffer.isView(v)) return 64 + v.byteLength;
      if (Array.isArray(v)) { let n = 16 + 8 * v.length; for (const x of v) if (x !== null && typeof x === 'object' || typeof x === 'string') n += estimateBytes(x, depth + 1); return n; }
      let n = 32;
      for (const k in v as Record<string, unknown>) {
        const x = (v as Record<string, unknown>)[k];
        n += 16 + (x !== null && (typeof x === 'object' || typeof x === 'string') ? estimateBytes(x, depth + 1) : 0);
      }
      return n;
    }
    default: return 8;
  }
}

/** Structural equality of JSON-like values (reference-equal sub-trees short-circuit). */
export function deepEqual(a: unknown, b: unknown, depth = 0): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return typeof a === 'number' && Number.isNaN(a) && Number.isNaN(b);
  if (depth > 32) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i], depth + 1)) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a as object), kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.hasOwn(b as object, k) || !deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth + 1)) return false;
  return true;
}

const isWorld = (b: SceneBody) => b.source !== 'machine';

// ───────────────────────────── scene interning ─────────────────────────────

interface ShapeRec { key: string; shapes: SceneBody['shapes']; bytes: number; refs: number }
interface SceneRec { key: string; scene: SceneDescription; bytes: number; refs: number; shapeRecs: ShapeRec[] }

/** Shares identical scenes (and identical world-body shape arrays) between cache entries, with refcounts. */
export class SceneStore {
  private readonly scenes = new Map<string, SceneRec[]>();
  private readonly shapes = new Map<string, ShapeRec[]>();
  /** Bytes of all live interned scenes and shape arrays (each counted once). */
  bytes = 0;

  get sceneCount(): number { let n = 0; for (const l of this.scenes.values()) n += l.length; return n; }
  get shapeCount(): number { let n = 0; for (const l of this.shapes.values()) n += l.length; return n; }

  acquire(scene: SceneDescription): SceneRec {
    // 1. world bodies → pooled shape arrays (found, not yet referenced)
    const found: (ShapeRec | null)[] = [];
    let changed = false;
    const bodies = scene.bodies.map((b) => {
      if (!isWorld(b)) { found.push(null); return b; }
      const k = `${scene.challengeId}\0${b.source}\0${b.id}`;
      const hit = this.shapes.get(k)?.find((r) => r.shapes === b.shapes || deepEqual(r.shapes, b.shapes)) ?? null;
      found.push(hit);
      if (hit && hit.shapes !== b.shapes) { changed = true; return { ...b, shapes: hit.shapes }; }
      return b;
    });
    const candidate: SceneDescription = changed ? { ...scene, bodies } : scene;
    // 2. an identical scene for this (challenge, genome)?
    const key = `${scene.challengeId}\0${scene.genomeId ?? ''}`;
    const list = this.scenes.get(key) ?? [];
    const same = list.find((r) => r.scene === candidate || deepEqual(r.scene, candidate));
    if (same) { same.refs++; return same; }
    // 3. new scene: reference (or create) its world shape arrays; count the rest once
    const shapeRecs: ShapeRec[] = [];
    candidate.bodies.forEach((b, i) => {
      if (!isWorld(b)) return;
      let r = found[i];
      if (!r) {
        const k = `${scene.challengeId}\0${b.source}\0${b.id}`;
        r = { key: k, shapes: b.shapes, bytes: estimateBytes(b.shapes), refs: 0 };
        (this.shapes.get(k) ?? this.shapes.set(k, []).get(k)!).push(r);
        this.bytes += r.bytes;
      }
      r.refs++;
      shapeRecs.push(r);
    });
    const own = estimateBytes({ ...candidate, bodies: candidate.bodies.map((b) => (isWorld(b) ? { ...b, shapes: [] } : b)) });
    const rec: SceneRec = { key, scene: candidate, bytes: own, refs: 1, shapeRecs };
    list.push(rec);
    this.scenes.set(key, list);
    this.bytes += own;
    return rec;
  }

  release(rec: SceneRec): void {
    if (--rec.refs > 0) return;
    const list = this.scenes.get(rec.key);
    if (list) { const i = list.indexOf(rec); if (i >= 0) list.splice(i, 1); if (!list.length) this.scenes.delete(rec.key); }
    this.bytes -= rec.bytes;
    for (const s of rec.shapeRecs) {
      if (--s.refs > 0) continue;
      const l = this.shapes.get(s.key);
      if (l) { const i = l.indexOf(s); if (i >= 0) l.splice(i, 1); if (!l.length) this.shapes.delete(s.key); }
      this.bytes -= s.bytes;
    }
  }
}

// ───────────────────────────── the cache ─────────────────────────────

export function replayFrameBytes(r: Replay): number {
  return (r.transforms?.byteLength ?? 0) + (r.energy?.byteLength ?? 0) + (r.jointState?.byteLength ?? 0) + ENTRY_OVERHEAD;
}

interface Entry { replay: Replay; bytes: number; group: string; scene: SceneRec }

export interface ReplayCacheOptions {
  maxBytes: number;
  /** Optional per-group entry caps (e.g. { preview: 600, replay: 24 }). */
  maxEntries?: Record<string, number>;
}

export class ReplayCache {
  private readonly m = new Map<string, Entry>();
  private readonly store = new SceneStore();
  private frameBytes = 0;
  private readonly groupCounts = new Map<string, number>();

  constructor(private readonly opts: ReplayCacheOptions) {}

  /** Total accounted bytes: frames of every entry + each shared scene / shape array once. */
  get bytes(): number { return this.frameBytes + this.store.bytes; }
  get size(): number { return this.m.size; }
  get maxBytes(): number { return this.opts.maxBytes; }
  /** Introspection for tests / diagnostics. */
  stats() { return { entries: this.m.size, bytes: this.bytes, frameBytes: this.frameBytes, sceneBytes: this.store.bytes, scenes: this.store.sceneCount, shapeArrays: this.store.shapeCount }; }

  has(key: string): boolean { return this.m.has(key); }

  get(key: string): Replay | undefined {
    const e = this.m.get(key);
    if (!e) return undefined;
    this.m.delete(key); this.m.set(key, e); // most recently used
    return e.replay;
  }

  /** Store a replay; returns the cached copy (same frames, interned scene) — use it instead of the original. */
  set(key: string, replay: Replay, group = 'default'): Replay {
    this.delete(key);
    const scene = this.store.acquire(replay.scene);
    const stored: Replay = scene.scene === replay.scene ? replay : { ...replay, scene: scene.scene };
    const e: Entry = { replay: stored, bytes: replayFrameBytes(replay), group, scene };
    this.m.set(key, e);
    this.frameBytes += e.bytes;
    this.groupCounts.set(group, (this.groupCounts.get(group) ?? 0) + 1);
    this.evict(key);
    return stored;
  }

  delete(key: string): boolean {
    const e = this.m.get(key);
    if (!e) return false;
    this.m.delete(key);
    this.frameBytes -= e.bytes;
    this.groupCounts.set(e.group, (this.groupCounts.get(e.group) ?? 1) - 1);
    this.store.release(e.scene);
    return true;
  }

  deleteWhere(pred: (k: string) => boolean): void { for (const k of [...this.m.keys()]) if (pred(k)) this.delete(k); }

  clear(): void { for (const k of [...this.m.keys()]) this.delete(k); }

  /** LRU eviction until within budget. The entry just inserted (`keep`) survives even if it alone exceeds the budget. */
  private evict(keep: string): void {
    const caps = this.opts.maxEntries ?? {};
    for (const [group, cap] of Object.entries(caps)) {
      if ((this.groupCounts.get(group) ?? 0) <= cap) continue;
      for (const [k, e] of this.m) {
        if ((this.groupCounts.get(group) ?? 0) <= cap) break;
        if (e.group === group && k !== keep) this.delete(k);
      }
    }
    if (this.bytes <= this.opts.maxBytes) return;
    for (const k of [...this.m.keys()]) {
      if (this.bytes <= this.opts.maxBytes) break;
      if (k !== keep) this.delete(k);
    }
  }
}
