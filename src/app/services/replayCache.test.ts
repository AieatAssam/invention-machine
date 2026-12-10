// M3: the preview/replay cache is bounded by BYTES and shares scenes.
import { describe, expect, it } from 'vitest';
import type { Replay, SceneBody, SceneDescription } from '@/core';
import { ReplayCache, SceneStore, deepEqual, estimateBytes, replayBudgetBytes, replayFrameBytes } from './replayCache';

const MiB = 1024 * 1024;
const clone = <T>(x: T): T => structuredClone(x);

function terrain(points: number, seed = 0): SceneBody {
  return {
    index: 1, id: 'ground', source: 'terrain', layer: 0, dynamic: false, mass: 0,
    shapes: [{ type: 'polyline', points: Array.from({ length: points }, (_, i) => ({ x: i * 0.1, y: Math.sin(i + seed) })) }],
  };
}
function scene(challengeId: string, genomeId: string, terrainPoints = 4000, seed = 0): SceneDescription {
  return {
    challengeId, genomeId, dt: 1 / 120, gears: [], regions: [], mounts: [], joints: [],
    bounds: { min: { x: -1, y: -1 }, max: { x: 1, y: 1 } },
    bodies: [
      { index: 0, id: `${genomeId}-p`, source: 'machine', partKind: 'plate', layer: 0, dynamic: true, mass: 1, shapes: [{ type: 'box', width: 0.5, height: 0.2 }] },
      terrain(terrainPoints, seed),
    ],
  };
}
function replay(sc: SceneDescription, frames = 480): Replay {
  const bodies = sc.bodies.length;
  return {
    replayFormatVersion: 1, scene: sc, frameDt: 1 / 8, frameCount: frames, seed: 1, variationIndex: 0,
    transforms: new Float32Array(frames * bodies * 3), energy: new Float32Array(frames * 5),
  };
}

describe('replay cache budget', () => {
  it('is 96 MiB on desktops and smaller on low-memory or mobile devices', () => {
    expect(replayBudgetBytes({ deviceMemory: 8, userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe(96 * MiB);
    expect(replayBudgetBytes({ userAgent: 'Mozilla/5.0 (Macintosh)' })).toBe(96 * MiB); // no deviceMemory (Safari/Firefox)
    expect(replayBudgetBytes({ deviceMemory: 4 })).toBe(48 * MiB);
    expect(replayBudgetBytes({ deviceMemory: 2 })).toBe(24 * MiB);
    expect(replayBudgetBytes({ deviceMemory: 0.5 })).toBe(16 * MiB);
    expect(replayBudgetBytes({ deviceMemory: 8, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) Mobile' })).toBe(48 * MiB);
    expect(replayBudgetBytes({ coarsePointer: true })).toBe(48 * MiB);
  });
});

describe('ReplayCache accounting', () => {
  it('counts frame bytes exactly and each shared scene once', () => {
    const c = new ReplayCache({ maxBytes: 1024 * MiB });
    const a = replay(scene('big', 'g1'));
    c.set('a', a);
    const after1 = c.stats();
    expect(after1.frameBytes).toBe(replayFrameBytes(a));
    expect(after1.frameBytes).toBe(a.transforms.byteLength + a.energy.byteLength + 256);
    expect(after1.sceneBytes).toBeGreaterThan(4000 * 2 * 8); // the terrain polyline dominates
    // the same (challenge, genome) recorded again (structured clone, as from a worker): scene shared
    const b = c.set('b', replay(clone(scene('big', 'g1'))));
    expect(b.scene).toBe(c.get('a')!.scene);
    expect(c.stats().sceneBytes).toBe(after1.sceneBytes);
    expect(c.stats().scenes).toBe(1);
    // another genome on the same challenge: its own small scene, but the terrain shapes are shared
    const d = c.set('d', replay(clone(scene('big', 'g2'))));
    expect(d.scene).not.toBe(b.scene);
    expect(d.scene.bodies[1].shapes).toBe(b.scene.bodies[1].shapes);
    expect(c.stats().shapeArrays).toBe(1);
    expect(c.stats().sceneBytes - after1.sceneBytes).toBeLessThan(2048);
    // a different terrain (e.g. another variation) is NOT merged
    const e = c.set('e', replay(scene('big', 'g3', 4000, 1)));
    expect(e.scene.bodies[1].shapes).not.toBe(b.scene.bodies[1].shapes);
    expect(c.stats().shapeArrays).toBe(2);
  });

  it('releases shared parts only when their last entry goes', () => {
    const c = new ReplayCache({ maxBytes: 1024 * MiB });
    c.set('a', replay(scene('big', 'g1')));
    c.set('b', replay(clone(scene('big', 'g1'))));
    c.set('c', replay(clone(scene('big', 'g2'))));
    const full = c.stats();
    c.delete('a');
    expect(c.stats().sceneBytes).toBe(full.sceneBytes);
    c.delete('b');
    expect(c.stats().scenes).toBe(1);
    expect(c.stats().shapeArrays).toBe(1); // still used by g2
    c.deleteWhere((k) => k === 'c');
    expect(c.stats()).toEqual({ entries: 0, bytes: 0, frameBytes: 0, sceneBytes: 0, scenes: 0, shapeArrays: 0 });
  });

  it('evicts least-recently-used entries to stay within the byte budget', () => {
    const one = replayFrameBytes(replay(scene('s', 'x', 10)));
    const c = new ReplayCache({ maxBytes: 64 * 1024 + 5 * one });
    for (let i = 0; i < 20; i++) c.set(`k${i}`, replay(scene('s', `g${i}`, 10)));
    expect(c.bytes).toBeLessThanOrEqual(c.maxBytes);
    expect(c.size).toBeLessThan(20);
    expect(c.has('k19')).toBe(true);
    expect(c.has('k0')).toBe(false);
    // touching an old entry protects it from the next eviction
    const oldest = [...Array(20).keys()].map((i) => `k${i}`).find((k) => c.has(k))!;
    c.get(oldest);
    c.set('k20', replay(scene('s', 'g20', 10)));
    expect(c.has(oldest)).toBe(true);
    expect(c.bytes).toBeLessThanOrEqual(c.maxBytes);
  });

  it('the review\'s worst case stays inside the budget (600 max-size previews ≈ 0.76 GiB before)', () => {
    const budget = 96 * MiB;
    const c = new ReplayCache({ maxBytes: budget, maxEntries: { preview: 600, replay: 24 } });
    // ≈400 KB scene (27 polylines × 400 points) + 1983 B/frame × 480 frames, as measured in the review
    const big = (g: number): SceneDescription => {
      const sc = scene('max-size', `g${g}`, 10);
      sc.bodies = [sc.bodies[0], ...Array.from({ length: 27 }, (_, i) => ({ ...terrain(400, i), id: `t${i}`, index: i + 1 }))];
      return sc;
    };
    const frames = (sc: SceneDescription): Replay => ({ ...replay(sc), transforms: new Float32Array(Math.floor((1983 * 480) / 4) - 480 * 5) });
    for (let g = 0; g < 600; g++) c.set(`p|max-size:g${g}`, frames(clone(big(g))), 'preview');
    expect(c.bytes).toBeLessThanOrEqual(budget);
    expect(c.stats().shapeArrays).toBe(27); // terrain stored once for all genomes
    // without sharing, the entries kept would have cost far more than the budget
    const kept = c.size;
    expect(kept).toBeGreaterThan(80);
    expect(kept * (estimateBytes(big(0)) + 1983 * 480)).toBeGreaterThan(budget);
  });

  it('per-group entry caps still apply', () => {
    const c = new ReplayCache({ maxBytes: 1024 * MiB, maxEntries: { replay: 2 } });
    for (let i = 0; i < 5; i++) c.set(`r${i}`, replay(scene('s', `g${i}`, 10)), 'replay');
    c.set('p0', replay(scene('s', 'p', 10)), 'preview');
    expect(['r0', 'r1', 'r2', 'r3', 'r4', 'p0'].filter((k) => c.has(k))).toEqual(['r3', 'r4', 'p0']);
  });
});

describe('SceneStore / helpers', () => {
  it('deepEqual and estimateBytes behave on scene-like data', () => {
    const a = scene('c', 'g', 50);
    expect(deepEqual(a, clone(a))).toBe(true);
    const b = clone(a); (b.bodies[1].shapes[0] as { points: { x: number }[] }).points[3].x += 1e-6;
    expect(deepEqual(a, b)).toBe(false);
    expect(deepEqual({ x: NaN }, { x: NaN })).toBe(true);
    expect(deepEqual([1, 2], { 0: 1, 1: 2 })).toBe(false);
    expect(estimateBytes(scene('c', 'g', 1000))).toBeGreaterThan(estimateBytes(scene('c', 'g', 10)));
  });

  it('a machine body with the same id as a world body is never merged with it', () => {
    const s = new SceneStore();
    const x = s.acquire(scene('c', 'g1', 20));
    const y = s.acquire(scene('c', 'g2', 20));
    expect(y.scene.bodies[0].shapes).not.toBe(x.scene.bodies[0].shapes);
    expect(y.scene.bodies[1].shapes).toBe(x.scene.bodies[1].shapes);
    s.release(x); s.release(y);
    expect(s.bytes).toBe(0);
  });
});
