/**
 * ADVERSARIAL — numerical stability, determinism, WASM state leakage and
 * resource leaks of the evaluation pipeline (evaluateGenome + real deps).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { Rng, type ChallengeSpec, type Genome } from '../../src/core';
import { createSimulation } from '../../src/physics';
import { genomeOps } from '../../src/genome';
import { evaluateGenomeSteps } from '../../src/runtime';
import { SEED_CHALLENGES } from '../../src/challenges/seed';
import {
  constant, ctxOf, evalG, fingerprint, genome, motor, plate, ready, realEvalDeps, resultViolations, revolute, wheel,
} from './helpers';

// Capture the Rapier WASM linear memory so leaks are measured directly (WASM memory never shrinks).
let wasmMemory: WebAssembly.Memory | null = null;
const origInstantiate = WebAssembly.instantiate;
(WebAssembly as unknown as { instantiate: unknown }).instantiate = async (...args: unknown[]) => {
  const r = await (origInstantiate as (...a: unknown[]) => Promise<unknown>)(...args);
  const inst = (r as { instance?: WebAssembly.Instance }).instance ?? (r as WebAssembly.Instance);
  for (const v of Object.values(inst.exports ?? {})) if (v instanceof WebAssembly.Memory) wasmMemory = v;
  return r;
};
beforeAll(async () => { await ready(); WebAssembly.instantiate = origInstantiate; });

/** Seed challenges shortened so a fuzz case costs ~10 ms. */
const SHORT: ChallengeSpec[] = SEED_CHALLENGES.map((c) => ({ ...c, simulation: { ...c.simulation, duration: Math.min(2, c.simulation.duration), settleTime: Math.min(0.5, c.simulation.settleTime) } }));

function evolvedGenome(spec: ChallengeSpec, seed: number, mutations: number): Genome {
  const ctx = ctxOf(spec);
  const rng = new Rng(seed);
  let g = genomeOps.random(ctx, rng);
  for (let k = 0; k < mutations; k++) g = genomeOps.mutate(g, ctx, rng, rng.range(0.1, 1));
  return g;
}

describe('fuzz: validator-valid genomes × seed challenges', () => {
  it('evaluateGenome never throws and always returns finite, well-formed results', async () => {
    await fc.assert(fc.property(
      fc.integer({ min: 0, max: SHORT.length - 1 }), fc.integer({ min: 1, max: 2 ** 31 - 1 }), fc.integer({ min: 0, max: 6 }),
      fc.constantFrom<0 | 1 | 2 | 'all'>(0, 1, 2, 'all'), fc.option(fc.constantFrom('muddy', 'lightweight', 'weak-motors', 'high-gravity', 'lean', 'no-welds', 'does-not-exist')),
      (ci, seed, muts, variation, difficulty) => {
        const spec = SHORT[ci];
        const g = evolvedGenome(spec, seed, muts);
        const r = evalG(spec, g, { seed, variation, difficulty: difficulty ?? undefined });
        expect(resultViolations(r)).toEqual([]);
        if (!r.valid) expect(r.integrity.length).toBeGreaterThan(0);
      },
    ), { numRuns: 60, seed: 4242 });
  });

  it('hostile-but-typed genomes (NaN, ±Infinity, −0, 1e308, negative sizes) are rejected, never scored or thrown', async () => {
    const nasty = fc.constantFrom(NaN, Infinity, -Infinity, -0, 1e308, -1e308, 5e-324, -1, 0, 1e9);
    await fc.assert(fc.property(fc.integer({ min: 0, max: SHORT.length - 1 }), fc.array(nasty, { minLength: 12, maxLength: 12 }), (ci, v) => {
      const spec = SHORT[ci];
      const g = genome([
        plate('a', v[0], v[1], v[2], v[3], { angle: v[4], density: v[5] }),
        wheel('w', 0, 0.2, v[6], { friction: v[7], restitution: v[8], layer: v[9] }),
      ], [revolute('j', 'a', 'w', { x: v[10], y: v[11] }, { x: 0, y: 0 }, { motor: motor('c', v[2], v[3]) })], { controllers: [constant('c', v[0])] });
      const r = evalG(spec, g);
      expect(resultViolations(r)).toEqual([]);
      if ([...v].some((x) => !Number.isFinite(x))) expect(r.valid).toBe(false);
    }), { numRuns: 80, seed: 99 });
  });

  it('structurally malformed objects passed as genomes never throw', async () => {
    await fc.assert(fc.property(fc.anything({ maxDepth: 3 }), (junk) => {
      for (const g of [junk, { ...(typeof junk === 'object' && junk ? junk : {}), parts: [], joints: [] }, { parts: [junk], joints: [junk] }]) {
        const r = evalG(SHORT[0], g as Genome);
        expect(r.valid).toBe(false);
        expect(resultViolations(r)).toEqual([]);
      }
    }), { numRuns: 150, seed: 7 });
  });
});

describe('determinism & WASM state isolation', () => {
  it('same inputs → identical EvalResult, also after interleaving other simulations', () => {
    for (const spec of SHORT) {
      const a = evolvedGenome(spec, 11, 3), b = evolvedGenome(spec, 12, 5);
      const r1 = fingerprint(evalG(spec, a, { seed: 5 }));
      const r2 = fingerprint(evalG(spec, a, { seed: 5 }));
      // interleave: other genome, other challenge, a half-stepped sim left alive, then a again
      evalG(spec, b, { seed: 9, variation: 'all' });
      evalG(SHORT[(SHORT.indexOf(spec) + 1) % SHORT.length], b, { seed: 3 });
      const dangling = createSimulation(spec, b, { seed: 77 });
      for (let i = 0; i < 50; i++) dangling.step();
      const r3 = fingerprint(evalG(spec, a, { seed: 5 }));
      dangling.dispose();
      expect(r2).toBe(r1);
      expect(r3).toBe(r1);
    }
  });

  it('two simulations stepped in lock-step do not influence each other', () => {
    const spec = SHORT[1];
    const g = evolvedGenome(spec, 21, 2);
    const solo = createSimulation(spec, g, { seed: 1 });
    const trace = (s: typeof solo) => JSON.stringify(Array.from(s.frame().transforms));
    const soloTrace: string[] = [];
    while (!solo.done) { if (!solo.step()) break; soloTrace.push(trace(solo)); }
    solo.dispose();
    const x = createSimulation(spec, g, { seed: 1 }), y = createSimulation(spec, evolvedGenome(spec, 22, 4), { seed: 2 });
    const xTrace: string[] = [];
    while (!x.done) { if (!x.step()) break; xTrace.push(trace(x)); if (!y.done) y.step(); }
    x.dispose(); y.dispose();
    expect(xTrace).toEqual(soloTrace);
  });
});

describe('resource leaks', () => {
  it('creating/disposing 2000 simulations does not grow WASM memory unboundedly', () => {
    const spec = SEED_CHALLENGES[1];
    const g = genome([plate('a', 0, 0.3, 0.6, 0.4), wheel('w', 0, 0.3, 0.2, { layer: 1 })],
      [revolute('j', 'a', 'w', { x: 0, y: 0 }, { x: 0, y: 0 }, { motor: motor('c', 50, 5) })], { controllers: [constant('c', 1)] });
    const churn = (n: number) => { for (let i = 0; i < n; i++) { const s = createSimulation(spec, g, { seed: i }); s.step(); s.step(); s.dispose(); } };
    churn(200); // warm-up: allocator high-water mark
    const before = wasmMemory?.buffer.byteLength ?? 0;
    churn(2000);
    const after = wasmMemory?.buffer.byteLength ?? 0;
    expect(wasmMemory).not.toBeNull();
    // A leak of even 1 KiB per simulation would grow memory by ≥ 2 MiB.
    expect(after - before).toBeLessThan(2 * 1024 * 1024);
  });

  it('cancelling evaluations mid-run (generator.return) releases the simulation', () => {
    const spec = SEED_CHALLENGES[0];
    const g = evolvedGenome(spec, 5, 1);
    const cycle = (n: number) => {
      for (let i = 0; i < n; i++) {
        const gen = evaluateGenomeSteps(realEvalDeps, spec, g, { seed: i }, { yieldEvery: 16 });
        gen.next(); gen.next();
        gen.return(undefined as never);
      }
    };
    cycle(50);
    const before = wasmMemory?.buffer.byteLength ?? 0;
    cycle(600);
    expect((wasmMemory?.buffer.byteLength ?? 0) - before).toBeLessThan(2 * 1024 * 1024);
  });
});
