/**
 * ADVERSARIAL — export / persist decoders fed random, truncated and bit-flipped
 * bytes, plus crafted containers (declared-size lies, zip bombs).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { DEFAULT_EVOLUTION_CONFIG, Rng } from '../../src/core';
import {
  decodeReplay, decodeSnapshot, encodeReplay, encodeSnapshot, genomeToSvg, importGenomeJson, exportGenomeJson,
} from '../../src/export';
import { decodeSnapshot as decodeLabSnapshot, SnapshotError, createMemoryBackend, LabDb } from '../../src/persist';
import { runHeadless } from '../../src/runtime';
import { SEED_CHALLENGES } from '../../src/challenges/seed';
import { evalG, genome, plate, ready, realRuntimeDeps, wheel, revolute, motor, constant } from './helpers';

beforeAll(ready);

const sprint = SEED_CHALLENGES.find((c) => c.id === 'sprint')!;
const SHORT = { ...sprint, simulation: { ...sprint.simulation, duration: 1 } };
const car = () => genome([plate('ch', 0, -0.55, 1.6, 0.3, { density: 60 }), wheel('wl', -0.6, -0.65, 0.3, { layer: 1 })],
  [revolute('jl', 'ch', 'wl', { x: -0.6, y: -0.1 }, { x: 0, y: 0 }, { motor: motor('c', 60, 10) })], { controllers: [constant('c', 1)], name: '</text><script>alert(1)</script>&<!--' });

function mutations(good: Uint8Array, n: number, seed: number): Uint8Array[] {
  const rng = new Rng(seed);
  const out: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    const b = good.slice();
    switch (i % 5) {
      case 0: out.push(b.subarray(0, rng.int(0, b.length - 1))); break;
      case 1: for (let k = rng.int(1, 8); k > 0; k--) { const j = rng.int(0, b.length - 1); b[j] ^= 1 << rng.int(0, 7); } out.push(b); break;
      case 2: { const j = rng.int(16, b.length - 1); b.fill(rng.int(0, 255), j, Math.min(b.length, j + rng.int(1, 64))); out.push(b); break; }
      case 3: { const r = new Uint8Array(rng.int(0, 4096)); for (let j = 0; j < r.length; j++) r[j] = rng.int(0, 255); if (r.length > 4) r.set(b.subarray(0, 4)); out.push(r); break; }
      default: { const dv = new DataView(b.buffer); dv.setUint32(8 + 4 * rng.int(0, 1), rng.nextU32(), true); out.push(b); }
    }
  }
  return out;
}

/** A container with a valid header claiming `rawLen` and a raw-DEFLATE payload. */
function container(magic: string, rawLen: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(16 + payload.length);
  for (let i = 0; i < 4; i++) out[i] = magic.charCodeAt(i);
  const dv = new DataView(out.buffer);
  dv.setUint16(4, 1, true); dv.setUint16(6, 1, true); dv.setUint32(8, rawLen, true); dv.setUint32(12, payload.length, true);
  out.set(payload, 16);
  return out;
}

describe('replay decoder', () => {
  it('random / truncated / bit-flipped replays never throw, never hang, and decoded replays are self-consistent', () => {
    const r = evalG(SHORT, car(), { record: true });
    expect(r.replay).toBeDefined();
    const good = encodeReplay(r.replay!);
    expect(decodeReplay(good).ok).toBe(true);
    let accepted = 0;
    const t0 = performance.now();
    for (const bad of mutations(good, 600, 1)) {
      const d = decodeReplay(bad);
      if (d.ok) {
        accepted++;
        const rp = d.replay!;
        expect(rp.transforms.length).toBe(rp.frameCount * rp.scene.bodies.length * 3);
        expect(rp.energy.length).toBe(rp.frameCount * 5);
      }
    }
    expect(performance.now() - t0).toBeLessThan(20000);
    expect(accepted).toBeLessThan(600);
    for (const junk of [null, undefined, 'IMRP', [1, 2, 3], new ArrayBuffer(32), new Uint8Array(0)]) expect(decodeReplay(junk).ok).toBe(false);
  });

  it('zip bomb and declared-size lies are rejected quickly', () => {
    const bomb = deflateRawSync(new Uint8Array(300 * 1024 * 1024), { level: 9 });
    for (const [magic, dec] of [['IMRP', decodeReplay], ['IMSN', decodeSnapshot]] as const) {
      for (const rawLen of [1000, 128 * 1024 * 1024, 0xffffffff]) {
        const t0 = performance.now();
        expect(dec(container(magic, rawLen, bomb)).ok).toBe(false);
        expect(dec(container(magic, rawLen, new Uint8Array([1, 2, 3]))).ok).toBe(false);
        expect(performance.now() - t0).toBeLessThan(10000); // inflating to the 128 MiB cap is real work; generous for the shared VM
      }
    }
  });
});

describe('experiment snapshot decoder (export)', () => {
  it('fuzzed real snapshots never throw; decoded challenge stays marked untrusted', async () => {
    const config = { ...DEFAULT_EVOLUTION_CONFIG, populationSize: 6, elitism: 1, seed: 3 };
    const run = await runHeadless(realRuntimeDeps, SHORT, config, { generations: 1 });
    const good = encodeSnapshot({ challenge: SHORT, config, engineState: run.state, meta: { note: '<script>' } });
    expect(decodeSnapshot(good).ok).toBe(true);
    for (const bad of mutations(good, 400, 2)) expect(() => decodeSnapshot(bad)).not.toThrow();
    // hostile JSON payloads inside a well-formed container
    const enc = (o: unknown) => container('IMSN', Buffer.byteLength(JSON.stringify(o)), deflateRawSync(Buffer.from(JSON.stringify(o))));
    const hostile = [
      JSON.parse('{"snapshotFormatVersion":1,"__proto__":{"polluted":1}}'),
      { snapshotFormatVersion: 1, challenge: {}, config: { ...config, populationSize: 1e12 }, engineState: run.state, meta: {} },
      { snapshotFormatVersion: 1, challenge: {}, config, engineState: { ...run.state, population: Array(30000).fill(0) }, meta: {} },
      { snapshotFormatVersion: 1, challenge: {}, config, engineState: run.state, meta: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`k${i}`, i])) },
    ];
    for (const h of hostile) {
      const d = decodeSnapshot(enc(h));
      expect(d.ok).toBe(false);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('genome JSON import & SVG export', () => {
  it('importGenomeJson survives truncation / mutation of exported genomes and never pollutes prototypes', () => {
    const text = exportGenomeJson(car(), { wrap: true, pretty: false });
    expect(importGenomeJson(text).ok).toBe(true);
    const rng = new Rng(9);
    for (let i = 0; i < 400; i++) {
      let t = text;
      if (i % 3 === 0) t = t.slice(0, rng.int(0, t.length));
      else if (i % 3 === 1) { const j = rng.int(0, t.length - 1); t = t.slice(0, j) + rng.pick(['"', '{', '}', '[', ']', ',', '1e999', '-0', 'NaN', '"__proto__":{"polluted":1},', '\\u0000']) + t.slice(j + 1); }
      else t = t.replace(/"([a-z]+)":/i, '"__proto__":');
      expect(() => importGenomeJson(t)).not.toThrow();
    }
    for (const junk of [null, 42, {}, [], 'x'.repeat(2 * 1024 * 1024), '{"genome":' .repeat(50000)]) expect(() => importGenomeJson(junk)).not.toThrow();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('SVG export escapes hostile names/ids and emits no script, handlers or external references', () => {
    const svg = genomeToSvg(car(), { title: '"><script>alert(1)</script>', date: '<img src=x onerror=alert(1)>' });
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/<[^>]*\son[a-z]+\s*=/i); // no event-handler attribute inside any tag
    expect(svg).not.toMatch(/<img|<!--|<foreignObject|javascript:/i);
    expect(svg).not.toMatch(/(?:href|src)\s*=\s*["']?(?:https?:|\/\/)/i);
  });
});

describe('lab backup (persist) decoder', () => {
  it('random / truncated / hostile backups only ever throw SnapshotError', async () => {
    const db = new LabDb(createMemoryBackend());
    await db.inventions.put({ id: 'i1', genome: car(), challengeId: 'sprint', name: 'x', createdAt: 0, updatedAt: 0 } as never);
    const good = await db.exportJson();
    expect(() => decodeLabSnapshot(good)).not.toThrow();
    const rng = new Rng(5);
    const cases: string[] = [];
    for (let i = 0; i < 300; i++) {
      const j = rng.int(0, good.length - 1);
      cases.push(i % 2 ? good.slice(0, j) : good.slice(0, j) + rng.pick(['"', '{"$f32":"!!!"}', '{"$f32":"AAA="}', '{"$f32":1}', 'null', ']']) + good.slice(j + 1));
    }
    cases.push(JSON.stringify({ format: JSON.parse(good).format, version: 1, experiments: [], checkpoints: [], inventions: [], challenges: [], packs: [{ id: 'p', pack: {} }], settings: {} }));
    for (const c of cases) {
      try { decodeLabSnapshot(c); } catch (e) { expect(e).toBeInstanceOf(SnapshotError); }
    }
  });

  // DEFECT (low): LabDb.importSnapshot assumes pack.challenges is an array; a backup whose pack record is
  // `{ id, pack: {} }` passes decodeSnapshot (it only checks isObj(p.pack)) and then crashes importSnapshot
  // with a TypeError ("Cannot read properties of undefined (reading 'filter')") instead of a SnapshotError.
  it.fails('importSnapshot rejects a malformed pack record with SnapshotError (not a TypeError)', async () => {
    const db = new LabDb(createMemoryBackend());
    const good = JSON.parse(await db.exportJson());
    const bad = JSON.stringify({ ...good, packs: [{ id: 'p', pack: {} }] });
    await expect(db.importSnapshot(bad, { mode: 'merge' })).rejects.toBeInstanceOf(SnapshotError);
  });

  // DEFECT (medium): the Settings screen restores backups with `importSnapshot(text, { mode: 'merge' })` and no
  // `acceptChallenge`, so custom challenges from a backup file are written to IndexedDB UNVALIDATED. The lab
  // engine re-validates on load (realServices.loadUserChallenges) but the editor helpers
  // (src/editor/shared/services.ts loadLibrary / findChallenge) return stored specs as-is. A crafted backup
  // can therefore place e.g. `color: "url(https://tracker.example/x)"` (an outbound request when rendered as
  // a CSS fill — violates the no-telemetry rule) or a 1e9-second duration into editor code paths.
  it.fails('importSnapshot (as called by the Settings screen) refuses invalid custom challenges', async () => {
    const db = new LabDb(createMemoryBackend());
    const good = JSON.parse(await db.exportJson());
    const evil = { ...SHORT, simulation: { ...SHORT.simulation, duration: 1e9 }, visual: { description: 'x', accent: 'url(https://tracker.example/x)' } };
    const text = JSON.stringify({ ...good, challenges: [{ id: 'evil', spec: { ...evil, id: 'evil' }, createdAt: 0, updatedAt: 0 }] });
    const r = await db.importSnapshot(text, { mode: 'merge' });
    expect(r.counts.challenges).toBe(0);
  });
});
