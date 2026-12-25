import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { deflateSync } from 'fflate';
import { decodeReplay, encodeReplay, REPLAY_LIMITS } from './replay';
import { writeContainer, inflateBounded } from './binary';
import { sampleReplay } from './testFixtures';

function container(magic: string, payload: Uint8Array, declared?: number): Uint8Array {
  const c = deflateSync(payload);
  const out = new Uint8Array(16 + c.length);
  for (let i = 0; i < 4; i++) out[i] = magic.charCodeAt(i);
  const dv = new DataView(out.buffer);
  dv.setUint16(4, 1, true); dv.setUint16(6, 1, true);
  dv.setUint32(8, declared ?? payload.length, true); dv.setUint32(12, c.length, true);
  out.set(c, 16);
  return out;
}

describe('replay codec', () => {
  it('round-trips exactly', () => {
    const r = sampleReplay(60, 3);
    const bytes = encodeReplay(r);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('IMRP');
    const d = decodeReplay(bytes);
    expect(d.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(d.ok).toBe(true);
    expect(d.replay!.scene).toEqual(r.scene);
    expect(Array.from(d.replay!.transforms)).toEqual(Array.from(r.transforms));
    expect(Array.from(d.replay!.energy)).toEqual(Array.from(r.energy));
    expect(Array.from(d.replay!.jointState!)).toEqual(Array.from(r.jointState!));
    expect(d.replay!.frameDt).toBe(r.frameDt);
    expect(d.replay!.seed).toBe(42);
    expect(bytes.length).toBeLessThan(60 * 3 * 3 * 4 + 60 * 5 * 4 + 60 * 4 * 4 + 2000); // compressed
  });

  it('round-trips without jointState and with zero frames', () => {
    const r = sampleReplay(0, 3);
    delete r.jointState;
    const d = decodeReplay(encodeReplay(r));
    expect(d.ok).toBe(true);
    expect(d.replay!.jointState).toBeUndefined();
    expect(d.replay!.frameCount).toBe(0);
  });

  it('rejects inconsistent array lengths', () => {
    const r = sampleReplay(10, 3);
    r.frameCount = 11;
    const d = decodeReplay(encodeReplay(r));
    expect(d.ok).toBe(false);
    expect(d.issues.map((i) => i.code)).toContain('length-mismatch');
  });

  it('rejects bad scene references and hostile headers', () => {
    const r = sampleReplay(5, 3);
    r.scene.joints[0].bodyA = 99;
    expect(decodeReplay(encodeReplay(r)).ok).toBe(false);
    const r2 = sampleReplay(5, 3);
    (r2.scene.bodies[0] as any).shapes = [{ type: 'polyline', points: Array.from({ length: REPLAY_LIMITS.maxShapePoints + 1 }, () => ({ x: 0, y: 0 })) }];
    expect(decodeReplay(encodeReplay(r2)).ok).toBe(false);
  });

  it('strips prototype-polluting keys from the header', () => {
    const bytes = encodeReplay(sampleReplay(2, 3));
    // re-pack the payload with a hostile header
    const r = sampleReplay(2, 3);
    const header = JSON.stringify({ replayFormatVersion: 1, scene: r.scene, frameDt: r.frameDt, frameCount: 2, seed: 1, variationIndex: 0, arrays: { transforms: 18, energy: 10, jointState: null } })
      .replace('{"challengeId"', '{"__proto__":{"polluted":true},"challengeId"');
    const hb = new TextEncoder().encode(header);
    const pad = (4 - ((4 + hb.length) % 4)) % 4;
    const payload = new Uint8Array(4 + hb.length + pad + 28 * 4);
    new DataView(payload.buffer).setUint32(0, hb.length, true);
    payload.set(hb, 4);
    const d = decodeReplay(writeContainer('IMRP', 1, payload));
    expect(d.ok).toBe(true);
    expect(d.issues.some((i) => i.code === 'dangerous-key')).toBe(true);
    expect(({} as any).polluted).toBeUndefined();
    expect(bytes.length).toBeGreaterThan(16);
  });

  it('guards against zip bombs and lying length fields', () => {
    const big = new Uint8Array(50_000_000); // 50 MB of zeros → ~50 KB deflated
    // declared small: inflate aborts as soon as output exceeds the declared size
    const t0 = Date.now();
    const lie = container('IMRP', big, 1024);
    const d = decodeReplay(lie);
    expect(d.ok).toBe(false);
    expect(d.issues[0].code).toBe('corrupt');
    expect(Date.now() - t0).toBeLessThan(2000);
    // declared above the cap: rejected before inflating
    const over = container('IMRP', new Uint8Array(10), REPLAY_LIMITS.maxPayloadBytes + 1);
    expect(decodeReplay(over).issues[0].code).toBe('too-large');
    expect(inflateBounded(deflateSync(new Uint8Array(100)), 99)).toBeNull();
    expect(inflateBounded(deflateSync(new Uint8Array(100)), 101)).toBeNull();
    expect(inflateBounded(deflateSync(new Uint8Array(100)), 100)).toHaveLength(100);
  });

  it('a tiny file cannot force a large allocation through its header (declared size is bounded by the input)', () => {
    // 16-byte header + 4 bytes of "DEFLATE" claiming 128 MiB: impossible ratio → rejected before any allocation
    const tiny = new Uint8Array(20);
    tiny.set([0x49, 0x4d, 0x52, 0x50]);
    const dv = new DataView(tiny.buffer);
    dv.setUint16(4, 1, true); dv.setUint16(6, 1, true); dv.setUint32(8, 128 * 1024 * 1024, true); dv.setUint32(12, 4, true);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) expect(decodeReplay(tiny).ok).toBe(false);
    expect(decodeReplay(tiny).issues[0].code).toBe('corrupt');
    expect(inflateBounded(new Uint8Array(4), 128 * 1024 * 1024)).toBeNull();
    // a real stream that is SHORTER than its (plausible) declared size: output memory follows the real data
    const small = deflateSync(new Uint8Array(1000));
    expect(inflateBounded(small, small.length * 1000)).toBeNull();
    // 200 × 128 MiB zero-filled allocations would take seconds; bounded decoding takes milliseconds
    expect(performance.now() - t0).toBeLessThan(500);
    // legitimate highly compressible data still decodes (growth path)
    const zeros = new Uint8Array(3_000_000);
    const out = inflateBounded(deflateSync(zeros, { level: 9 }), zeros.length);
    expect(out).not.toBeNull();
    expect(out!.length).toBe(zeros.length);
  });

  it('rejects wrong magic, versions, truncation', () => {
    const bytes = encodeReplay(sampleReplay(5, 3));
    const bad = bytes.slice(); bad[0] = 0x58;
    expect(decodeReplay(bad).issues[0].code).toBe('bad-magic');
    const v = bytes.slice(); v[4] = 9;
    expect(decodeReplay(v).issues[0].code).toBe('unsupported-version');
    expect(decodeReplay(bytes.subarray(0, bytes.length - 3)).ok).toBe(false);
    expect(decodeReplay('nope' as unknown as Uint8Array).ok).toBe(false);
    expect(decodeReplay(writeContainer('IMRP', 1, new Uint8Array([1, 2, 3]))).ok).toBe(false);
  });

  it('property: never throws on random bytes, bit flips or truncation', async () => {
    const good = encodeReplay(sampleReplay(20, 3));
    await fc.assert(fc.property(fc.uint8Array({ maxLength: 512 }), (b) => {
      expect(decodeReplay(b).ok).toBe(false);
    }), { numRuns: 300 });
    await fc.assert(fc.property(fc.nat(good.length - 1), fc.integer({ min: 1, max: 255 }), fc.nat(good.length), (pos, x, cut) => {
      const m = good.slice(); m[pos] ^= x;
      const r1 = decodeReplay(m);
      expect(typeof r1.ok).toBe('boolean');
      const r2 = decodeReplay(good.subarray(0, cut));
      expect(r2.ok).toBe(cut === good.length);
    }), { numRuns: 300 });
    await fc.assert(fc.property(fc.uint8Array({ maxLength: 2048 }), (payload) => {
      expect(decodeReplay(writeContainer('IMRP', 1, payload)).ok).toBe(false);
    }), { numRuns: 200 });
  });
});
