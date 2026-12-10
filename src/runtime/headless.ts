/**
 * runHeadless: run an experiment on the current thread (Node scripts, CLI,
 * benches, tests). Deterministic for a given (spec, config, seeds, options).
 */
import type { ChallengeSpec, EngineState, EvolutionConfig, GenerationReport, Genome, Individual } from '../core';
import { genomeContextFor } from './context';
import { defaultEvalSeed } from './controller';
import type { RuntimeDeps } from './deps';
import { MainThreadBackend } from './mainThread';
import { isAbortError } from './protocol';

export interface HeadlessOptions {
  /** Generations to run after the initial population (total reports = generations + 1). */
  generations: number;
  onReport?: (report: GenerationReport) => void | Promise<void>;
  seeds?: Genome[];
  robust?: boolean;
  difficulty?: string;
  evalSeed?: number;
  signal?: AbortSignal;
  /** Resume from an engine state instead of initialising. */
  restore?: EngineState;
}

export interface HeadlessResult {
  best: Individual | null;
  state: EngineState;
  lastReport: GenerationReport | null;
  generations: number;
  evaluations: number;
  wallMs: number;
  aborted: boolean;
}

export async function runHeadless(
  deps: RuntimeDeps, spec: ChallengeSpec, config: EvolutionConfig, opts: HeadlessOptions,
): Promise<HeadlessResult> {
  const t0 = Date.now();
  const evalSeed = opts.evalSeed ?? defaultEvalSeed(config);
  const backend = new MainThreadBackend(deps, { perfMode: 'max', sliceMs: Infinity });
  const evaluator = backend.bind(spec, { seed: evalSeed, variation: opts.robust ? 'all' : 0, difficulty: opts.difficulty });
  const nominal = deps.resolveChallenge(spec, { seed: evalSeed, variationIndex: 0, difficulty: opts.difficulty });
  const engine = deps.createEngine(config, deps.genomeOps, genomeContextFor(nominal), evaluator, opts.restore);
  let last: GenerationReport | null = null;
  let done = 0;
  let aborted = false;
  try {
    if (!opts.restore) {
      last = await engine.init(opts.seeds, opts.signal);
      await opts.onReport?.(last);
    }
    for (; done < opts.generations; done++) {
      if (opts.signal?.aborted) { aborted = true; break; }
      last = await engine.step(opts.signal);
      await opts.onReport?.(last);
    }
  } catch (e) {
    if (!isAbortError(e)) throw e;
    aborted = true;
  } finally {
    backend.dispose();
  }
  const state = engine.getState();
  return {
    best: state.bestEver ?? last?.best ?? null,
    state,
    lastReport: last,
    generations: done,
    evaluations: state.evaluations,
    wallMs: Date.now() - t0,
    aborted,
  };
}
