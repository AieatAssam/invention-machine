import { describe, expect, it } from 'vitest';
import { BEHAVIOR_DIMS, DISQUALIFIED_FITNESS } from '../core';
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
