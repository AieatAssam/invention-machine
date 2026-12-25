import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Rng } from '../core';
import { genomeOps, parseGenome } from './index';
import { openContext } from './testkit';

const valid = () => genomeOps.random(openContext(), new Rng(11));

describe('parseGenome', () => {
  it('round-trips valid genomes (object and string input)', () => {
    for (let s = 0; s < 30; s++) {
      const g = genomeOps.random(openContext(), new Rng(s));
      const a = parseGenome(JSON.parse(JSON.stringify(g)));
      expect(a.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(a.genome).toEqual(JSON.parse(JSON.stringify(g)));
      expect(parseGenome(JSON.stringify(g)).genome).toEqual(a.genome);
    }
  });

  it('rejects prototype-pollution payloads without polluting', () => {
    const g = JSON.parse(JSON.stringify(valid()));
    const payloads = [
      `{"__proto__":{"polluted":1},${JSON.stringify(g).slice(1)}`,
      JSON.stringify({ ...g, meta: { ok: 1 } }).replace('"ok":1', '"__proto__":{"polluted":2}'),
      JSON.stringify(g).replace('"kind":"', '"constructor":{"prototype":{"polluted":3}},"kind":"'),
    ];
    for (const p of payloads) {
      const r = parseGenome(p);
      expect(r.genome).toBeUndefined();
      expect(r.issues.some((i) => i.code === 'forbidden-key')).toBe(true);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
    }
  });

  it('rejects NaN / Infinity, wrong types and huge arrays', () => {
    const g = valid();
    const p0 = g.parts[0] as unknown as Record<string, unknown>;
    expect(parseGenome({ ...g, parts: [{ ...p0, x: NaN }, ...g.parts.slice(1)] }).genome).toBeUndefined();
    expect(parseGenome({ ...g, parts: [{ ...p0, y: Infinity }, ...g.parts.slice(1)] }).genome).toBeUndefined();
    expect(parseGenome({ ...g, parts: [{ ...p0, x: '1' }, ...g.parts.slice(1)] }).genome).toBeUndefined();
    expect(parseGenome({ ...g, joints: 'nope' }).genome).toBeUndefined();
    expect(parseGenome({ ...g, formatVersion: 2 }).genome).toBeUndefined();
    const huge = new Array(1_000_000).fill(p0);
    const t0 = Date.now();
    const r = parseGenome({ ...g, parts: huge });
    expect(Date.now() - t0).toBeLessThan(200);
    expect(r.genome).toBeUndefined();
    expect(r.issues.some((i) => i.code === 'limit')).toBe(true);
    expect(parseGenome('x'.repeat(2_000_000)).issues[0].code).toBe('too-large');
    expect(parseGenome('{not json').issues[0].code).toBe('json');
    for (const x of [null, undefined, 0, 'str', [], true, () => 1, Symbol('s')]) {
      expect(parseGenome(x).genome).toBeUndefined();
    }
  });

  it('reports dangling references and duplicate ids (strict), but returns the shape in lenient mode', () => {
    const g = valid();
    const bad = { ...g, joints: g.joints.map((j, i) => (i === 0 ? { ...j, b: { part: 'ghost' } } : j)), parts: [...g.parts, { ...g.parts[0] }] };
    const r = parseGenome(bad);
    expect(r.genome).toBeUndefined();
    expect(r.issues.some((i) => i.code === 'duplicate-id')).toBe(true);
    expect(parseGenome(bad, { lenient: true }).genome).toBeDefined();
  });

  it('refuses accessors and exotic objects without invoking them', () => {
    const g = valid();
    let called = false;
    const trap = { ...g };
    Object.defineProperty(trap, 'id', { get() { called = true; throw new Error('boom'); }, enumerable: true });
    expect(() => parseGenome(trap)).not.toThrow();
    expect(parseGenome(trap).genome).toBeUndefined();
    expect(called).toBe(false);
    const proxy = new Proxy({}, { get() { throw new Error('proxy'); }, ownKeys() { throw new Error('keys'); } });
    expect(() => parseGenome(proxy)).not.toThrow();
    expect(parseGenome(new Date()).genome).toBeUndefined();
    expect(parseGenome({ ...g, parts: Object.assign([...g.parts], { extra: 1 }) }).genome).toBeDefined();
  });

  it('never throws on arbitrary JSON values', async () => {
    await fc.assert(fc.property(fc.jsonValue(), (x) => {
      const r = parseGenome(x);
      expect(Array.isArray(r.issues)).toBe(true);
      expect(r.genome).toBeUndefined();
    }), { numRuns: 500 });
    await fc.assert(fc.property(fc.anything({ withNullPrototype: true, withObjectString: true }), (x) => {
      expect(() => parseGenome(x)).not.toThrow();
    }), { numRuns: 500 });
  });

  it('never throws on mutated valid genomes, and accepted ones pass structural validation', async () => {
    const g = JSON.parse(JSON.stringify(valid()));
    await fc.assert(fc.property(fc.array(fc.tuple(fc.nat(), fc.jsonValue()), { maxLength: 4 }), (edits) => {
      const c = JSON.parse(JSON.stringify(g));
      const paths: [Record<string, unknown>, string][] = [];
      const walk = (o: unknown) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) { paths.push([o as Record<string, unknown>, k]); walk((o as Record<string, unknown>)[k]); } };
      walk(c);
      for (const [i, v] of edits) { const [o, k] = paths[i % paths.length]; o[k] = v; }
      const r = parseGenome(c);
      if (r.genome) expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
    }), { numRuns: 400 });
  });
});
