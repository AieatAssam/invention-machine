import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { decodeSnapshot, encodeSnapshot, type ExperimentSnapshot } from './snapshot';
import { writeContainer } from './binary';
import { nonFiniteReplacer } from './util';
import { sampleConfig, sampleGenome, sampleReplay, sampleResult, sampleStats } from './testFixtures';
import type { ChallengeSpec, EngineState, Individual } from '../core';

function makeSnapshot(): ExperimentSnapshot<unknown> {
  const g = sampleGenome();
  const ind: Individual = { genome: g, result: { ...sampleResult(g.id), replay: sampleReplay(5, 3) }, score: 1.5, novelty: 0.2, rank: 0 };
  const engineState: EngineState = {
    engineFormatVersion: 1, config: sampleConfig, rng: { a: 1, b: 2, c: 3, d: 0xffffffff }, generation: 3, evaluations: 192,
    population: [ind, { ...ind, score: -Infinity }], archive: [], bestEver: ind,
    history: [sampleStats(0), { ...sampleStats(1), best: -Infinity, std: NaN }], internal: { sigma: 0.3, archive: [[0.1, 0.2]] },
  };
  return {
    challenge: { formatVersion: 1, id: 'ch-1', title: 'Walker <b>' } as unknown as ChallengeSpec,
    config: { ...sampleConfig, variationMode: 'all' },
    engineState,
    gallery: [{ genome: g, label: 'best "one"', savedAt: '2026-12-09T00:00:00Z', result: sampleResult(g.id) }],
    meta: { title: 'run 1', createdAt: '2026-12-09', appVersion: '0.1.0', pinned: true },
  };
}

describe('experiment snapshots', () => {
  it('round-trips (non-finite numbers preserved, replays stripped)', () => {
    const s = makeSnapshot();
    const bytes = encodeSnapshot(s);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('IMSN');
    const d = decodeSnapshot(bytes);
    expect(d.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(d.ok).toBe(true);
    const out = d.snapshot!;
    expect(out.challenge).toEqual(s.challenge);
    expect(out.config).toEqual(s.config);
    expect(out.engineState.population[1].score).toBe(-Infinity);
    expect(out.engineState.history[1].best).toBe(-Infinity);
    expect(Number.isNaN(out.engineState.history[1].std)).toBe(true);
    expect(out.engineState.population[0].result.replay).toBeUndefined();
    expect(out.engineState.population[0].genome).toEqual(s.engineState.population[0].genome);
    expect(out.engineState.rng).toEqual(s.engineState.rng);
    expect(out.engineState.internal).toEqual(s.engineState.internal);
    expect(out.gallery![0].label).toBe('best "one"');
    expect(out.meta).toEqual(s.meta);
  });

  it('drops invalid genomes with a warning, rejects broken structure', () => {
    const s = makeSnapshot();
    const bad = JSON.parse(JSON.stringify(s.engineState.population[0]));
    bad.genome.parts[0].density = -5;
    s.engineState.population.push(bad);
    const d = decodeSnapshot(encodeSnapshot(s));
    expect(d.ok).toBe(true);
    expect(d.snapshot!.engineState.population).toHaveLength(2);
    expect(d.issues.some((i) => i.code === 'invalid-genome')).toBe(true);

    const s2 = makeSnapshot();
    (s2.engineState as any).rng = { a: -1, b: 0, c: 0, d: 0 };
    expect(decodeSnapshot(encodeSnapshot(s2)).ok).toBe(false);
    const s3 = makeSnapshot();
    (s3.config as any).algorithm = 'magic';
    expect(decodeSnapshot(encodeSnapshot(s3)).ok).toBe(false);
  });

  it('caps the untrusted challenge size and strips dangerous keys', () => {
    const s = makeSnapshot();
    (s as any).challenge = { blob: 'x'.repeat(150_000), blob2: 'y'.repeat(150_000), blob3: 'z'.repeat(150_000), blob4: 'w'.repeat(150_000) };
    const d = decodeSnapshot(encodeSnapshot(s));
    expect(d.ok).toBe(false);
    expect(d.issues.map((i) => i.code)).toContain('too-large'); // > CHALLENGE_LIMITS.maxJsonBytes

    const hostile = JSON.stringify({ snapshotFormatVersion: 1, ...JSON.parse(JSON.stringify(makeSnapshot(), (k, v) => (k === 'replay' ? undefined : nonFiniteReplacer(k, v)))) })
      .replace('"challenge":{', '"challenge":{"__proto__":{"polluted":1},');
    const d2 = decodeSnapshot(writeContainer('IMSN', 1, new TextEncoder().encode(hostile)));
    expect(d2.ok).toBe(true);
    expect(({} as any).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(d2.snapshot!.challenge, '__proto__')).toBe(false);
  });

  it('property: never throws on random bytes or JSON payloads', async () => {
    await fc.assert(fc.property(fc.uint8Array({ maxLength: 512 }), (b) => {
      expect(decodeSnapshot(b).ok).toBe(false);
    }), { numRuns: 300 });
    await fc.assert(fc.property(fc.jsonValue({ maxDepth: 5 }), (v) => {
      const r = decodeSnapshot(writeContainer('IMSN', 1, new TextEncoder().encode(JSON.stringify(v))));
      expect(r.ok).toBe(false);
    }), { numRuns: 300 });
    const good = encodeSnapshot(makeSnapshot());
    await fc.assert(fc.property(fc.nat(good.length - 1), fc.integer({ min: 1, max: 255 }), (pos, x) => {
      const m = good.slice(); m[pos] ^= x;
      expect(typeof decodeSnapshot(m).ok).toBe('boolean');
    }), { numRuns: 300 });
    // structurally mutate the decoded document
    const base = JSON.parse(JSON.stringify({ snapshotFormatVersion: 1, ...makeSnapshot() }, (k, v) => (k === 'replay' ? undefined : nonFiniteReplacer(k, v))));
    const keys = ['config', 'engineState', 'gallery', 'meta', 'challenge'];
    await fc.assert(fc.property(fc.constantFrom(...keys), fc.jsonValue({ maxDepth: 3 }), (k, v) => {
      const doc = { ...base, [k]: v };
      const r = decodeSnapshot(writeContainer('IMSN', 1, new TextEncoder().encode(JSON.stringify(doc))));
      expect(r.ok === (r.snapshot !== null)).toBe(true);
    }), { numRuns: 300 });
  });
});
