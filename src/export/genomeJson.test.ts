import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { exportGenomeJson, importGenomeJson, validateGenomeStructure } from './genomeJson';
import { genomeArb, sampleGenome } from './testFixtures';
import { GENOME_LIMITS } from '../core';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const codes = (r: { issues: { code: string; severity: string }[] }) => r.issues.filter((i) => i.severity === 'error').map((i) => i.code);

describe('genome JSON', () => {
  it('round-trips wrapped and bare', () => {
    const g = sampleGenome();
    for (const wrap of [true, false]) {
      const r = importGenomeJson(exportGenomeJson(g, { wrap }));
      expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.genome).toEqual(g);
    }
    expect(exportGenomeJson(g)).toContain('NOT a validated real-world design');
  });

  it('rejects non-JSON, non-text and oversized input without throwing', () => {
    expect(importGenomeJson('{').ok).toBe(false);
    expect(importGenomeJson(42 as unknown as string).ok).toBe(false);
    expect(importGenomeJson(null as unknown as string).ok).toBe(false);
    expect(codes(importGenomeJson('"' + 'x'.repeat(2 * 1024 * 1024) + '"'))).toContain('too-large');
    expect(codes(importGenomeJson('['.repeat(5000) + ']'.repeat(5000)))).toContain('too-deep');
  });

  it('is prototype-pollution safe', () => {
    const g = clone(sampleGenome()) as unknown as Record<string, unknown>;
    const text = JSON.stringify(g).replace('{"formatVersion"', '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"formatVersion"')
      .replace('"meta":{', '"meta":{"__proto__":"x",');
    const r = importGenomeJson(text);
    expect(r.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(r.genome)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(r.genome, '__proto__')).toBe(false);
    expect(r.issues.some((i) => i.code === 'dangerous-key')).toBe(true);
  });

  it('flags non-finite numbers, limits and broken references', () => {
    const base = sampleGenome();
    const cases: [(g: any) => void, string][] = [
      [(g) => { g.parts[0].x = '1'; }, 'not-finite'],
      [(g) => { g.parts[1].length = 1e999; }, 'not-finite'], // parses to Infinity
      [(g) => { g.parts[1].length = 100; }, 'out-of-range'],
      [(g) => { g.parts[0].density = 1; }, 'out-of-range'],
      [(g) => { g.parts[0].layer = 1.5; }, 'not-integer'],
      [(g) => { g.parts[0].layer = 4; }, 'out-of-range'],
      [(g) => { g.parts[0].kind = 'blob'; }, 'bad-enum'],
      [(g) => { g.parts[1].id = g.parts[0].id; }, 'duplicate-id'],
      [(g) => { g.joints[0].b = { part: 'nope' }; }, 'bad-reference'],
      [(g) => { g.joints[0].b = { part: g.joints[0].a.part }; }, 'self-joint'],
      [(g) => { g.joints[0].motor.controller = 'missing'; }, 'bad-reference'],
      [(g) => { g.joints[0].motor.maxTorque = GENOME_LIMITS.maxMotorTorque + 1; }, 'out-of-range'],
      [(g) => { g.gears[0].jointA = 'j-slide'; }, 'bad-reference'],
      [(g) => { g.gears[0].ratio = 0; }, 'out-of-range'],
      [(g) => { g.sensors[2].joint = 'zzz'; }, 'bad-reference'],
      [(g) => { g.controllers[2].inputs[0].sensor = 'zzz'; }, 'bad-reference'],
      [(g) => { g.controllers[1].steps = []; }, 'too-few'],
      [(g) => { g.parts = Array.from({ length: GENOME_LIMITS.maxParts + 1 }, () => g.parts[0]); }, 'too-many'],
      [(g) => { g.parts[8].vertices = [{ x: 0, y: 0 }, { x: 1, y: 0 }]; }, 'too-few'],
      [(g) => { g.parts[8].vertices = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]; }, 'degenerate'],
      [(g) => { g.formatVersion = 2; }, 'unsupported-version'],
      [(g) => { g.meta = { a: { nested: 1 } }; }, 'type'],
      [(g) => { g.lineage.generation = -1; }, 'out-of-range'],
      [(g) => { g.joints[8].a = { mount: 'x' }; g.joints[8].b = { mount: 'y' }; }, 'mount-to-mount'],
    ];
    for (const [mut, code] of cases) {
      const g = clone(base);
      mut(g);
      const r = importGenomeJson(JSON.stringify(g));
      expect(r.ok, code).toBe(false);
      expect(r.genome).toBeNull();
      expect(codes(r), code).toContain(code);
    }
  });

  it('drops unknown fields with a warning', () => {
    const g = clone(sampleGenome()) as any;
    g.extra = 1; g.parts[0].colour = 'red';
    const r = validateGenomeStructure(g);
    expect(r.ok).toBe(true);
    expect((r.genome as any).extra).toBeUndefined();
    expect((r.genome as any).parts[0].colour).toBeUndefined();
    expect(r.issues.filter((i) => i.code === 'unknown-field')).toHaveLength(2);
  });

  it('property: random valid genomes round-trip', async () => {
    await fc.assert(fc.property(genomeArb, (g) => {
      const r = importGenomeJson(exportGenomeJson(g));
      expect(codes(r)).toEqual([]);
      expect(r.genome).toEqual(JSON.parse(JSON.stringify(g)));
    }), { numRuns: 150 });
  });

  it('property: never throws on arbitrary text or JSON values', async () => {
    await fc.assert(fc.property(fc.string({ maxLength: 300 }), (s) => {
      const r = importGenomeJson(s);
      expect(typeof r.ok).toBe('boolean');
    }), { numRuns: 300 });
    await fc.assert(fc.property(fc.jsonValue({ maxDepth: 6 }), (v) => {
      const r = importGenomeJson(JSON.stringify(v));
      expect(r.ok).toBe(false);
    }), { numRuns: 300 });
    // mutate fields of a valid genome with arbitrary JSON values
    const paths = ['id', 'parts', 'joints', 'lineage', 'gears', 'sensors', 'controllers', 'meta', 'name'];
    await fc.assert(fc.property(fc.constantFrom(...paths), fc.jsonValue({ maxDepth: 4 }), fc.nat(10), (k, v, idx) => {
      const g = clone(sampleGenome()) as any;
      if (Array.isArray(g[k]) && g[k].length) g[k][idx % g[k].length] = v; else g[k] = v;
      const r = importGenomeJson(JSON.stringify(g));
      expect(r.ok === (r.genome !== null)).toBe(true);
    }), { numRuns: 400 });
  });
});
