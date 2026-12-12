import { afterEach, describe, expect, it } from 'vitest';
import { DISQUALIFIED_FITNESS, type EvalResult } from '../core';
import { evaluateGenome } from './evaluate';
import { MainThreadBackend } from './mainThread';
import { poolSizeFor, throttleFor } from './perf';
import { EvaluationTimeoutError, WorkerPool, isSafetyTimeout } from './pool';
import { isAbortError } from './protocol';
import { createFakeDeps, fakeGenome, fakeSpec } from './testing/fakes';
import { createFarm } from './testing/workers';
import { createEvalWorkerHost } from './evalHost';
import { createLoopbackWorker } from './loopback';
import type { EvalWorkerToMain } from './protocol';

const spec = fakeSpec({ duration: 0.5, variations: 3 });
const genomes = (n: number, mode?: Parameters<typeof fakeGenome>[2]) =>
  Array.from({ length: n }, (_, i) => fakeGenome(i * 0.37, `g${i}`, i === 5 && mode ? mode : 'ok'));
const strip = (rs: EvalResult[]) => rs.map((r) => ({ ...r, wallMs: 0 }));

const pools: { dispose(): void }[] = [];
afterEach(() => { for (const p of pools.splice(0)) p.dispose(); });
const track = <T extends { dispose(): void }>(p: T): T => { pools.push(p); return p; };

describe('WorkerPool', () => {
  it('preserves input order and matches sequential evaluation for any worker count', async () => {
    const deps = createFakeDeps();
    const gs = genomes(20);
    const expected = strip(gs.map((g) => evaluateGenome(deps, spec, g, { seed: 4, variation: 'all' })));
    for (const size of [1, 3, 5]) {
      const farm = createFarm(createFakeDeps(), { latencySeed: size, maxLatency: 4 });
      const pool = track(new WorkerPool({ createWorker: farm.createWorker, size }));
      const got = await pool.evaluate(spec, gs, { seed: 4, variation: 'all' });
      expect(strip(got).map((r) => ({ ...r }))).toEqual(expected.map((r) => ({ ...r })));
      expect(farm.spawned).toBe(size);
    }
  });

  it('sends the challenge spec once per worker, dispatches small chunks', async () => {
    const farm = createFarm(createFakeDeps());
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 3, maxChunk: 2 }));
    await pool.evaluate(spec, genomes(24), { seed: 1 });
    await pool.evaluate(spec, genomes(24), { seed: 1 });
    expect(farm.sent.spec).toBe(3);
    expect(farm.sent.eval).toBeGreaterThanOrEqual(24); // 48 tasks in chunks of ≤ 2
    const st = pool.stats();
    expect(st.completed).toBe(48);
    expect(st.workers).toBe(3);
    expect(st.evalsPerSec).toBeGreaterThan(0);
    expect(st.stepsPerSec).toBeGreaterThan(0);
    expect(st.utilisation).toHaveLength(3);
    expect(st.queued).toBe(0);
    expect(st.inFlight).toBe(0);
  });

  it('sends a different spec when a new experiment starts', async () => {
    const farm = createFarm(createFakeDeps());
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 1 }));
    await pool.evaluate(spec, genomes(2), { seed: 1 });
    const other = fakeSpec({ id: 'other' });
    const [r] = await pool.evaluate(other, genomes(1), { seed: 1 });
    expect(r.challengeId).toBe('other');
    expect(farm.sent.spec).toBe(2);
  });

  it('handles concurrent batches from several bindings', async () => {
    const farm = createFarm(createFakeDeps(), { latencySeed: 3 });
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 2 }));
    const a = pool.bind(spec, { seed: 1 });
    const b = pool.bind(fakeSpec({ id: 'b' }), { seed: 1, variation: 1 });
    const [ra, rb] = await Promise.all([a.evaluate(genomes(6)), b.evaluate(genomes(6))]);
    expect(ra.map((r) => r.genomeId)).toEqual(genomes(6).map((g) => g.id));
    expect(rb.every((r) => r.challengeId === 'b')).toBe(true);
    expect(rb[0].fitness).toBeCloseTo(ra[0].fitness - 0.5);
  });

  it('cancellation drops queued tasks and rejects with AbortError; pool stays usable', async () => {
    const deps = createFakeDeps();
    const farm = createFarm(deps);
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 2, maxChunk: 1 }));
    const ac = new AbortController();
    const p = pool.evaluate(spec, genomes(40), { seed: 1, variation: 'all' }, ac.signal);
    setTimeout(() => ac.abort(), 5);
    const err = await p.catch((e) => e);
    expect(isAbortError(err)).toBe(true);
    await new Promise((r) => setTimeout(r, 30));
    expect(deps.counters.created).toBeLessThan(40 * 3);
    expect(pool.stats().queued).toBe(0);
    const again = await pool.evaluate(spec, genomes(4), { seed: 1 });
    expect(again).toHaveLength(4);
    expect(farm.sent.cancel ?? 0).toBeGreaterThanOrEqual(0);
  });

  it('rejects immediately for an already-aborted signal', async () => {
    const farm = createFarm(createFakeDeps());
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 1 }));
    const ac = new AbortController(); ac.abort();
    await expect(pool.evaluate(spec, genomes(2), { seed: 1 }, ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('terminates and respawns workers that do not acknowledge a cancel', async () => {
    const farm = createFarm(createFakeDeps(), { ignoreCancel: true });
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 2, maxChunk: 2, cancelGraceMs: 20 }));
    const ac = new AbortController();
    const p = pool.evaluate(spec, Array.from({ length: 10 }, (_, i) => fakeGenome(1, `s${i}`, 'slow')), { seed: 1, variation: 'all' }, ac.signal);
    setTimeout(() => ac.abort(), 10);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise((r) => setTimeout(r, 80));
    expect(farm.terminated).toBeGreaterThanOrEqual(1);
    expect(farm.spawned).toBeGreaterThan(2);
    const ok = await pool.evaluate(spec, genomes(3), { seed: 1 });
    expect(ok.every((r) => r.valid)).toBe(true);
    expect(pool.stats().crashes).toBe(0); // cancellation kills are not crashes
  });

  it('recovers from a worker crash: that genome is invalid, the rest complete', async () => {
    const farm = createFarm(createFakeDeps(), { crashOnMode: true });
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 2, maxChunk: 3 }));
    const gs = genomes(12, 'crash');
    const rs = await pool.evaluate(spec, gs, { seed: 1 });
    expect(rs.map((r) => r.genomeId)).toEqual(gs.map((g) => g.id));
    expect(rs[5].valid).toBe(false);
    expect(rs[5].fitness).toBe(DISQUALIFIED_FITNESS);
    expect(rs[5].score.disqualified?.id).toBe('runtime:worker-crash');
    expect(rs.filter((r, i) => i !== 5).every((r) => r.valid)).toBe(true);
    expect(farm.spawned).toBe(3);
    expect(pool.stats().crashes).toBe(1);
  });

  it('kills workers stuck past the hard time limit and marks the genome timed out (no retries)', async () => {
    const farm = createFarm(createFakeDeps(), { hangOnMode: true });
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 2, taskTimeoutMs: 30, hardTimeoutGraceMs: 20, watchdogMs: 10, timeoutRetries: 0 }));
    const gs = genomes(8, 'hang');
    const rs = await pool.evaluate(spec, gs, { seed: 1 });
    expect(rs[5].valid).toBe(false);
    expect(rs[5].integrity).toEqual(['timeout']);
    expect(rs[5].score.disqualified?.id).toBe('runtime:hard-timeout');
    expect(rs[5].fitness).toBe(DISQUALIFIED_FITNESS);
    expect(isSafetyTimeout(rs[5])).toBe(true);
    expect(rs.filter((_, i) => i !== 5).every((r) => r.valid)).toBe(true);
    expect(farm.spawned).toBe(3);
    expect(pool.stats().safetyTimeouts).toBe(1);
  });

  it('retries a hard timeout on fresh workers with a doubled budget before flagging it (wall clock is a safety abort only)', async () => {
    const farm = createFarm(createFakeDeps(), { hangOnMode: true });
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 2, taskTimeoutMs: 30, hardTimeoutGraceMs: 20, watchdogMs: 10, timeoutRetries: 2 }));
    const rs = await pool.evaluate(spec, genomes(8, 'hang'), { seed: 1 });
    expect(rs[5].integrity).toEqual(['timeout']);
    expect(rs[5].score.disqualified?.id).toBe('runtime:hard-timeout');
    expect(rs[5].score.disqualified?.label).toMatch(/Infrastructure: .*3 attempts/);
    expect(rs.filter((_, i) => i !== 5).every((r) => r.valid)).toBe(true);
    expect(farm.spawned).toBe(2 + 3); // every attempt hung and was killed
    expect(pool.stats().safetyTimeouts).toBe(1);
  });

  it('a soft (busy-time) timeout is retried on a doubled budget and then succeeds — same result as without a limit', async () => {
    const slowSpec = fakeSpec({ duration: 0.2, timestep: 0.01 }); // 20 steps × ≥2 ms busy
    const g = [fakeGenome(1, 'a'), fakeGenome(2, 'slow', 'slow'), fakeGenome(3, 'c')];
    const farm = createFarm(createFakeDeps());
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 1, timeoutRetries: 6 }));
    const rs = await pool.evaluate(slowSpec, g, { seed: 1, maxWallMs: 10 });
    const ref = g.map((x) => evaluateGenome(createFakeDeps(), slowSpec, x, { seed: 1 }));
    expect(strip(rs)).toEqual(strip(ref));
    expect(rs[1].valid).toBe(true);
    expect(farm.sent.eval).toBeGreaterThan(1); // the slow one was re-sent
    expect(pool.stats().safetyTimeouts).toBe(0);
  });

  it('maxWallMs counts busy time only: throttle sleeps (background tab) never turn work into a timeout', async () => {
    // Deterministic fake clock: every read costs 0.05 ms of "work"; every throttle sleep makes
    // 500 ms of wall time pass (a heavily throttled hidden tab). With a wall-clock deadline the
    // evaluation would time out after the first sleep; with busy time it must not.
    let t = 0;
    let slept = 0;
    const clock = {
      now: () => (t += 0.05),
      setTimeout: (cb: () => void, ms: number) => { t += ms * 50; slept += ms * 50; return setTimeout(cb, 0); },
      clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
    };
    const w = createLoopbackWorker((scope) => createEvalWorkerHost(scope, createFakeDeps(), { clock, throttle: { sliceMs: 0, sleepMs: 10 }, yieldEvery: 4 }));
    const result = await new Promise<EvalResult>((resolve, reject) => {
      w.listen((m) => { const msg = m as EvalWorkerToMain; if (msg.type === 'result') resolve(msg.result); }, reject);
      w.postMessage({ type: 'spec', specId: 1, spec });
      w.postMessage({ type: 'eval', tasks: [{ taskId: 1, specId: 1, genome: fakeGenome(2, 'g'), opts: { seed: 1, maxWallMs: 100 } }] });
    });
    w.terminate();
    expect(slept).toBeGreaterThan(1000); // wall time far beyond maxWallMs…
    expect(result.integrity).toEqual([]); // …but not a timeout
    expect(result.valid).toBe(true);
    expect(result.wallMs).toBeLessThan(100);
  });

  it("safetyTimeoutPolicy 'fail' rejects the batch with EvaluationTimeoutError instead of producing a fitness", async () => {
    const farm = createFarm(createFakeDeps(), { hangOnMode: true });
    const pool = track(new WorkerPool({
      createWorker: farm.createWorker, size: 2, taskTimeoutMs: 20, hardTimeoutGraceMs: 10, watchdogMs: 5, timeoutRetries: 1, safetyTimeoutPolicy: 'fail',
    }));
    const err = await pool.evaluate(spec, genomes(8, 'hang'), { seed: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(EvaluationTimeoutError);
    expect((err as EvaluationTimeoutError).attempts).toBe(2);
    expect((err as EvaluationTimeoutError).genomeId).toBe('g5');
  });

  it('streams each result once, as it completes, with its batch index', async () => {
    const farm = createFarm(createFakeDeps(), { latencySeed: 3, maxLatency: 4 });
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 3 }));
    const gs = genomes(12);
    const seen: [number, string][] = [];
    const rs = await pool.evaluate(spec, gs, { seed: 1 }, undefined, (i, r) => { seen.push([i, r.genomeId]); });
    expect(seen).toHaveLength(12);
    expect(new Set(seen.map(([i]) => i)).size).toBe(12);
    for (const [i, id] of seen) expect(id).toBe(gs[i].id);
    expect(rs.map((r) => r.genomeId)).toEqual(gs.map((g) => g.id));
    // a throwing listener never breaks evaluation
    const rs2 = await pool.bind(spec, { seed: 1 }).evaluateWith(gs.slice(0, 3), {}, undefined, () => { throw new Error('ui bug'); });
    expect(rs2).toHaveLength(3);
  });

  it('recycles workers after N evaluations and on WASM growth, without changing results', async () => {
    const gs = genomes(14);
    const ref = strip(await track(new WorkerPool({ createWorker: createFarm(createFakeDeps()).createWorker, size: 2 })).evaluate(spec, gs, { seed: 3, variation: 'all' }));
    const farmN = createFarm(createFakeDeps());
    const byCount = track(new WorkerPool({ createWorker: farmN.createWorker, size: 2, maxChunk: 1, recycleAfterEvals: 3 }));
    expect(strip(await byCount.evaluate(spec, gs, { seed: 3, variation: 'all' }))).toEqual(ref);
    expect(farmN.spawned).toBeGreaterThan(2);
    expect(byCount.stats().recycled).toBe(farmN.spawned - 2);
    // memory: worker index 0 reports 300 MiB (> 256 MiB default threshold), later workers 10 MiB
    const farmM = createFarm(createFakeDeps(), { memoryProbe: (w) => (w === 0 ? 300 : 10) * 1024 * 1024 });
    const byMem = track(new WorkerPool({ createWorker: farmM.createWorker, size: 1, maxChunk: 1 }));
    expect(strip(await byMem.evaluate(spec, gs, { seed: 3, variation: 'all' }))).toEqual(ref);
    expect(farmM.spawned).toBe(2);
    expect(byMem.stats().wasmBytes).toEqual([10 * 1024 * 1024]);
  });

  it('recycle() replaces idle workers now; an idle pool replaces used workers after idleRecycleMs', async () => {
    const farm = createFarm(createFakeDeps());
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 2, idleRecycleMs: 40 }));
    await pool.evaluate(spec, genomes(6), { seed: 1 });
    expect(farm.spawned).toBe(2);
    await new Promise((r) => setTimeout(r, 120));
    expect(farm.spawned).toBe(4); // both used workers replaced by fresh ones
    expect(farm.terminated).toBe(2);
    await new Promise((r) => setTimeout(r, 120));
    expect(farm.spawned).toBe(4); // fresh (unused) workers are left alone
    pool.recycle();
    expect(farm.spawned).toBe(6);
    expect((await pool.evaluate(spec, genomes(3), { seed: 1 })).every((r) => r.valid)).toBe(true);
  });

  it('warmUp() spawns the workers and initialises physics before the first task', async () => {
    const deps = createFakeDeps();
    const farm = createFarm(deps);
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 3 }));
    await pool.warmUp();
    expect(farm.spawned).toBe(3);
    expect(farm.sent.warmup).toBe(3);
    expect(deps.counters.inits).toBe(3);
    expect(farm.sent.eval ?? 0).toBe(0);
    const rs = await pool.evaluate(spec, genomes(4), { seed: 1 });
    expect(rs.every((r) => r.valid)).toBe(true);
    expect(deps.counters.inits).toBe(3); // no second init
    // recycled workers come back warm
    pool.recycle();
    await pool.warmUp();
    expect(deps.counters.inits).toBe(6);
  });

  it('fails batches when workers cannot initialise physics', async () => {
    const farm = createFarm(createFakeDeps({ initFails: true }));
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 2 }));
    await expect(pool.evaluate(spec, genomes(4), { seed: 1 })).rejects.toThrow(/wasm init failed/);
    await expect(pool.evaluate(spec, genomes(1), { seed: 1 })).rejects.toThrow(/wasm init failed/);
  });

  it('global pause halts progress until resume', async () => {
    const farm = createFarm(createFakeDeps());
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 2 }));
    pool.pause();
    let done = false;
    const p = pool.evaluate(spec, genomes(6), { seed: 1 }).then((r) => { done = true; return r; });
    await new Promise((r) => setTimeout(r, 30));
    expect(done).toBe(false);
    expect(pool.paused).toBe(true);
    pool.resume();
    expect(await p).toHaveLength(6);
  });

  it('per-binding pause holds only that binding', async () => {
    const farm = createFarm(createFakeDeps());
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 1 }));
    const a = pool.bind(spec, { seed: 1 });
    const b = pool.bind(spec, { seed: 1 });
    a.pause();
    let aDone = false;
    const pa = a.evaluate(genomes(3)).then(() => { aDone = true; });
    await b.evaluate(genomes(3));
    expect(aDone).toBe(false);
    a.resume();
    await pa;
    expect(aDone).toBe(true);
  });

  it('transfers recorded replays intact', async () => {
    const farm = createFarm(createFakeDeps());
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, size: 1 }));
    const b = pool.bind(spec, { seed: 1 });
    const [r] = await b.evaluateWith([fakeGenome(2)], { record: true, variation: 'all' });
    expect(r.replay!.transforms).toBeInstanceOf(Float32Array);
    expect(r.replay!.transforms.length).toBe(r.replay!.frameCount * 6);
    expect(r.replay!.transforms.byteLength).toBeGreaterThan(0);
  });

  it('resizes with the perf mode and throttles workers in battery / background mode', async () => {
    const farm = createFarm(createFakeDeps());
    const pool = track(new WorkerPool({ createWorker: farm.createWorker, perfMode: 'max', hardware: { hardwareConcurrency: 8 } }));
    expect(pool.size).toBe(7);
    await pool.evaluate(spec, genomes(14), { seed: 1 });
    expect(pool.workerCount).toBe(7);
    pool.setPerfMode('battery');
    expect(pool.size).toBe(1);
    expect(pool.workerCount).toBe(1);
    pool.setBackground(true);
    const rs = await pool.evaluate(spec, genomes(3), { seed: 1 });
    expect(rs).toHaveLength(3);
    expect(farm.sent.throttle).toBeGreaterThan(7);
  });

  it('dispose rejects pending batches', async () => {
    const farm = createFarm(createFakeDeps(), { latencySeed: 2, maxLatency: 10 });
    const pool = new WorkerPool({ createWorker: farm.createWorker, size: 1 });
    const p = pool.evaluate(spec, genomes(10), { seed: 1 });
    pool.dispose();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('perf modes', () => {
  it('sizes pools from cores, mode and device limits', () => {
    expect(poolSizeFor('battery', { hardwareConcurrency: 16 })).toBe(1);
    // balanced: all cores but two (UI thread + live-view worker), at most 8 (was ⌊cores/2⌋ = 4 until 2026-12-12)
    expect(poolSizeFor('balanced', { hardwareConcurrency: 8 })).toBe(6);
    expect(poolSizeFor('balanced', { hardwareConcurrency: 4 })).toBe(2);
    expect(poolSizeFor('balanced', { hardwareConcurrency: 32 })).toBe(8);
    expect(poolSizeFor('max', { hardwareConcurrency: 8 })).toBe(7);
    expect(poolSizeFor('max', { hardwareConcurrency: 1 })).toBe(1);
    expect(poolSizeFor('balanced', { hardwareConcurrency: 1 })).toBe(1);
    expect(poolSizeFor('max', { hardwareConcurrency: 8, mobile: true })).toBe(4);
    expect(poolSizeFor('balanced', { hardwareConcurrency: 8, mobile: true })).toBe(2);
    expect(poolSizeFor('max', { hardwareConcurrency: 8, deviceMemory: 2 })).toBe(2);
    expect(poolSizeFor('max', {})).toBe(1);
    expect(throttleFor('battery').sleepMs).toBeGreaterThan(0);
    expect(throttleFor('max', true).sleepMs).toBeGreaterThan(0);
  });
});

describe('MainThreadBackend', () => {
  it('matches evaluateGenome, yields between slices and supports abort', async () => {
    const deps = createFakeDeps();
    let yields = 0;
    const be = new MainThreadBackend(deps, { sliceMs: 0, yieldFn: async () => { yields++; } });
    const gs = genomes(5);
    const rs = await be.evaluate(spec, gs, { seed: 2, variation: 'all' });
    expect(strip(rs)).toEqual(strip(gs.map((g) => evaluateGenome(createFakeDeps(), spec, g, { seed: 2, variation: 'all' }))));
    expect(yields).toBeGreaterThan(5);
    expect(be.stats().completed).toBe(5);

    const ac = new AbortController();
    let n = 0;
    const be2 = new MainThreadBackend(deps, { sliceMs: 0, yieldFn: async () => { if (++n === 3) ac.abort(); } });
    const created0 = deps.counters.created;
    const p = be2.evaluate(spec, genomes(50), { seed: 2, variation: 'all' }, ac.signal);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(deps.counters.created - created0).toBeLessThan(5);
    expect(deps.counters.disposed).toBe(deps.counters.created);
  });

  it('lazy-loads deps once and honours pause', async () => {
    const deps = createFakeDeps();
    let loads = 0;
    const be = new MainThreadBackend(async () => { loads++; return deps; }, { sliceMs: 1 });
    const b = be.bind(spec, { seed: 1 });
    b.pause();
    let done = false;
    const p = b.evaluate(genomes(2)).then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toBe(false);
    b.resume();
    await p;
    await be.evaluate(spec, genomes(2), { seed: 1 });
    expect(loads).toBe(1);
    expect(deps.counters.inits).toBe(1);
  });
});
