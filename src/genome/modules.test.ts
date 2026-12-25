import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Rng } from '../core';
import type { Genome } from '../core';
import {
  MODULE_BUILDERS, MODULE_KINDS, buildModule, createEmptyGenome, genomeOps, motorCount, validate,
} from './index';
import { openContext, randomContext } from './testkit';

const errs = (g: Genome, ctx: Parameters<typeof validate>[1]) => validate(g, ctx).filter((i) => i.severity === 'error');

describe('module builders', () => {
  const ctx = openContext({}, [{ id: 'm0', on: 'ground', position: { x: 0, y: 2 } }]);

  it.each(MODULE_KINDS)('%s builds an exact, valid standalone sub-assembly', (kind) => {
    for (let s = 0; s < 25; s++) {
      const g = createEmptyGenome('draft');
      const res = MODULE_BUILDERS[kind](g, ctx, new Rng(s), {});
      expect(res, kind).not.toBeNull();
      expect(res!.parts.length).toBeGreaterThan(0);
      expect(res!.joints.length).toBeGreaterThan(0);
      // raw draft already consistent: no repair needed
      expect(errs(g, ctx)).toEqual([]);
      const r = genomeOps.repair(g, ctx, new Rng(s))!;
      expect(r.parts.length).toBe(g.parts.length);
      expect(r.joints.length).toBe(g.joints.length);
    }
  });

  it.each(MODULE_KINDS)('%s attaches to a host part and to a mount', (kind) => {
    for (let s = 0; s < 10; s++) {
      const base = genomeOps.random(ctx, new Rng(s));
      const host = base.parts[0];
      const out = buildModule(kind, base, ctx, new Rng(s), { host: { part: host.id }, at: { x: host.x, y: host.y }, angle: s });
      expect(out).not.toBeNull();
      expect(errs(out!.genome, ctx)).toEqual([]);
      expect(out!.genome.parts.length).toBeGreaterThan(base.parts.length - (kind === 'sensorController' ? 1 : 0));
      expect(out!.genome.lineage.operator).toBe(`module:${kind}`);
      const onMount = buildModule(kind, createEmptyGenome('e'), ctx, new Rng(s), { host: { mount: 'm0' } });
      expect(onMount).not.toBeNull();
      expect(errs(onMount!.genome, ctx)).toEqual([]);
    }
  });

  it('motorised modules actually carry motors; gear pairs carry a coupling', () => {
    const r = new Rng(1);
    for (const kind of ['wheelAxle', 'crank', 'fourBar', 'crankSlider', 'camFollower', 'gearPair', 'leg'] as const) {
      const g = createEmptyGenome('d');
      MODULE_BUILDERS[kind](g, ctx, r, { motor: true });
      expect(motorCount(g), kind).toBeGreaterThan(0);
    }
    const g = createEmptyGenome('d');
    MODULE_BUILDERS.gearPair(g, ctx, r, {});
    expect(g.gears.length).toBe(1);
    expect(g.gears[0].ratio).toBeLessThan(0);
    const fb = createEmptyGenome('d');
    MODULE_BUILDERS.fourBar(fb, ctx, r, {});
    expect(fb.parts.length).toBe(4);
    expect(fb.joints.filter((j) => j.kind === 'revolute').length).toBe(4); // closed loop
  });

  it('respects restrictive contexts: builders return null or valid-after-repair results', async () => {
    await fc.assert(fc.property(fc.integer({ min: 0, max: 1e9 }), fc.constantFrom(...MODULE_KINDS), (s, kind) => {
      const c = randomContext(s);
      const g = createEmptyGenome('d');
      const res = MODULE_BUILDERS[kind](g, c, new Rng(s), {});
      if (res) {
        for (const p of g.parts) expect(c.build.allowedParts).toContain(p.kind);
        for (const j of g.joints) expect(c.build.allowedJoints).toContain(j.kind);
        const r = genomeOps.repair(g, c, new Rng(s));
        if (r) expect(errs(r, c)).toEqual([]);
      }
    }), { numRuns: 300 });
  });
});
