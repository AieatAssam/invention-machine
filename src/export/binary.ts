/**
 * Versioned binary container shared by replay recordings and experiment snapshots:
 *
 *   offset  size  field
 *   0       4     magic (ASCII, e.g. "IMRP" / "IMSN")
 *   4       2     format version (u16 LE)
 *   6       2     flags (u16 LE) — bit 0: payload is raw DEFLATE
 *   8       4     uncompressed payload length (u32 LE)
 *   12      4     stored payload length (u32 LE)
 *   16      n     payload
 *
 * Decoding is bounded: declared and actual sizes are checked against caps and
 * DEFLATE is inflated incrementally so a zip bomb is aborted early.
 */
import { deflateSync, Inflate } from 'fflate';

export const CONTAINER_HEADER_BYTES = 16;
const FLAG_DEFLATE = 1;

export function writeContainer(magic: string, version: number, payload: Uint8Array, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6): Uint8Array {
  if (magic.length !== 4) throw new Error('magic must be 4 ASCII characters');
  const compressed = level > 0 ? deflateSync(payload, { level }) : payload;
  const out = new Uint8Array(CONTAINER_HEADER_BYTES + compressed.byteLength);
  for (let i = 0; i < 4; i++) out[i] = magic.charCodeAt(i) & 0x7f;
  const dv = new DataView(out.buffer);
  dv.setUint16(4, version, true);
  dv.setUint16(6, level > 0 ? FLAG_DEFLATE : 0, true);
  dv.setUint32(8, payload.byteLength, true);
  dv.setUint32(12, compressed.byteLength, true);
  out.set(compressed, CONTAINER_HEADER_BYTES);
  return out;
}

export type ContainerResult =
  | { ok: true; version: number; payload: Uint8Array }
  | { ok: false; code: string; message: string };

export function readContainer(bytes: unknown, magic: string, opts: { maxVersion: number; maxPayloadBytes: number; maxStoredBytes: number }): ContainerResult {
  try {
    if (!(bytes instanceof Uint8Array)) return { ok: false, code: 'not-bytes', message: 'Input is not a Uint8Array.' };
    if (bytes.byteLength < CONTAINER_HEADER_BYTES) return { ok: false, code: 'truncated', message: 'File is too short.' };
    for (let i = 0; i < 4; i++) if (bytes[i] !== magic.charCodeAt(i)) return { ok: false, code: 'bad-magic', message: `Not a ${magic} file.` };
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = dv.getUint16(4, true);
    const flags = dv.getUint16(6, true);
    const rawLen = dv.getUint32(8, true);
    const storedLen = dv.getUint32(12, true);
    if (version < 1 || version > opts.maxVersion) return { ok: false, code: 'unsupported-version', message: `Unsupported version ${version}.` };
    if ((flags & ~FLAG_DEFLATE) !== 0) return { ok: false, code: 'bad-flags', message: 'Unknown container flags.' };
    if (rawLen > opts.maxPayloadBytes) return { ok: false, code: 'too-large', message: `Declared size ${rawLen} exceeds the ${opts.maxPayloadBytes}-byte cap.` };
    if (storedLen > opts.maxStoredBytes) return { ok: false, code: 'too-large', message: 'Stored payload exceeds cap.' };
    if (CONTAINER_HEADER_BYTES + storedLen !== bytes.byteLength) return { ok: false, code: 'truncated', message: 'Stored length does not match the file size.' };
    const stored = bytes.subarray(CONTAINER_HEADER_BYTES);
    if (!(flags & FLAG_DEFLATE)) {
      if (storedLen !== rawLen) return { ok: false, code: 'length-mismatch', message: 'Length mismatch.' };
      return { ok: true, version, payload: stored.slice() };
    }
    const payload = inflateBounded(stored, rawLen);
    if (!payload) return { ok: false, code: 'corrupt', message: 'Compressed payload is corrupt or larger than declared.' };
    return { ok: true, version, payload };
  } catch (e) {
    return { ok: false, code: 'corrupt', message: 'Unreadable container: ' + String(e) };
  }
}

/** Inflate raw DEFLATE data, aborting as soon as the output exceeds `exactLen`. Returns null on any mismatch/corruption. */
export function inflateBounded(data: Uint8Array, exactLen: number, chunk = 4096): Uint8Array | null {
  const out = new Uint8Array(exactLen);
  let total = 0, over = false, done = false;
  try {
    const inf = new Inflate((d, final) => {
      if (over) return;
      if (total + d.byteLength > exactLen) { over = true; return; }
      out.set(d, total);
      total += d.byteLength;
      if (final) done = true;
    });
    if (data.byteLength === 0) return null;
    for (let i = 0; i < data.byteLength && !over; i += chunk) {
      const end = Math.min(data.byteLength, i + chunk);
      inf.push(data.subarray(i, end), end >= data.byteLength);
    }
  } catch {
    return null;
  }
  if (over || !done || total !== exactLen) return null;
  return out;
}
