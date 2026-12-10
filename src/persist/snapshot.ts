/**
 * JSON snapshot codec. Typed arrays (replays inside checkpoints) are encoded as
 * {"$f32": "<base64>"}. Decoding uses JSON.parse with a strict reviver — no
 * code is ever evaluated — and validates the envelope shape and sizes.
 */
import { SNAPSHOT_FORMAT, type LabSnapshot } from './types';

export const SNAPSHOT_LIMITS = {
  maxBytes: 256 * 1024 * 1024,
  maxRecordsPerStore: 50_000,
  maxStringId: 200,
} as const;

function b64encode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64decode(str: string): Uint8Array {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeSnapshot(snap: LabSnapshot): string {
  return JSON.stringify(snap, (_k, v) => {
    if (v instanceof Float32Array) return { $f32: b64encode(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
    if (typeof v === 'number' && !Number.isFinite(v)) return null;
    return v;
  });
}

export class SnapshotError extends Error {}

function reviver(_k: string, v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if ('$f32' in o) {
      if (Object.keys(o).length !== 1 || typeof o.$f32 !== 'string') throw new SnapshotError('Malformed typed array');
      const bytes = b64decode(o.$f32);
      if (bytes.length % 4) throw new SnapshotError('Malformed typed array length');
      return new Float32Array(bytes.buffer, 0, bytes.length / 4);
    }
    // Defensive: drop prototype-pollution keys.
    for (const bad of ['__proto__', 'constructor', 'prototype']) if (Object.hasOwn(o, bad)) delete o[bad];
  }
  return v;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function checkRecords(name: string, arr: unknown, key = 'id'): void {
  if (!Array.isArray(arr)) throw new SnapshotError(`"${name}" must be an array`);
  if (arr.length > SNAPSHOT_LIMITS.maxRecordsPerStore) throw new SnapshotError(`"${name}" has too many records`);
  for (const r of arr) {
    if (!isObj(r)) throw new SnapshotError(`"${name}" contains a non-object record`);
    const id = r[key];
    if (typeof id !== 'string' || !id || id.length > SNAPSHOT_LIMITS.maxStringId) throw new SnapshotError(`"${name}" record has an invalid ${key}`);
  }
}

export function decodeSnapshot(text: string): LabSnapshot {
  if (text.length > SNAPSHOT_LIMITS.maxBytes) throw new SnapshotError('Snapshot is too large');
  let raw: unknown;
  try { raw = JSON.parse(text, reviver); } catch (e) {
    if (e instanceof SnapshotError) throw e;
    throw new SnapshotError('Not valid JSON');
  }
  if (!isObj(raw) || raw.format !== SNAPSHOT_FORMAT) throw new SnapshotError('Not an Invention Machine snapshot');
  if (raw.version !== 1) throw new SnapshotError(`Unsupported snapshot version ${String(raw.version)}`);
  checkRecords('experiments', raw.experiments);
  checkRecords('checkpoints', raw.checkpoints);
  checkRecords('inventions', raw.inventions);
  checkRecords('challenges', raw.challenges);
  checkRecords('packs', raw.packs);
  if (!isObj(raw.settings)) throw new SnapshotError('"settings" must be an object');
  for (const e of raw.experiments as Record<string, unknown>[]) {
    if (typeof e.name !== 'string' || typeof e.challengeId !== 'string' || !isObj(e.config) || !Array.isArray(e.history)) throw new SnapshotError('Malformed experiment');
  }
  for (const c of raw.checkpoints as Record<string, unknown>[]) {
    if (typeof c.experimentId !== 'string' || typeof c.generation !== 'number' || !isObj(c.state)) throw new SnapshotError('Malformed checkpoint');
  }
  for (const inv of raw.inventions as Record<string, unknown>[]) {
    if (!isObj(inv.genome) || typeof inv.challengeId !== 'string') throw new SnapshotError('Malformed invention');
    if (inv.thumbnail !== undefined && (typeof inv.thumbnail !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/.test(inv.thumbnail))) {
      delete inv.thumbnail; // only inert image data URLs are accepted
    }
  }
  for (const ch of raw.challenges as Record<string, unknown>[]) if (!isObj(ch.spec)) throw new SnapshotError('Malformed custom challenge');
  for (const p of raw.packs as Record<string, unknown>[]) {
    if (!isObj(p.pack) || !Array.isArray((p.pack as Record<string, unknown>).challenges)) throw new SnapshotError('Malformed pack');
  }
  return raw as unknown as LabSnapshot;
}
