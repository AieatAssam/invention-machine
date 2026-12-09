import { afterEach, describe, expect, it } from 'vitest';
import type { Frame } from '../core';
import { evaluateGenome } from './evaluate';
import { LiveSimulation, ReplayPlayer } from './live';
import { createLiveWorkerHost } from './liveHost';
import { createLoopbackWorker } from './loopback';
import type { LiveStatus } from './protocol';
import { createFakeDeps, fakeGenome, fakeSpec } from './testing/fakes';

const spec = fakeSpec({ duration: 0.5, settleTime: 0.1, timestep: 1 / 60 });
const live: LiveSimulation[] = [];
afterEach(() => { for (const l of live.splice(0)) l.dispose(); });

function mkLive(deps = createFakeDeps()) {
  const l = new LiveSimulation({
    createWorker: () => createLoopbackWorker((scope) => createLiveWorkerHost(scope, deps, { frameIntervalMs: 2, maxStepsPerTick: 1000 })),
  });
  live.push(l);
  return { l, deps };
}

const nextFrame = (l: LiveSimulation, pred: (s: LiveStatus) => boolean = () => true) =>
  new Promise<{ frame: Frame; status: LiveStatus; signals: Record<string, number> }>((res) => {
    const off = l.onFrame((frame, status, signals) => { if (pred(status)) { off(); res({ frame, status, signals }); } });
  });

describe('LiveSimulation (live mode)', () => {
  it('loads, steps, streams frames with signals and seeks by re-simulation', async () => {
    const { l, deps } = mkLive();
    const first = nextFrame(l);
    const { scene, info } = await l.load(spec, fakeGenome(2), { seed: 1 });
    expect(scene.bodies).toHaveLength(2);
    expect(info.dt).toBeCloseTo(1 / 60);
    const f0 = await first;
    expect(f0.status.simSteps).toBe(0);
    expect(f0.status.time).toBeCloseTo(-0.1);

    const stepped = nextFrame(l, (s) => s.simSteps === 10);
    l.step(10);
    const f1 = await stepped;
    expect(f1.status.playing).toBe(false);
    expect(f1.frame.transforms).toBeInstanceOf(Float32Array);
    expect(Object.keys(f1.signals).sort()).toEqual(['ctrl:a', 'sensor:b']);
    expect(f1.signals['sensor:b']).toBeCloseTo(f1.status.time, 5);
    expect(l.signals['sensor:b']).toBeCloseTo(f1.status.time, 5);

    const created = deps.counters.created;
    const seeked = nextFrame(l, (s) => s.simSteps > 0 && s.simSteps < 10);
    l.seek(-0.05);
    const f2 = await seeked;
    expect(deps.counters.created).toBe(created + 1); // backwards → re-simulated
    expect(f2.status.time).toBeGreaterThanOrEqual(-0.05 - 1e-9);

    const fwd = nextFrame(l, (s) => s.time >= 0.2);
    l.seek(0.2);
    await fwd;
    expect(deps.counters.created).toBe(created + 1); // forwards → continued
  });

  it('plays at a clamped speed to completion and reports the live score', async () => {
    const { l } = mkLive();
    await l.load(spec, fakeGenome(3), { seed: 1 });
    l.setSpeed(50); // clamped to 2×
    const finished = new Promise<{ fitness: number | undefined; status: LiveStatus }>((res) =>
      l.onFinished((score, status) => res({ fitness: score?.fitness, status })));
    l.play();
    const playing = await nextFrame(l, (s) => s.playing);
    expect(playing.status.speed).toBe(2);
    const { fitness, status } = await finished;
    expect(fitness).toBeCloseTo(0);
    expect(status.done).toBe(true);
    expect(status.playing).toBe(false);
  }, 10_000);

  it('pause stops stepping; restart rebuilds', async () => {
    const { l, deps } = mkLive();
    await l.load(spec, fakeGenome(3), { seed: 1 });
    l.play();
    await nextFrame(l, (s) => s.simSteps > 2);
    const paused = nextFrame(l, (s) => !s.playing);
    l.pause();
    const p = await paused;
    await new Promise((r) => setTimeout(r, 20));
    expect(l.status!.simSteps).toBe(p.status.simSteps);
    const c = deps.counters.created;
    const restarted = nextFrame(l, (s) => s.simSteps === 0);
    l.restart();
    await restarted;
    expect(deps.counters.created).toBe(c + 1);
  });

  it('reports load errors', async () => {
    const { l } = mkLive();
    await expect(l.load(spec, fakeGenome(1, 'bad', 'throw'), { seed: 1 })).rejects.toThrow(/cannot build/);
  });
});

describe('Replay playback', () => {
  const replay = evaluateGenome(createFakeDeps(), spec, fakeGenome(2), { seed: 1, record: true }).replay!;

  it('interpolates frames and clamps seeks', () => {
    const p = new ReplayPlayer(replay);
    expect(p.duration).toBeCloseTo((replay.frameCount - 1) * replay.frameDt);
    const a = p.frameAt(0);
    const b = p.frameAt(replay.frameDt);
    const mid = p.frameAt(replay.frameDt / 2);
    expect(a.transforms).toHaveLength(6);
    expect(mid.transforms[0]).toBeCloseTo((a.transforms[0] + b.transforms[0]) / 2, 5);
    expect(mid.jointState).toHaveLength(4);
    const end = p.frameAt(1e9);
    expect(end.transforms[0]).toBeCloseTo(replay.transforms[(replay.frameCount - 1) * 6], 5);
  });

  it('LiveSimulation plays a replay without a worker', async () => {
    let spawned = 0;
    const l = new LiveSimulation({ createWorker: () => { spawned++; throw new Error('no worker'); } });
    live.push(l);
    const seen: number[] = [];
    l.onFrame((f) => seen.push(f.time));
    const done = new Promise<void>((res) => l.onFinished(() => res()));
    const { duration } = l.loadReplay(replay);
    expect(l.currentMode).toBe('replay');
    l.setSpeed(2);
    l.seek(duration - 0.05);
    l.play();
    await done;
    expect(spawned).toBe(0);
    expect(seen.at(-1)).toBeCloseTo(duration);
    l.step(-3);
    expect(l.status!.time).toBeCloseTo(duration - 3 * replay.frameDt);
  });
});
