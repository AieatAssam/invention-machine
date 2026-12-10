/**
 * LAB SERVICES FACADE — the only surface the UI uses to talk to the engine.
 *
 * The UI (src/app) never imports src/runtime, src/evolution, src/physics … directly.
 * Instead, at boot it resolves ONE object implementing `LabServices`:
 *   - real:  `src/app/services/realServices.ts` exporting
 *            `export async function createLabServices(): Promise<LabServices>`
 *            (picked up automatically via import.meta.glob — the architect writes it);
 *   - mock:  `mockServices.ts`, DEV builds only, opt-in with `?mock` in the URL.
 * Without either, the shell renders an "engine loading / unavailable" state.
 *
 * Design rules
 *  - Everything is typed with the contracts in src/core/types; the facade adds
 *    only thin envelopes (status, throughput, live sessions, comparison).
 *  - All methods are non-blocking: heavy work happens in workers.
 *  - Listeners may be called at any rate; the UI batches to animation frames.
 *  - Errors surface as rejected promises or `{ type: 'status', status: 'error' }`.
 */
import type {
  AlgorithmId, ChallengeSpec, EngineState, EvalOptions, EvalResult, EvolutionConfig,
  Frame, GenerationReport, GenerationStats, Genome, Replay, SceneDescription,
} from '@/core';

/** Worker-pool throttle. battery: 1 worker + frame pacing; balanced: ~half the cores; max: all cores. */
export type PerfMode = 'battery' | 'balanced' | 'max';
export const PERF_MODES: readonly PerfMode[] = ['battery', 'balanced', 'max'];

export type RunStatus = 'idle' | 'starting' | 'running' | 'paused' | 'stopping' | 'stopped' | 'error';

export interface ExperimentSetup {
  challengeId: string;
  config: EvolutionConfig;
  perfMode: PerfMode;
  /** Robust evaluation: average over all challenge variations (EvalOptions.variation = 'all'). */
  robust: boolean;
  /** ChallengeSpec.difficultyLevels id. */
  difficulty?: string;
  /** Genomes injected into the initial population (e.g. from the gallery / workshop). */
  seeds?: Genome[];
  /** Continue from a checkpoint instead of initialising (resume or branch). */
  resumeFrom?: EngineState;
  /** Stop automatically after this many generations (undefined = run until stopped). */
  maxGenerations?: number;
  /** (optional) The app's persistent experiment id (persist ExperimentRecord.id), used to tag auto-saved champions. */
  experimentId?: string;
}

/** A new best candidate, re-evaluated robustly (all variations) with a replay of the nominal run. */
export interface ChampionEvent {
  generation: number;
  genome: Genome;
  result: EvalResult;
  challengeId: string;
  experimentId?: string;
}

export type ExperimentEvent =
  | { type: 'status'; status: RunStatus; message?: string }
  /** One completed generation (init counts as generation 0). */
  | { type: 'report'; report: GenerationReport }
  /**
   * (optional) One candidate of the generation being evaluated finished (completion order), before the
   * generation's report. Lets the UI show the first results within seconds of Start (review M5).
   */
  | { type: 'candidate'; generation: number; index: number; done: number; total: number; genome: Genome; result: EvalResult }
  /** (optional) An evaluation failed for infrastructure reasons (e.g. the wall-clock safety limit after retries). */
  | { type: 'infrastructure'; generation: number; genomeId: string; kind: 'safety-timeout'; message: string };

export interface Throughput {
  /** Physics steps per wall-clock second across all workers. */
  simStepsPerSec: number;
  evalsPerSec: number;
  workers: number;
  busyWorkers: number;
  perfMode: PerfMode;
  /** Wall time of the last generation, ms. */
  generationMs: number;
  /** (optional) Progress of the generation currently being evaluated. */
  generation?: GenerationProgress;
  /** (optional) Evaluations that hit the wall-clock safety limit even after retries, since start. */
  safetyTimeouts?: number;
  /** (optional) Workers replaced to release memory, since start. */
  recycled?: number;
  /** (optional) WASM linear memory over all live workers, bytes. */
  wasmBytes?: number;
}

/** Within-generation progress: evaluations done of those submitted for this generation. */
export interface GenerationProgress {
  /** Generation being evaluated (0 = initial population). */
  index: number;
  done: number;
  total: number;
  /** performance.now() when this generation's evaluations began. */
  startedAt: number;
  /** True while workers are still starting up (first generation, nothing finished yet). */
  warmingUp: boolean;
}

export interface ExperimentControl {
  start(setup: ExperimentSetup): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  /** Run exactly one generation (allowed while paused or idle-after-start). Resolves with its report. */
  step(): Promise<GenerationReport | null>;
  /** Abort in-flight evaluations and stop. The engine state stays readable via snapshot(). */
  stop(): Promise<void>;
  /** Serialisable checkpoint of the current run (for persistence and branching); null if never started. */
  snapshot(): EngineState | null;
  /** Inject genomes into the next generation. */
  inject(genomes: Genome[]): void;
  /** Change perf mode while running. */
  setPerfMode(mode: PerfMode): void;
  status(): RunStatus;
  subscribe(listener: (e: ExperimentEvent) => void): () => void;
  /** (optional) After Reset: release engine memory (recycle workers, close the live simulation). */
  reset?(): void;
}

/** Options for recordings / live sims; seed defaults to the experiment seed. */
export interface PlaybackOptions {
  seed?: number;
  variation?: number;
  difficulty?: string;
}

/**
 * A steppable simulation running in the dedicated "live" worker. Gives full
 * Frames (velocities, contacts, joint state, signals) for overlays & inspector.
 */
export interface LiveSession {
  readonly scene: SceneDescription;
  /** Run in real time × speed (0.1–2). */
  play(speed: number): void;
  pause(): void;
  /** Advance exactly one fixed timestep; resolves with the new frame. */
  step(): Promise<Frame>;
  setSpeed(speed: number): void;
  /** Restart from t = 0. */
  reset(): void;
  /**
   * (optional) Jump to simulation time t (s): forward seeks step the difference, backward
   * seeks re-simulate from the start. One frame follows (via onFrame). Used to re-simulate a replay
   * on demand for the physics overlays (contacts, velocities) that replays do not record.
   */
  seek?(time: number): void;
  /**
   * Called for each rendered frame. `signals` (when present) is ordered as
   * genome.sensors followed by genome.controllers.
   */
  onFrame(cb: (frame: Frame) => void): () => void;
  /** Fired once when the simulation ends (duration reached or integrity tripped). */
  onEnd(cb: (result: EvalResult) => void): () => void;
  dispose(): void;
}

export interface ComparisonSetup {
  challengeId: string;
  algorithms: AlgorithmId[];
  /** Independent seeds per algorithm. */
  runs: number;
  generations: number;
  /** Base config; algorithm & seed are overridden per run. */
  config: EvolutionConfig;
  perfMode: PerfMode;
}
export interface ComparisonRun { algorithm: AlgorithmId; seed: number; history: GenerationStats[]; done: boolean }
export interface ComparisonProgress { runs: ComparisonRun[]; completed: number; total: number; done: boolean }
export interface ComparisonHandle { cancel(): void; done: Promise<ComparisonProgress> }

export interface LabServices {
  /** 'engine' for the real worker-backed implementation, 'mock' for the dev fake. */
  readonly kind: 'engine' | 'mock';
  /** Built-in + user challenges (full specs; the library is plain data). */
  listChallenges(): Promise<ChallengeSpec[]>;
  getChallenge(id: string): Promise<ChallengeSpec | null>;
  experiment: ExperimentControl;
  /** Record a replay of one genome (runs in a worker). */
  recordReplay(genome: Genome, challengeId: string, opts?: PlaybackOptions): Promise<Replay>;
  /** Cheap low-rate replay for thumbnails / population previews (may be cached by implementation). */
  previewReplay(genome: Genome, challengeId: string): Promise<Replay>;
  /** Open a live, steppable simulation for the viewport. Caller must dispose(). */
  openLive(genome: Genome, challengeId: string, opts?: PlaybackOptions): Promise<LiveSession>;
  /** One-off evaluation (workshop, gallery re-test). */
  evaluate(genome: Genome, challengeId: string, opts?: Partial<EvalOptions>): Promise<EvalResult>;
  /** Throughput stream (~2 Hz). */
  subscribeThroughput(cb: (t: Throughput) => void): () => void;
  /** Run an algorithm comparison (independent of the main experiment). */
  compare(setup: ComparisonSetup, onProgress: (p: ComparisonProgress) => void): ComparisonHandle;
  /** Number of hardware threads available to the pool (for the perf-mode UI). */
  readonly hardwareConcurrency: number;
  /** (optional) New-champion stream (robust re-check + replay). The real engine also auto-saves the latest champion per experiment to the gallery. */
  subscribeChampions?(cb: (e: ChampionEvent) => void): () => void;
  /**
   * (optional) Make an unsaved / edited challenge available under its id for evaluations, replays and
   * experiments (validated first; built-in ids are refused). Also drops cached replays/previews for that id.
   * Rejects (throws) with a readable message when the spec is invalid or reuses a built-in id.
   */
  registerChallenge?(spec: ChallengeSpec): Promise<{ ok: boolean; issues: string[] }>;
  /** (optional) Forget cached specs, replays and previews of a challenge (call after saving an edit). Also drops a registered draft. */
  invalidateChallenge?(id: string): void;
  /**
   * (optional) Which challenges a genome can be built in: checks it against each challenge's build
   * rules (part counts, mass, allowed kinds, mounts, envelope) without simulating. Returns ids.
   */
  compatibleChallenges?(genome: Genome): Promise<string[]>;
  /** (optional) Real worker counts per performance mode on this device (for Settings). */
  workerCounts?(): Record<PerfMode, number>;
}
