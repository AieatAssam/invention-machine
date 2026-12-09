/**
 * TEST DOUBLE: a toy `GenomeOps` over real `Genome` objects. A toy genome is
 * a list of beam parts; part i's `x` (in [0,1]) is gene i, so a genome encodes
 * a real vector whose length (= topology, number of parts) can evolve.
 * Never use in shipped code paths; it exists so evolution can be tested
 * independently of src/genome.
 */
import { GENOME_FORMAT_VERSION } from '../../core';
import type { BeamPart, Genome, GenomeContext, GenomeOps, Rng, ValidationIssue } from '../../core';

export interface ToyOpsOptions {
  /** Minimum / maximum number of parts (genes). Default 2..10. */
  minParts?: number;
  maxParts?: number;
  /** Number of parts of random genomes: fixed or [lo, hi]. Default [minParts, maxParts]. */
  initialParts?: number | [number, number];
  /** Disable add/remove part operators (fixed-length vector). */
  fixedTopology?: boolean;
  /** Restrict random initial genes to [lo, hi] (e.g. to start far from the optimum). */
  initRange?: [number, number];
}

export const TOY_CONTEXT: GenomeContext = {
  build: {
    spawn: { x: 0, y: 0, angle: 0 },
    envelope: { min: { x: -1, y: -1 }, max: { x: 2, y: 2 } },
    allowedParts: ['beam'],
    allowedJoints: [],
    allowedControllers: [],
    allowMotors: false,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 40, maxJoints: 0, maxMass: 1000, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0 },
  },
  mounts: [],
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function beam(i: number, x: number): BeamPart {
  return { id: `p${i}`, kind: 'beam', x: clamp01(x), y: 0, angle: 0, density: 100, friction: 0.5, restitution: 0.1, layer: 0, length: 0.5, thickness: 0.05 };
}

/** Build a toy genome from a gene vector. */
export function toyGenome(values: readonly number[], id = 'toy'): Genome {
  return {
    formatVersion: GENOME_FORMAT_VERSION, id,
    parts: values.map((v, i) => beam(i, v)),
    joints: [], gears: [], sensors: [], controllers: [],
    lineage: { parents: [], generation: 0, operator: 'manual' },
  };
}

/** The gene vector of a toy genome. */
export function genomeVector(g: Genome): number[] { return g.parts.map((p) => p.x); }

export function createToyOps(options: ToyOpsOptions = {}): GenomeOps & { readonly options: Required<Omit<ToyOpsOptions, 'initRange'>> & { initRange: [number, number] } } {
  const minParts = Math.max(1, options.minParts ?? 2);
  const maxParts = Math.max(minParts, options.maxParts ?? 10);
  const initial: [number, number] = typeof options.initialParts === 'number' ? [options.initialParts, options.initialParts] : (options.initialParts ?? [minParts, maxParts]);
  const fixed = options.fixedTopology ?? false;
  const initRange = options.initRange ?? [0, 1];

  const withValues = (g: Genome, values: number[]): Genome => ({ ...toyGenome(values, g.id), lineage: { ...g.lineage }, ...(g.meta ? { meta: { ...g.meta } } : {}) });
  const fresh = (values: number[], rng: Rng): Genome => ({ ...toyGenome(values, rng.id('toy')), lineage: { parents: [], generation: 0, operator: 'random' } });

  const operators: Record<string, (v: number[], rng: Rng, s: number) => number[] | null> = {
    jitter: (v, rng, s) => v.map((x) => clamp01(x + rng.gauss(0, 0.08 * s))),
    point: (v, rng, s) => { const o = [...v]; const i = rng.int(0, o.length - 1); o[i] = clamp01(o[i] + rng.gauss(0, 0.35 * s)); return o; },
    reset: (v, rng) => { const o = [...v]; o[rng.int(0, o.length - 1)] = rng.next(); return o; },
    swap: (v, rng) => { if (v.length < 2) return null; const o = [...v]; const i = rng.int(0, o.length - 1); const j = rng.int(0, o.length - 1); if (i === j) return null; [o[i], o[j]] = [o[j], o[i]]; return o; },
    addPart: (v, rng) => (fixed || v.length >= maxParts ? null : (() => { const o = [...v]; o.splice(rng.int(0, o.length), 0, rng.next()); return o; })()),
    removePart: (v, rng) => (fixed || v.length <= minParts ? null : (() => { const o = [...v]; o.splice(rng.int(0, o.length - 1), 1); return o; })()),
  };

  const ops: GenomeOps & { options: Required<Omit<ToyOpsOptions, 'initRange'>> & { initRange: [number, number] } } = {
    options: { minParts, maxParts, initialParts: initial, fixedTopology: fixed, initRange },
    validate(g: Genome): ValidationIssue[] {
      const issues: ValidationIssue[] = [];
      if (g.parts.length < minParts || g.parts.length > maxParts) issues.push({ severity: 'error', code: 'part-count', message: `needs ${minParts}..${maxParts} parts` });
      g.parts.forEach((p, i) => {
        if (p.kind !== 'beam') issues.push({ severity: 'error', code: 'kind', message: 'beam only', path: `parts[${i}].kind` });
        if (!(p.x >= 0 && p.x <= 1)) issues.push({ severity: 'error', code: 'range', message: 'x out of [0,1]', path: `parts[${i}].x` });
      });
      return issues;
    },
    repair(g: Genome, _ctx: GenomeContext, rng: Rng): Genome | null {
      let v = g.parts.filter((p) => p.kind === 'beam').map((p) => (Number.isFinite(p.x) ? clamp01(p.x) : 0.5));
      if (v.length === 0) return null;
      while (v.length < minParts) v.push(rng.next());
      if (v.length > maxParts) v = v.slice(0, maxParts);
      return withValues(g, v);
    },
    random(_ctx: GenomeContext, rng: Rng): Genome {
      const n = rng.int(initial[0], initial[1]);
      const v: number[] = [];
      for (let i = 0; i < n; i++) v.push(rng.range(initRange[0], initRange[1]));
      return fresh(v, rng);
    },
    mutate(g: Genome, _ctx: GenomeContext, rng: Rng, strength: number): Genome {
      const s = Math.min(1, Math.max(1e-3, strength));
      let v = genomeVector(g);
      const pg = Math.min(1, 1.5 / v.length + 0.3 * s);
      v = v.map((x) => (rng.next() < pg ? clamp01(x + rng.gauss(0, 0.3 * s)) : x));
      if (rng.next() < 0.03 * s) v = operators.reset(v, rng, s) ?? v;
      if (!fixed && rng.next() < 0.1 * s) v = (rng.bool() ? operators.addPart(v, rng, s) : operators.removePart(v, rng, s)) ?? v;
      return withValues(g, v);
    },
    crossover(a: Genome, b: Genome, _ctx: GenomeContext, rng: Rng): Genome {
      const va = genomeVector(a), vb = genomeVector(b);
      const len = rng.bool() ? va.length : vb.length;
      const v: number[] = [];
      for (let i = 0; i < len; i++) {
        const x = rng.bool() ? va[i] : vb[i];
        v.push(x ?? va[i] ?? vb[i] ?? rng.next());
      }
      return withValues(a, v);
    },
    distance(a: Genome, b: Genome): number {
      const va = genomeVector(a), vb = genomeVector(b);
      const n = Math.max(va.length, vb.length);
      if (n === 0) return 0;
      let s = 0;
      for (let i = 0; i < n; i++) s += va[i] === undefined || vb[i] === undefined ? 0.5 : Math.abs(va[i] - vb[i]);
      return s / n;
    },
    mutationOperators(): string[] { return fixed ? ['jitter', 'point', 'reset', 'swap'] : Object.keys(operators); },
    applyOperator(name: string, g: Genome, _ctx: GenomeContext, rng: Rng, strength: number): Genome | null {
      const op = operators[name];
      if (!op) return null;
      const v = op(genomeVector(g), rng, Math.min(1, Math.max(1e-3, strength)));
      return v ? withValues(g, v) : null;
    },
  };
  return ops;
}
