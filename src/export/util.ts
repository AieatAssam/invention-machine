/**
 * Small shared helpers for the export module: escaping, number formatting,
 * UTF-8, and a hardened JSON parse for untrusted input.
 */
import type { ValidationIssue } from '../core';

/** Escape a string for use in XML text content AND attribute values. Strips characters illegal in XML 1.0. */
export function escapeXml(value: unknown): string {
  const s = String(value);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ch = s[i];
    if (ch === '&') out += '&amp;';
    else if (ch === '<') out += '&lt;';
    else if (ch === '>') out += '&gt;';
    else if (ch === '"') out += '&quot;';
    else if (ch === "'") out += '&#39;';
    else if (c === 0x9 || c === 0xa || c === 0xd) out += ' ';
    else if (c < 0x20 || c === 0xfffe || c === 0xffff) continue; // illegal in XML 1.0
    else if (c >= 0xd800 && c <= 0xdbff) {
      // keep valid surrogate pairs, drop lone surrogates
      const n = s.charCodeAt(i + 1);
      if (n >= 0xdc00 && n <= 0xdfff) { out += ch + s[i + 1]; i++; }
    } else if (c >= 0xdc00 && c <= 0xdfff) continue;
    else out += ch;
  }
  return out;
}

/** Truncate untrusted strings for display. */
export function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, Math.max(0, max - 1)) + '…' : s;
}

export function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

/** Number → compact string with at most `digits` decimals, never "-0", never NaN. */
export function fmt(n: number, digits = 3): string {
  if (!Number.isFinite(n)) return '0';
  const r = Number(n.toFixed(digits));
  return Object.is(r, -0) ? '0' : String(r);
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: false });
export function utf8Encode(s: string): Uint8Array { return enc.encode(s); }
export function utf8Decode(b: Uint8Array): string { return dec.decode(b); }

export const DANGEROUS_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export interface SafeParseLimits {
  maxBytes: number;
  maxDepth: number;
  maxNodes: number;
  maxStringLength: number;
}

export const DEFAULT_PARSE_LIMITS: SafeParseLimits = {
  maxBytes: 1024 * 1024,
  maxDepth: 64,
  maxNodes: 200_000,
  maxStringLength: 100_000,
};

/**
 * Parse untrusted JSON text. Never throws. Enforces byte size, depth, node
 * count and string length caps, and strips prototype-polluting keys (reported
 * as warnings). The returned value only contains plain objects/arrays/primitives.
 */
export function safeJsonParse(
  text: unknown,
  limits: Partial<SafeParseLimits> = {},
): { ok: true; value: unknown; issues: ValidationIssue[] } | { ok: false; value: null; issues: ValidationIssue[] } {
  const L = { ...DEFAULT_PARSE_LIMITS, ...limits };
  const issues: ValidationIssue[] = [];
  if (typeof text !== 'string') {
    return { ok: false, value: null, issues: [{ severity: 'error', code: 'not-text', message: 'Input is not text.' }] };
  }
  // Quick upper bound before encoding: each UTF-16 unit is at most 3 UTF-8 bytes.
  if (text.length > L.maxBytes || (text.length * 3 > L.maxBytes && utf8Encode(text).length > L.maxBytes)) {
    return { ok: false, value: null, issues: [{ severity: 'error', code: 'too-large', message: `Input exceeds ${L.maxBytes} bytes.` }] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, value: null, issues: [{ severity: 'error', code: 'json-syntax', message: 'Invalid JSON: ' + clip(String((e as Error)?.message ?? e), 200) }] };
  }
  const res = sanitizeJsonValue(raw, L, issues);
  if (!res.ok) return { ok: false, value: null, issues };
  return { ok: true, value: res.value, issues };
}

/** Deep-copy a parsed JSON value applying caps; strips dangerous keys. */
export function sanitizeJsonValue(
  raw: unknown,
  limits: Partial<SafeParseLimits>,
  issues: ValidationIssue[],
): { ok: boolean; value: unknown } {
  const L = { ...DEFAULT_PARSE_LIMITS, ...limits };
  let nodes = 0;
  let failed = false;
  const fail = (code: string, message: string) => {
    if (!failed) issues.push({ severity: 'error', code, message });
    failed = true;
  };
  const walk = (v: unknown, depth: number, path: string): unknown => {
    if (failed) return null;
    if (++nodes > L.maxNodes) { fail('too-many-nodes', `JSON has more than ${L.maxNodes} values.`); return null; }
    if (depth > L.maxDepth) { fail('too-deep', `JSON nesting exceeds depth ${L.maxDepth}.`); return null; }
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'number') return v;
    if (typeof v === 'string') {
      if (v.length > L.maxStringLength) { fail('string-too-long', `String at ${path || '$'} exceeds ${L.maxStringLength} characters.`); return null; }
      return v;
    }
    if (Array.isArray(v)) {
      const out: unknown[] = new Array(v.length);
      for (let i = 0; i < v.length; i++) out[i] = walk(v[i], depth + 1, `${path}[${i}]`);
      return out;
    }
    if (typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as object)) {
        if (DANGEROUS_KEYS.has(k)) {
          issues.push({ severity: 'warning', code: 'dangerous-key', message: `Removed key "${k}".`, path: path ? `${path}.${k}` : k });
          continue;
        }
        Object.defineProperty(out, k, { value: walk((v as Record<string, unknown>)[k], depth + 1, path ? `${path}.${k}` : k), enumerable: true, writable: true, configurable: true });
      }
      return out;
    }
    fail('bad-type', `Unsupported value at ${path || '$'}.`);
    return null;
  };
  const value = walk(raw, 0, '');
  return { ok: !failed, value: failed ? null : value };
}

/** JSON replacer/reviver pair that round-trips NaN / ±Infinity as {"$num": "..."}. */
export function nonFiniteReplacer(_key: string, v: unknown): unknown {
  if (typeof v === 'number' && !Number.isFinite(v)) return { $num: Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity' };
  return v;
}
export function restoreNonFinite(v: unknown): unknown {
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = restoreNonFinite(v[i]); return v; }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 1 && keys[0] === '$num' && typeof o.$num === 'string') {
      if (o.$num === 'NaN') return NaN;
      if (o.$num === 'Infinity') return Infinity;
      if (o.$num === '-Infinity') return -Infinity;
    }
    for (const k of keys) o[k] = restoreNonFinite(o[k]);
  }
  return v;
}
