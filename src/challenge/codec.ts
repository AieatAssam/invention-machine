/**
 * Share-by-URL codec: challenge JSON → DEFLATE (fflate) → base64url, with a
 * version prefix ("c1."). Decoding enforces input and decompressed size caps
 * (zip-bomb guard, streaming inflate aborts as soon as the cap is exceeded)
 * and ALWAYS validates the result.
 */
import { deflateSync, Inflate } from 'fflate';
import { CHALLENGE_LIMITS, type ChallengeSpec } from '../core';
import { validateChallenge, type ChallengeValidationResult } from './validate';

export const FRAGMENT_PREFIX = 'c1.';
/** Max length of an encoded fragment (characters). */
export const MAX_FRAGMENT_CHARS = 1024 * 1024;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();

export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i] << 16;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63];
  }
  return out;
}

/** Strict base64url decode (no padding); returns null on any invalid character or length. */
export function base64UrlToBytes(s: string): Uint8Array | null {
  if (s.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const v = c < 128 ? B64_LOOKUP[c] : -1;
    if (v < 0) return null;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

/** Encode a (validated) challenge as a URL-fragment-safe string. */
export function encodeChallengeToFragment(spec: ChallengeSpec): string {
  const bytes = new TextEncoder().encode(JSON.stringify(spec));
  return FRAGMENT_PREFIX + bytesToBase64Url(deflateSync(bytes, { level: 9 }));
}

/** Inflate with a hard output cap. Returns null if the data is corrupt or exceeds the cap. */
export function inflateCapped(data: Uint8Array, maxBytes: number): Uint8Array | null {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let over = false;
  const inf = new Inflate((chunk) => {
    total += chunk.length;
    if (total > maxBytes) { over = true; throw new Error('cap'); }
    chunks.push(chunk);
  });
  try {
    const STEP = 1024; // ≤ ~1 MiB of output per pushed KiB even at maximal DEFLATE ratio
    for (let i = 0; i < data.length; i += STEP) {
      inf.push(data.subarray(i, Math.min(data.length, i + STEP)), i + STEP >= data.length);
      if (over) return null;
    }
    if (data.length === 0) return null;
  } catch {
    return null;
  }
  if (over) return null;
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/**
 * Decode and validate a shared challenge. Accepts the bare fragment
 * ("c1.…"), or a string containing "#c1.…" (e.g. a full URL). Never throws.
 */
export function decodeChallengeFromFragment(str: string): ChallengeValidationResult {
  const fail = (message: string, hint?: string): ChallengeValidationResult =>
    ({ ok: false, issues: [hint ? { severity: 'error', path: '$', message, hint } : { severity: 'error', path: '$', message }] });
  try {
    if (typeof str !== 'string') return fail('expected a string');
    if (str.length > MAX_FRAGMENT_CHARS + 4096) return fail('shared challenge link is too long');
    let s = str.trim();
    const hash = s.lastIndexOf('#');
    if (hash >= 0) s = s.slice(hash + 1);
    if (s.startsWith('c=')) s = s.slice(2);
    if (!s.startsWith(FRAGMENT_PREFIX)) {
      const m = /^c(\d+)\./.exec(s);
      return m ? fail(`unsupported share format version ${m[1]}`, 'This link was made by a newer version of Invention Machine.') : fail('not a shared challenge link (missing "c1." prefix)');
    }
    const body = s.slice(FRAGMENT_PREFIX.length);
    if (body.length > MAX_FRAGMENT_CHARS) return fail('shared challenge link is too long');
    const bytes = base64UrlToBytes(body);
    if (!bytes) return fail('shared challenge link is corrupted (invalid characters)', 'Copy the whole link again.');
    const raw = inflateCapped(bytes, CHALLENGE_LIMITS.maxJsonBytes);
    if (!raw) return fail('shared challenge link is corrupted or expands beyond the size limit');
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    } catch {
      return fail('shared challenge is not valid UTF-8 text');
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail('shared challenge does not contain valid JSON');
    }
    return validateChallenge(json);
  } catch (e) {
    return fail(`could not decode shared challenge (${e instanceof Error ? e.message.slice(0, 100) : 'error'})`);
  }
}
