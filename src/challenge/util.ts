/**
 * Small, dependency-free helpers shared by the challenge module.
 * Everything here is safe to call on untrusted values.
 */

export type IssueSeverity = 'error' | 'warning';

/** One validation finding. `path` is a JSON path such as `$.objects[2].pose.x`. */
export interface ValidationIssue {
  severity: IssueSeverity;
  path: string;
  message: string;
  /** Concrete suggestion for fixing it (written for humans and AI assistants). */
  hint?: string;
}

/** Keys that are never accepted anywhere in imported data (prototype-pollution guard). */
export const FORBIDDEN_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];

export function isForbiddenKey(k: string): boolean {
  return k === '__proto__' || k === 'constructor' || k === 'prototype';
}

const hasOwnProp = Object.prototype.hasOwnProperty;
export function hasOwn(o: object, k: string): boolean {
  return hasOwnProp.call(o, k);
}

/** Plain JSON-like object (prototype Object.prototype or null). */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

export function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Identifier pattern for ids, material names, tags used in expressions. No dots/colons (they are path/ref separators). */
export const ID_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
export const ID_PATTERN_SOURCE = '^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$';
/** Ids with special meaning in references; objects/regions/etc. may not use them. */
export const RESERVED_IDS: readonly string[] = ['ground', 'machine', 'terrain', '__proto__', 'constructor', 'prototype'];

/** Render a path segment for a property key. */
export function keyPath(base: string, key: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return `${base}.${key}`;
  const shown = key.length > 40 ? key.slice(0, 40) + '…' : key;
  return `${base}[${JSON.stringify(shown)}]`;
}

/** Human-readable type of an untrusted value. */
export function describeType(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'NaN';
    if (!Number.isFinite(v)) return 'Infinity (number too large, e.g. 1e999)';
    return 'number';
  }
  if (typeof v === 'object') return isPlainObject(v) ? 'object' : 'non-plain object';
  return typeof v;
}

/** Short preview of an untrusted value for messages (bounded length). */
export function preview(v: unknown): string {
  try {
    if (typeof v === 'string') return JSON.stringify(v.length > 40 ? v.slice(0, 40) + '…' : v);
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) return String(v);
    if (Array.isArray(v)) return `array(${v.length})`;
    return describeType(v);
  } catch {
    return '?';
  }
}

/** Levenshtein distance, capped (for did-you-mean hints). */
export function editDistance(a: string, b: string, cap = 8): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  if (a.length > 64 || b.length > 64) return cap + 1;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const c = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

export function didYouMean(input: string, candidates: Iterable<string>): string | undefined {
  if (typeof input !== 'string' || input.length > 64) return undefined;
  let best: string | undefined;
  let bestD = Infinity;
  const lower = input.toLowerCase();
  for (const c of candidates) {
    const d = c.toLowerCase() === lower ? 0 : editDistance(input, c, 3);
    if (d < bestD) { bestD = d; best = c; }
  }
  return bestD <= Math.max(1, Math.min(3, Math.floor(input.length / 3))) ? best : undefined;
}

export function listPreview(items: readonly string[], max = 12): string {
  if (items.length === 0) return '(none)';
  const shown = items.slice(0, max).map((s) => `"${s}"`).join(', ');
  return items.length > max ? `${shown}, … (${items.length} total)` : shown;
}

/** Deep clone of JSON-compatible data, skipping forbidden keys. Assumes acyclic validated data. */
export function cloneJson<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => cloneJson(x)) as unknown as T;
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object)) {
      if (isForbiddenKey(k)) continue;
      const x = (v as Record<string, unknown>)[k];
      if (x === undefined) continue;
      out[k] = cloneJson(x);
    }
    return out as T;
  }
  return v;
}

/** UTF-8 byte length of a string without allocating. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
