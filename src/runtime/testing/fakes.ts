/**
 * Small deterministic fakes of physics / challenge / genome / evolution for
 * runtime unit tests. NOT physics: a "genome" is a single number meta.x and
 * fitness = -(x - 3)² - 0.5·variation.
 */
import {
  BEHAVIOR_DIMS, DISQUALIFIED_FITNESS, Rng,
  type ChallengeSpec, type EngineState, type EvalResult, type Evaluator, type EvolutionConfig, type EvolutionEngine,
  type Frame, type GenerationReport, type GenerationStats, type Genome, type GenomeOps, type Individual,
  type IntegrityFlag, type ObjectiveTracker, type SceneDescription, type Simulation, type WorldProbe,
} from '../../core';
import type { RuntimeDeps } from '../deps';

export type FakeMode = 'ok' | 'explode' | 'dq' | 'throw' | 'nan' | 'crash' | 'hang' | 'slow';

export function fakeGenome(x: number, id = `g-${x}`, mode: FakeMode = 'ok'): Genome {
  return {
    formatVersion: 1, id, parts: [], joints: [], gears: [], sensors: [], controllers: [],
    lineage: { parents: [], generation: 0, operator: 'random' },
    meta: { x, mode },
  };
}

export function fakeSpec(over: { duration?: number; timestep?: number; settleTime?: number; variations?: number; id?: string } = {}): ChallengeSpec {
  return {
    formatVersion: 1, id: over.id ?? 'fake-challenge', title: 'Fake', summary: '', description: '', category: 'experimental',
    tags: [], difficulty: 1, visual: { description: '' },
    world: { bounds: { min: { x: -10, y: -10 }, max: { x: 10, y: 10 } }, gravity: { x: 0, y: -9.81 } },
    materials: {}, terrain: [], objects: [], joints: [], regions: [], mounts: [],
    build: {
      spawn: { x: 0, y: 0, angle: 0 }, envelope: { min: { x: -1, y: -1 }, max: { x: 1, y: 1 } },
      allowedParts: ['beam'], allowedJoints: ['revolute'], allowedControllers: ['constant'],
      allowMotors: true, allowSensors: false, allowGears: false,
      limits: { maxParts: 4, maxJoints: 4, maxMass: 100, maxMotors: 1, maxMotorTorque: 10, maxMotorSpeed: 10 },
    },
    simulation: { duration: over.duration ?? 1, timestep: over.timestep ?? 1 / 60, settleTime: over.settleTime ?? 0.1 },
    events: [], variations: { count: over.variations ?? 3, params: [] }, metrics: {}, objectives: [],
    success: true, penalties: [], disqualify: [],
  };
}

export interface FakeCounters {
  created: number;
  disposed: number;
  steps: number;
  onStep: number;
  resolves: { variationIndex: number; difficulty?: string }[];
  inits: number;
}

/** Variation index & difficulty are smuggled through the resolved spec. */
interface Resolved extends ChallengeSpec { __variation: number; __hard: boolean }

class FakeSim implements Simulation {
  readonly scene: SceneDescription;
  readonly probe: WorldProbe;
  time: number;
  done = false;
  integrity: IntegrityFlag[] = [];
  private readonly dt: number;
  private readonly duration: number;
  constructor(private readonly spec: Resolved, private readonly genome: Genome, private readonly c: FakeCounters) {
    this.dt = spec.simulation.timestep;
    this.duration = spec.simulation.duration;
    this.time = -spec.simulation.settleTime;
    this.scene = {
      challengeId: spec.id, genomeId: genome.id, bodies: [
        { index: 0, id: 'a', source: 'machine', shapes: [], layer: 0, dynamic: true, mass: 1 },
        { index: 1, id: 'b', source: 'machine', shapes: [], layer: 0, dynamic: true, mass: 1 },
      ],
      joints: [{ index: 0, id: 'j', source: 'machine', kind: 'revolute', bodyA: 0, bodyB: 1, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, motorised: false, idealised: false }],
      gears: [], regions: [], mounts: [], bounds: spec.world.bounds, dt: this.dt,
    };
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.probe = { get time() { return self.time; }, dt: this.dt } as unknown as WorldProbe;
  }
  /** meta.x for fake genomes; Σ part.x for other (e.g. evolution toy) genomes. */
  get x(): number {
    const m = this.genome.meta?.x;
    return m != null ? Number(m) : this.genome.parts.reduce((s, p) => s + p.x, 0);
  }
  get mode(): FakeMode { return (this.genome.meta?.mode as FakeMode) ?? 'ok'; }
  step(): boolean {
    if (this.done || this.integrity.length) return false;
    this.c.steps++;
    this.time += this.dt;
    if (this.mode === 'slow') { const t = Date.now(); while (Date.now() - t < 2) { /* burn */ } }
    if (this.mode === 'explode' && this.time > 0.2) { this.integrity.push('explosion'); return false; }
    if (this.time >= this.duration - 1e-9) { this.done = true; return false; }
    return true;
  }
  frame(): Frame {
    return {
      time: this.time,
      transforms: new Float32Array([this.x * this.time, 0, 0, 1, this.time, 0.1]),
      velocities: new Float32Array(6), jointState: new Float32Array([1, 2, 3, 0]), contacts: new Float32Array(0),
      energy: new Float32Array([this.time, 0, 0, 0, 0]),
    };
  }
  physicalSummary() {
    return {
      mass: this.x, partCount: 2, jointCount: 1, motorCount: 0, complexity: 1, energyUsed: this.spec.__variation, workDone: 0, peakPower: 0,
      displacement: { x: this.x, y: this.mode === 'nan' ? NaN : 0 }, maxSpeed: 0, maxPenetration: 0, peakJointForce: 0, efficiency: 0, brokenJoints: 0,
    };
  }
  behavior(): number[] { return [Math.min(1, Math.abs(this.x) / 10), this.spec.__variation / 10, 0.5, 0, 0, 0, 0, 0]; }
  signals(): Record<string, number> { return { 'ctrl:a': Math.sin(this.time), 'sensor:b': this.time }; }
  dispose(): void { this.c.disposed++; }
}

class FakeTracker implements ObjectiveTracker {
  private n = 0;
  private dq: string | null = null;
  constructor(private readonly spec: Resolved, private readonly c: FakeCounters, private readonly simOf: (p: WorldProbe) => FakeSim | undefined) {}
  onStep(probe: WorldProbe): string | null {
    this.c.onStep++;
    this.n++;
    if (probe.time < 0) throw new Error('onStep called during settle');
    const sim = this.simOf(probe);
    if (sim && sim.mode === 'dq' && sim.time > 0.3) this.dq = 'fake-dq';
    return this.dq;
  }
  finalize(probe: WorldProbe) {
    const sim = this.simOf(probe)!;
    const v = this.spec.__variation;
    const x = sim.x;
    const fitness = sim.mode === 'nan' ? NaN : -((x - 3) ** 2) - 0.5 * v - (this.spec.__hard ? 1 : 0);
    return {
      fitness: this.dq ? DISQUALIFIED_FITNESS : fitness,
      objectives: { x, v }, normalized: { x: Math.min(1, Math.abs(x) / 6) }, metrics: { steps: this.n }, penalties: {},
      success: !this.dq && fitness > -1, disqualified: this.dq ? { id: this.dq, label: 'DQ' } : null,
    };
  }
}

/** Fake physics + challenge + genome + evolution deps with call counters. */
export function createFakeDeps(opts: { initFails?: boolean; validate?: boolean } = {}): RuntimeDeps & { counters: FakeCounters } {
  const counters: FakeCounters = { created: 0, disposed: 0, steps: 0, onStep: 0, resolves: [], inits: 0 };
  const sims = new WeakMap<WorldProbe, FakeSim>();
  const deps: RuntimeDeps & { counters: FakeCounters } = {
    counters,
    async initPhysics() { counters.inits++; if (opts.initFails) throw new Error('wasm init failed'); },
    resolveChallenge(spec, o) {
      counters.resolves.push({ variationIndex: o.variationIndex, difficulty: o.difficulty });
      return { ...spec, __variation: o.variationIndex, __hard: o.difficulty === 'hard' } as Resolved;
    },
    createSimulation(spec, genome) {
      if (!genome) throw new Error('fake physics needs a genome');
      if (genome.meta?.mode === 'throw') throw new Error('cannot build');
      counters.created++;
      const sim = new FakeSim(spec as Resolved, genome, counters);
      sims.set(sim.probe, sim);
      return sim;
    },
    createObjectiveTracker: (spec) => new FakeTracker(spec as Resolved, counters, (p) => sims.get(p)),
    validateGenome: opts.validate
      ? (g) => (Number(g.meta?.x) < 0 ? [{ severity: 'error', code: 'neg', message: 'negative x' }] : [])
      : undefined,
    genomeOps: fakeGenomeOps(),
    createEngine: (config, ops, ctx, evaluator, restore) => createFakeEngine(config, ops, evaluator, restore),
  };
  return deps;
}

export function fakeGenomeOps(): GenomeOps {
  const mk = (x: number, rng: Rng, parents: string[], operator: string, generation = 0): Genome => ({
    ...fakeGenome(Math.round(x * 1e6) / 1e6, rng.id('g')),
    lineage: { parents, generation, operator },
  });
  return {
    validate: () => [],
    repair: (g) => g,
    random: (_ctx, rng) => mk(rng.range(0, 6), rng, [], 'random'),
    mutate: (g, _ctx, rng, s) => mk(Number(g.meta?.x) + rng.gauss(0, s), rng, [g.id], 'mutate', g.lineage.generation + 1),
    crossover: (a, b, _ctx, rng) => mk((Number(a.meta?.x) + Number(b.meta?.x)) / 2, rng, [a.id, b.id], 'crossover'),
    distance: (a, b) => Math.abs(Number(a.meta?.x) - Number(b.meta?.x)),
    mutationOperators: () => ['mutate'],
    applyOperator: () => null,
  };
}

function stats(generation: number, evaluations: number, pop: Individual[], bestEver: number, mutationStrength: number): GenerationStats {
  const f = pop.map((p) => p.result.fitness).sort((a, b) => b - a);
  const mean = f.reduce((a, b) => a + b, 0) / f.length;
  return {
    generation, evaluations, best: f[0], mean, median: f[Math.floor(f.length / 2)], worst: f[f.length - 1],
    std: Math.sqrt(f.reduce((a, b) => a + (b - mean) ** 2, 0) / f.length), bestEver,
    validFraction: pop.filter((p) => p.result.valid).length / pop.length,
    successFraction: pop.filter((p) => p.result.score.success).length / pop.length,
    genotypicDiversity: 0, behavioralDiversity: 0, speciesCount: 1, archiveSize: 0, coverage: 0,
    mutationStrength, stagnation: 0, meanParts: 0, meanJoints: 0,
  };
}

/** Tiny deterministic (μ+λ)-style engine over fake genomes. */
export function createFakeEngine(config: EvolutionConfig, ops: GenomeOps, evaluator: Evaluator, restore?: EngineState): EvolutionEngine {
  const ctx = { build: fakeSpec().build, mounts: [] };
  let rng = new Rng(config.seed);
  let generation = 0;
  let evaluations = 0;
  let population: Individual[] = [];
  let bestEver: Individual | null = null;
  let history: GenerationStats[] = [];
  let injected: Genome[] = [];
  if (restore) {
    const s = structuredClone(restore);
    rng = new Rng(s.rng); generation = s.generation; evaluations = s.evaluations; population = s.population;
    bestEver = s.bestEver; history = s.history;
  }
  const strip = (r: EvalResult): EvalResult => { const { replay: _r, ...rest } = r; void _r; return rest; };
  const finish = (genomes: Genome[], results: EvalResult[]): GenerationReport => {
    if (results.length !== genomes.length) throw new Error('evaluator returned wrong count');
    results.forEach((r, i) => { if (r.genomeId !== genomes[i].id) throw new Error('evaluator broke ordering'); });
    evaluations += results.length;
    const inds: Individual[] = genomes.map((g, i) => ({ genome: g, result: strip(results[i]), score: results[i].fitness }));
    const all = [...population.slice(0, Math.max(0, config.elitism)), ...inds];
    all.sort((a, b) => b.score - a.score || (a.genome.id < b.genome.id ? -1 : 1));
    population = all.slice(0, config.populationSize);
    const events: string[] = [];
    if (!bestEver || population[0].score > bestEver.score) { bestEver = population[0]; events.push('new-best'); }
    const st = stats(generation, evaluations, population, bestEver.score, config.mutationStrength);
    history.push(st);
    return {
      stats: st, population, best: population[0], events,
      births: inds.map((i) => ({ id: i.genome.id, parents: i.genome.lineage.parents, generation, operator: i.genome.lineage.operator, fitness: i.result.fitness })),
      archive: [],
    };
  };
  return {
    config,
    async init(seeds = [], signal) {
      const genomes = [...seeds.slice(0, config.populationSize)];
      while (genomes.length < config.populationSize) genomes.push(ops.random(ctx, rng));
      const results = await evaluator.evaluate(genomes, signal);
      return finish(genomes, results);
    },
    async step(signal) {
      generation++;
      const parents = population.slice(0, Math.max(1, Math.ceil(population.length / 2)));
      const genomes: Genome[] = injected.splice(0);
      while (genomes.length < config.populationSize) {
        const p = parents[rng.int(0, parents.length - 1)].genome;
        genomes.push(rng.bool(config.crossoverRate)
          ? ops.crossover(p, parents[rng.int(0, parents.length - 1)].genome, ctx, rng)
          : ops.mutate(p, ctx, rng, config.mutationStrength));
      }
      const results = await evaluator.evaluate(genomes, signal);
      return finish(genomes, results);
    },
    inject(g) { injected.push(...g); },
    getState(): EngineState {
      return structuredClone({
        engineFormatVersion: 1, config, rng: rng.getState(), generation, evaluations, population, archive: [], bestEver, history, internal: null,
      });
    },
  };
}
