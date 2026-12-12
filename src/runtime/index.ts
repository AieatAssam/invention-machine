/**
 * src/runtime — evaluation, worker pool, live simulation, experiment controller.
 * Worker message protocol: ./protocol.ts. Real wiring: ./deps.real.ts (via loadRealDeps).
 */
export type { EvalDeps, RuntimeDeps, SimulationOptions, ResolveOptions, DepsSource } from './deps';
export {
  evaluateGenome, evaluateGenomeSteps, aggregateResults, invalidResult, emptyPhysical, runToCompletion,
  withResolveCache, resultTransferables, DEFAULT_RECORD_FPS, type EvalEnv,
} from './evaluate';
export { type PerfMode, PERF_MODES, type HardwareInfo, type Throttle, detectHardware, poolSizeFor, throttleFor, interGenerationDelayFor } from './perf';
export type { EvalBackend, BoundEvaluator, ThroughputStats, ResultListener } from './backend';
export { ThroughputMeter } from './backend';
export { WorkerPool, EvaluationTimeoutError, isSafetyTimeout, type WorkerPoolOptions } from './pool';
export { installWasmMemoryProbe, wasmMemoryBytes } from './wasmMemory';
export { MainThreadBackend, type MainThreadBackendOptions } from './mainThread';
export * from './protocol';
export { createLoopbackWorker, type LoopbackWorker, type LoopbackOptions } from './loopback';
export { createEvalWorkerHost, type EvalHostOptions } from './evalHost';
export { createLiveWorkerHost, clampSpeed, LIVE_MIN_SPEED, LIVE_MAX_SPEED, type LiveHostOptions } from './liveHost';
export { LiveSimulation, ReplayPlayer, type LiveSimulationOptions, type FrameListener } from './live';
export {
  ExperimentController, documentVisibility, defaultEvalSeed,
  type ControllerState, type ControllerOptions, type ControllerEventMap, type StartOptions,
  type ExperimentOptions, type ExperimentCheckpoint, type CheckpointStore, type VisibilitySource,
} from './controller';
export { genomeContextFor } from './context';
export { evaluateStaged, selectFull, stagingActive, PARTIAL_METRIC, type EvaluateWith } from './staged';
export { runHeadless, type HeadlessOptions, type HeadlessResult } from './headless';
export { Emitter } from './emitter';
export { type Clock, realClock, Gate, BusyClock, sleep, yieldToEventLoop } from './schedule';
export {
  supportsModuleWorkers, createEvalWorker, createLiveWorker, createDefaultBackend, createDefaultLiveSimulation, loadRealDeps,
  whenIdle, type DefaultBackendOptions,
} from './browser';
