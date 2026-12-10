import { beforeAll, describe, expect, it } from 'vitest';
import { BEHAVIOR_DIMS, DISQUALIFIED_FITNESS, type ChallengeSpec, type Genome } from '../core';
import { sprint } from '../challenges/seed';
import { realRuntimeDeps } from './deps.real';
import { evaluateGenome, evaluateGenomeSteps, withResolveCache } from './evaluate';
import { createFakeDeps, fakeGenome, fakeSpec } from './testing/fakes';

const spec = fakeSpec({ duration: 1, timestep: 1 / 60, settleTime: 0.1, variations: 3 });
const totalSteps = Math.round((0.1 + 1) * 60);
const scoredSteps = 60;

describe('evaluateGenome', () => {
  it('runs settle + scored phase, calls the tracker only while scored, disposes', () => {
    const deps = createFakeDeps();
    const r = evaluateGenome(deps, spec, fakeGenome(2.5), { seed: 7 });
    expect(r.valid).toBe(true);
    expect(r.integrity).toEqual([]);
    expect(r.fitness).toBeCloseTo(-0.25);
    expect(r.fitnessWorst).toBe(r.fitness);
    expect(r.score.objectives).toEqual({ x: 2.5, v: 0 });
    expect(Math.abs(r.simSteps - totalSteps)).toBeLessThanOrEqual(1);
    expect(Math.abs(deps.counters.onStep - scoredSteps)).toBeLessThanOrEqual(1);
    expect(r.behavior).toHaveLength(BEHAVIOR_DIMS);
    expect(r.genomeId).toBe('g-2.5');
    expect(r.challengeId).toBe('fake-challenge');
    expect(r.replay).toBeUndefined();
    expect(deps.counters.created).toBe(1);
    expect(deps.counters.disposed).toBe(1);
    expect(deps.counters.resolves[0]).toEqual({ variationIndex: 0, difficulty: undefined });
  });

  it('exits early on disqualification with DISQUALIFIED_FITNESS but stays valid', () => {
    const deps = createFakeDeps();
    const r = evaluateGenome(deps, spec, fakeGenome(3, 'dq', 'dq'), { seed: 1 });
    expect(r.valid).toBe(true);
    expect(r.fitness).toBe(DISQUALIFIED_FITNESS);
    expect(r.score.disqualified?.id).toBe('fake-dq');
    expect(r.score.success).toBe(false);
    expect(r.simSteps).toBeLessThan(totalSteps);
    expect(deps.counters.disposed).toBe(1);
  });

  it('integrity failures produce invalid but well-formed results', () => {
    const deps = createFakeDeps();
    const r = evaluateGenome(deps, spec, fakeGenome(3, 'boom', 'explode'), { seed: 1 });
    expect(r.valid).toBe(false);
    expect(r.integrity).toContain('explosion');
    expect(r.fitness).toBe(DISQUALIFIED_FITNESS);
    expect(r.score.disqualified?.id).toBe('integrity:explosion');
    expect(r.physical.mass).toBe(3);
    expect(r.behavior).toHaveLength(BEHAVIOR_DIMS);
    expect(deps.counters.disposed).toBe(1);
  });

  it('non-finite fitness / physical values are sanitised', () => {
    const r = evaluateGenome(createFakeDeps(), spec, fakeGenome(3, 'n', 'nan'), { seed: 1 });
    expect(r.valid).toBe(false);
    expect(r.integrity).toContain('nan');
    expect(r.fitness).toBe(DISQUALIFIED_FITNESS);
    expect(Number.isFinite(r.physical.displacement.y)).toBe(true);
  });

  it('never throws for bad genomes', () => {
    const deps = createFakeDeps();
    const r1 = evaluateGenome(deps, spec, fakeGenome(1, 't', 'throw'), { seed: 1 });
    expect(r1.valid).toBe(false);
    expect(r1.integrity).toEqual(['invalid-genome']);
    expect(r1.score.disqualified?.id).toBe('runtime:build-failed');
    const r2 = evaluateGenome(deps, spec, null as never, { seed: 1 });
    expect(r2.valid).toBe(false);
    expect(r2.fitness).toBe(DISQUALIFIED_FITNESS);
    const r3 = evaluateGenome(deps, spec, { id: 'x' } as never, { seed: 1 });
    expect(r3.genomeId).toBe('x');
    expect(r3.valid).toBe(false);
  });

  it('validateGenome errors short-circuit before simulating', () => {
    const deps = createFakeDeps({ validate: true });
    const r = evaluateGenome(deps, spec, fakeGenome(-1), { seed: 1 });
    expect(r.valid).toBe(false);
    expect(r.score.disqualified?.id).toBe('genome:neg');
    expect(deps.counters.created).toBe(0);
  });

  it('times out on maxWallMs with a timeout flag', () => {
    let t = 0;
    const deps = createFakeDeps();
    const r = evaluateGenome(deps, spec, fakeGenome(3), { seed: 1, maxWallMs: 10 }, { now: () => (t += 1), yieldEvery: 4 });
    expect(r.valid).toBe(false);
    expect(r.integrity).toContain('timeout');
    expect(r.score.disqualified?.id).toBe('integrity:timeout');
    expect(r.simSteps).toBeLessThan(totalSteps);
    expect(deps.counters.disposed).toBe(1);
  });

  it('maxWallMs holds to within about one step when steps are slow (adaptive clock reads)', () => {
    let clock = 0;
    const base = createFakeDeps();
    const deps = {
      ...base,
      createSimulation: (s: Parameters<typeof base.createSimulation>[0], g: Parameters<typeof base.createSimulation>[1], o: Parameters<typeof base.createSimulation>[2]) => {
        const sim = base.createSimulation(s, g, o);
        const step = sim.step.bind(sim);
        sim.step = () => { clock += 50; return step(); }; // 50 ms per physics step
        return sim;
      },
    };
    const long = fakeSpec({ duration: 100, timestep: 1 / 60, settleTime: 0 });
    const r = evaluateGenome(deps, long, fakeGenome(1), { seed: 1, maxWallMs: 300 }, { now: () => clock });
    expect(r.integrity).toContain('timeout');
    expect(r.simSteps).toBeLessThanOrEqual(7); // 300 ms / 50 ms + the step that crosses the deadline
    expect(base.counters.disposed).toBe(1);
  });

  it('fast steps read the clock only every ~WALL_CHECK_MS of work (no per-step overhead)', () => {
    let clock = 0, reads = 0;
    const base = createFakeDeps();
    const deps = {
      ...base,
      createSimulation: (s: Parameters<typeof base.createSimulation>[0], g: Parameters<typeof base.createSimulation>[1], o: Parameters<typeof base.createSimulation>[2]) => {
        const sim = base.createSimulation(s, g, o);
        const step = sim.step.bind(sim);
        sim.step = () => { clock += 0.01; return step(); }; // 10 µs per step
        return sim;
      },
    };
    const long = fakeSpec({ duration: 20, timestep: 1 / 120, settleTime: 0 });
    const r = evaluateGenome(deps, long, fakeGenome(1), { seed: 1, maxWallMs: 60_000 }, { now: () => { reads++; return clock; } });
    expect(r.valid).toBe(true);
    expect(r.simSteps).toBeGreaterThan(2000);
    expect(reads).toBeLessThan(r.simSteps / 50);
    // without a wall limit the clock is not read per step at all
    reads = 0;
    evaluateGenome(deps, long, fakeGenome(1), { seed: 1 }, { now: () => { reads++; return clock; } });
    expect(reads).toBeLessThan(10);
  });

  it('never throws for hostile genome objects (Proxy, throwing getters): well-formed invalid result', () => {
    const deps = createFakeDeps({ validate: true });
    const proxy = new Proxy({}, { get() { throw new Error('boom'); } });
    const getter = { ...fakeGenome(1) } as Record<string, unknown>;
    Object.defineProperty(getter, 'parts', { get() { throw new Error('getter'); }, enumerable: true });
    const idGetter = { ...fakeGenome(1) } as Record<string, unknown>;
    Object.defineProperty(idGetter, 'id', { get() { throw new Error('id'); }, enumerable: true });
    const fn = { ...fakeGenome(1), parts: [() => 1] } as unknown as Record<string, unknown>;
    for (const g of [proxy, getter, idGetter, fn]) {
      let r: ReturnType<typeof evaluateGenome> | undefined;
      expect(() => { r = evaluateGenome(deps, spec, g as never, { seed: 1, variation: 'all' }); }).not.toThrow();
      expect(r!.valid).toBe(false);
      expect(r!.fitness).toBe(DISQUALIFIED_FITNESS);
      expect(r!.score.disqualified?.id).toBe('runtime:malformed');
      expect(r!.behavior).toHaveLength(BEHAVIOR_DIMS);
    }
    expect(deps.counters.created).toBe(0);
  });

  it('simulates a frozen plain-data snapshot of the genome (accessors are read once)', () => {
    const deps = createFakeDeps();
    let reads = 0;
    const g = { ...fakeGenome(2) } as Record<string, unknown>;
    const meta = { x: 2, mode: 'ok' };
    Object.defineProperty(g, 'meta', { get() { reads++; return reads === 1 ? meta : { x: 99, mode: 'explode' }; }, enumerable: true });
    const r = evaluateGenome(deps, spec, g as never, { seed: 1 });
    expect(reads).toBe(1);
    expect(r.valid).toBe(true);
    expect(r.score.objectives.x).toBe(2);
  });

  it('passes difficulty and variation through resolveChallenge', () => {
    const deps = createFakeDeps();
    const r = evaluateGenome(deps, spec, fakeGenome(3), { seed: 1, variation: 2, difficulty: 'hard' });
    expect(deps.counters.resolves.at(-1)).toEqual({ variationIndex: 2, difficulty: 'hard' });
    expect(r.fitness).toBeCloseTo(-1 - 1);
  });

  it("variation 'all' aggregates mean / worst / success / objectives / behaviour", () => {
    const deps = createFakeDeps();
    const r = evaluateGenome(deps, spec, fakeGenome(3), { seed: 1, variation: 'all' });
    // fitness per variation: 0, -0.5, -1
    expect(r.fitness).toBeCloseTo(-0.5);
    expect(r.fitnessWorst).toBeCloseTo(-1);
    expect(r.score.fitness).toBeCloseTo(-0.5);
    expect(r.score.success).toBe(false); // variation 2 fails
    expect(r.score.objectives.v).toBeCloseTo(1);
    expect(r.score.objectives.x).toBeCloseTo(3);
    expect(r.behavior[1]).toBeCloseTo(0.1);
    expect(r.physical.energyUsed).toBeCloseTo(1);
    expect(Math.abs(r.simSteps - 3 * totalSteps)).toBeLessThanOrEqual(3);
    expect(deps.counters.created).toBe(3);
    expect(deps.counters.disposed).toBe(3);
    const simulated = deps.counters.resolves.map((x) => x.variationIndex);
    expect(new Set(simulated)).toEqual(new Set([0, 1, 2]));
  });

  it("variation 'all' succeeds only when every variation succeeds", () => {
    const deps = createFakeDeps();
    const two = fakeSpec({ variations: 2 });
    const r = evaluateGenome(deps, two, fakeGenome(3), { seed: 1, variation: 'all' });
    expect(r.score.success).toBe(true);
    expect(r.fitnessWorst).toBeCloseTo(-0.5);
  });

  it("variation 'all' stops at the first invalid variation", () => {
    const deps = createFakeDeps();
    const r = evaluateGenome(deps, spec, fakeGenome(3, 'b', 'explode'), { seed: 1, variation: 'all' });
    expect(r.valid).toBe(false);
    expect(r.fitness).toBe(DISQUALIFIED_FITNESS);
    expect(r.fitnessWorst).toBe(DISQUALIFIED_FITNESS);
    expect(deps.counters.created).toBe(1);
  });
});

/**
 * Robust evaluation with per-variation failures. Faults are injected per variation index by handing the fake
 * physics a genome in a failing mode (or tripping an integrity flag) for chosen variations only; the fake fitness
 * per variation of x = 3 is 0, −0.5, −1 (see testing/fakes.ts).
 */
type Fault = 'energy-gain' | 'dq' | 'explode' | 'slow-clock';
function faultyDeps(faults: Record<number, Fault>, clock?: { t: number }) {
  const base = createFakeDeps();
  const deps = {
    ...base,
    createSimulation: (s: Parameters<typeof base.createSimulation>[0], g: Parameters<typeof base.createSimulation>[1], o: Parameters<typeof base.createSimulation>[2]) => {
      const fault = faults[o?.variationIndex ?? 0];
      const mode = fault === 'dq' || fault === 'explode' ? fault : undefined;
      const sim = base.createSimulation(s, mode && g ? { ...g, meta: { ...g.meta, mode } } : g, o);
      const step = sim.step.bind(sim);
      if (fault === 'energy-gain') {
        sim.step = () => {
          const ok = step();
          if (sim.time > 0.2 && !sim.integrity.length) { sim.integrity.push('energy-gain'); return false; }
          return ok;
        };
      } else if (fault === 'slow-clock') {
        sim.step = () => { clock!.t += 50; return step(); };
      }
      return sim;
    },
  };
  return deps;
}

describe("robust evaluation (variation 'all') with failing variations", () => {
  it('(a) an integrity flag in a non-nominal variation keeps the result valid; that variation scores the floor', () => {
    const deps = faultyDeps({ 1: 'energy-gain' });
    const r = evaluateGenome(deps, spec, fakeGenome(3), { seed: 1, variation: 'all' });
    expect(r.valid).toBe(true);
    // completed variations: 0 → 0, 2 → −1; the failed variation counts as min(0, worst completed) = −1
    expect(r.fitness).toBeCloseTo((0 - 1 - 1) / 3);
    expect(r.score.fitness).toBeCloseTo(r.fitness);
    expect(r.fitnessWorst).toBeCloseTo(-1);
    expect(r.fitness).toBeGreaterThan(-2); // never the sentinel
    expect(r.score.success).toBe(false);
    expect(r.score.disqualified).toBeNull();
    // which variation failed, and why
    expect(r.integrity).toEqual(['energy-gain']);
    expect(r.score.metrics['robust:variations']).toBe(3);
    expect(r.score.metrics['robust:failed']).toBe(1);
    expect(r.score.metrics['robust:failed:1:integrity:energy-gain']).toBe(1);
  });

  it('(a) simulates every variation and averages measurements over the completed ones only', () => {
    const base = faultyDeps({ 1: 'energy-gain' });
    const r = evaluateGenome(base, spec, fakeGenome(3), { seed: 1, variation: 'all' });
    expect(base.counters.created).toBe(3);
    expect(base.counters.disposed).toBe(3);
    // raw objectives / behaviour / physical: completed variations 0 and 2 only
    expect(r.score.objectives.v).toBeCloseTo(1);
    expect(r.behavior[1]).toBeCloseTo(0.1);
    expect(r.physical.energyUsed).toBeCloseTo(1);
    // normalised objectives: a failed variation contributes the worst value (0)
    expect(r.score.normalized.x).toBeCloseTo((0.5 + 0 + 0.5) / 3);
  });

  it('(b) a disqualified non-nominal variation scores the floor, never the DISQUALIFIED_FITNESS sentinel', () => {
    const deps = faultyDeps({ 2: 'dq' });
    const r = evaluateGenome(deps, spec, fakeGenome(3), { seed: 1, variation: 'all' });
    expect(r.valid).toBe(true);
    // completed: 0 → 0, 1 → −0.5; disqualified variation 2 counts as min(0, −0.5)
    expect(r.fitness).toBeCloseTo((0 - 0.5 - 0.5) / 3);
    expect(r.fitnessWorst).toBeCloseTo(-0.5);
    expect(r.fitness).toBeGreaterThan(-2);
    expect(r.fitnessWorst).toBeGreaterThan(-2);
    expect(r.score.success).toBe(false);
    expect(r.score.disqualified).toBeNull();
    expect(r.integrity).toEqual([]);
    expect(r.score.metrics['robust:failed']).toBe(1);
    expect(r.score.metrics['robust:failed:2:fake-dq']).toBe(1);
    expect(deps.counters.created).toBe(3);
  });

  it('several failed variations are all recorded', () => {
    const deps = faultyDeps({ 1: 'dq', 2: 'explode' });
    const r = evaluateGenome(deps, spec, fakeGenome(3), { seed: 1, variation: 'all' });
    expect(r.valid).toBe(true);
    expect(r.fitness).toBeCloseTo(0); // nominal 0, two failures at min(0, 0)
    expect(r.fitnessWorst).toBeCloseTo(0);
    expect(r.score.success).toBe(false);
    expect(r.integrity).toEqual(['explosion']);
    expect(r.score.metrics['robust:failed']).toBe(2);
    expect(r.score.metrics['robust:failed:1:fake-dq']).toBe(1);
    expect(r.score.metrics['robust:failed:2:integrity:explosion']).toBe(1);
  });

  it('an integrity failure of the NOMINAL variation makes the whole result invalid (and stops)', () => {
    const deps = faultyDeps({ 0: 'energy-gain' });
    const r = evaluateGenome(deps, spec, fakeGenome(3), { seed: 1, variation: 'all' });
    expect(r.valid).toBe(false);
    expect(r.fitness).toBe(DISQUALIFIED_FITNESS);
    expect(r.fitnessWorst).toBe(DISQUALIFIED_FITNESS);
    expect(r.integrity).toEqual(['energy-gain']);
    expect(r.score.disqualified?.id).toBe('integrity:energy-gain');
    expect(deps.counters.created).toBe(1);
  });

  it('a disqualified NOMINAL variation disqualifies the result like a single run (and stops)', () => {
    const deps = faultyDeps({ 0: 'dq' });
    const r = evaluateGenome(deps, spec, fakeGenome(3), { seed: 1, variation: 'all' });
    const single = evaluateGenome(faultyDeps({ 0: 'dq' }), spec, fakeGenome(3), { seed: 1 });
    expect(r.valid).toBe(single.valid);
    expect(r.fitness).toBe(DISQUALIFIED_FITNESS);
    expect(r.fitnessWorst).toBe(DISQUALIFIED_FITNESS);
    expect(r.score.fitness).toBe(DISQUALIFIED_FITNESS);
    expect(r.score.disqualified?.id).toBe('fake-dq');
    expect(r.score.success).toBe(false);
    expect(deps.counters.created).toBe(1);
  });

  it('a wall-clock timeout in any variation still invalidates the whole result (incomplete evaluation)', () => {
    const clock = { t: 0 };
    const deps = faultyDeps({ 1: 'slow-clock' }, clock);
    const r = evaluateGenome(deps, spec, fakeGenome(3), { seed: 1, variation: 'all', maxWallMs: 500 }, { now: () => clock.t });
    expect(r.valid).toBe(false);
    expect(r.integrity).toContain('timeout');
    expect(r.fitness).toBe(DISQUALIFIED_FITNESS);
    expect(r.fitnessWorst).toBe(DISQUALIFIED_FITNESS);
    expect(r.score.disqualified?.id).toBe('integrity:timeout');
    expect(deps.counters.created).toBe(2);
    expect(deps.counters.disposed).toBe(2);
  });

  it('without failures robust results carry the variation count and zero failures', () => {
    const r = evaluateGenome(createFakeDeps(), spec, fakeGenome(3), { seed: 1, variation: 'all' });
    expect(r.score.metrics['robust:variations']).toBe(3);
    expect(r.score.metrics['robust:failed']).toBe(0);
    const single = evaluateGenome(createFakeDeps(), spec, fakeGenome(3), { seed: 1 });
    expect(Object.keys(single.score.metrics).some((k) => k.startsWith('robust:'))).toBe(false);
  });
});

/** The same two cases end to end on the real physics + challenge stack (sprint track, gravity reversed in variation 1). */
describe('robust evaluation on the real stack', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  // A plain 1 m × 0.4 m plate resting on the track; build frame is relative to the spawn (2.5, 1).
  const plateGenome: Genome = {
    formatVersion: 1, id: 'plate', parts: [
      { id: 'p', kind: 'plate', x: 0, y: -0.7, angle: 0, width: 1, height: 0.4, density: 20, friction: 1, restitution: 0, layer: 0 } as Genome['parts'][number],
    ], joints: [], gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'manual' },
  };
  const upsideDown = (over: Partial<ChallengeSpec>): ChallengeSpec => ({
    ...sprint,
    simulation: { ...sprint.simulation, duration: 2 },
    variations: { count: 2, params: [{ path: 'world.gravity.y', distribution: { type: 'choice', values: [60] } }] },
    ...over,
  });

  it('(a) nominal valid, variation 1 trips the integrity monitor: valid, variation 1 scores 0', () => {
    const s = upsideDown({ disqualify: [] }); // nothing stops the plate before it leaves the world
    const nominal = evaluateGenome(realRuntimeDeps, s, plateGenome, { seed: 1 });
    expect(nominal.valid).toBe(true);
    expect(nominal.score.disqualified).toBeNull();
    const v1 = evaluateGenome(realRuntimeDeps, s, plateGenome, { seed: 1, variation: 1 });
    expect(v1.valid).toBe(false);
    const r = evaluateGenome(realRuntimeDeps, s, plateGenome, { seed: 1, variation: 'all' });
    expect(r.valid).toBe(true);
    expect(r.fitness).toBeCloseTo(nominal.fitness / 2, 10);
    expect(r.fitnessWorst).toBe(0);
    expect(r.score.success).toBe(false);
    expect(r.score.disqualified).toBeNull();
    for (const f of v1.integrity) expect(r.integrity).toContain(f);
    expect(r.score.metrics['robust:failed']).toBe(1);
    expect(r.score.metrics[`robust:failed:1:integrity:${v1.integrity[0]}`]).toBe(1);
  });

  it('(b) nominal valid, variation 1 disqualified by the challenge: fitness is a mean of real scores, not −250000', () => {
    const s = upsideDown({});
    const nominal = evaluateGenome(realRuntimeDeps, s, plateGenome, { seed: 1 });
    expect(nominal.valid).toBe(true);
    expect(nominal.score.disqualified).toBeNull();
    const v1 = evaluateGenome(realRuntimeDeps, s, plateGenome, { seed: 1, variation: 1 });
    expect(v1.valid).toBe(true);
    expect(v1.score.disqualified?.id).toBe('launched');
    const r = evaluateGenome(realRuntimeDeps, s, plateGenome, { seed: 1, variation: 'all' });
    expect(r.valid).toBe(true);
    expect(r.fitness).toBeCloseTo(nominal.fitness / 2, 10);
    expect(r.fitness).toBeGreaterThanOrEqual(0);
    expect(r.fitnessWorst).toBe(0);
    expect(r.score.disqualified).toBeNull();
    expect(r.score.metrics['robust:failed:1:launched']).toBe(1);
  });
});

describe('replay recording', () => {
  it('records the scored phase at ~30 fps into typed arrays of the right shape', () => {
    const r = evaluateGenome(createFakeDeps(), spec, fakeGenome(2), { seed: 9, record: true });
    const rep = r.replay!;
    expect(rep.replayFormatVersion).toBe(1);
    expect(rep.frameDt).toBeCloseTo(2 / 60); // stride 2 at 60 Hz
    expect(rep.frameCount).toBeGreaterThanOrEqual(29);
    expect(rep.frameCount).toBeLessThanOrEqual(31);
    expect(rep.transforms).toBeInstanceOf(Float32Array);
    expect(rep.transforms.length).toBe(rep.frameCount * 2 * 3);
    expect(rep.energy.length).toBe(rep.frameCount * 5);
    expect(rep.jointState!.length).toBe(rep.frameCount * 1 * 4);
    expect(rep.seed).toBe(9);
    expect(rep.variationIndex).toBe(0);
    expect(rep.scene.bodies).toHaveLength(2);
    // first recorded frame is at the start of the scored phase
    expect(rep.energy[0]).toBeGreaterThanOrEqual(0);
    expect(rep.energy[0]).toBeLessThan(1 / 30);
    // frames advance by frameDt
    expect(rep.energy[5] - rep.energy[0]).toBeCloseTo(rep.frameDt, 4);
    // transforms: body 0 x = genome.x × time
    expect(rep.transforms[6]).toBeCloseTo(2 * rep.energy[5], 4);
  });

  it('honours recordStride', () => {
    const r = evaluateGenome(createFakeDeps(), spec, fakeGenome(2), { seed: 9, record: true, recordStride: 10 });
    expect(r.replay!.frameDt).toBeCloseTo(10 / 60);
    expect(r.replay!.frameCount).toBe(6);
    expect(r.replay!.transforms.length).toBe(6 * 6);
  });

  it("with variation 'all' attaches the nominal variation's replay", () => {
    const r = evaluateGenome(createFakeDeps(), spec, fakeGenome(2), { seed: 9, record: true, variation: 'all' });
    expect(r.replay).toBeDefined();
    expect(r.replay!.variationIndex).toBe(0);
  });
});

describe('evaluateGenomeSteps', () => {
  it('yields periodically and disposes the simulation when abandoned', () => {
    const deps = createFakeDeps();
    const gen = evaluateGenomeSteps(deps, spec, fakeGenome(3), { seed: 1 }, { yieldEvery: 8 });
    const y1 = gen.next();
    expect(y1.done).toBe(false);
    expect(y1.value).toBe(8);
    gen.return(undefined as never);
    expect(deps.counters.created).toBe(1);
    expect(deps.counters.disposed).toBe(1);
  });

  it('matches the synchronous result', () => {
    const a = evaluateGenome(createFakeDeps(), spec, fakeGenome(1.5), { seed: 3, variation: 'all' });
    const gen = evaluateGenomeSteps(createFakeDeps(), spec, fakeGenome(1.5), { seed: 3, variation: 'all' }, { yieldEvery: 5 });
    let r = gen.next();
    let yields = 0;
    while (!r.done) { yields++; r = gen.next(); }
    expect(yields).toBeGreaterThan(10);
    expect({ ...r.value, wallMs: 0 }).toEqual({ ...a, wallMs: 0 });
  });
});

describe('withResolveCache', () => {
  it('memoises per spec / seed / variation / difficulty', () => {
    const deps = createFakeDeps();
    const cached = withResolveCache(deps);
    for (let i = 0; i < 5; i++) evaluateGenome(cached, spec, fakeGenome(i), { seed: 1, variation: 'all' });
    expect(deps.counters.resolves.length).toBe(3);
    evaluateGenome(cached, spec, fakeGenome(1), { seed: 2 });
    expect(deps.counters.resolves.length).toBe(4);
  });
});
