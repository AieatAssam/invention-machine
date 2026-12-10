/**
 * Live simulation host (runs inside `sim.worker.ts` as 'im-live', or in-process via the
 * loopback transport). Steps the featured candidate in real time × speed,
 * streams frames (transferred, ≤ 2 in flight), runs the objective tracker live
 * and supports pause / step / speed / restart / seek-by-resimulation.
 */
import type { ChallengeSpec, Genome, ObjectiveTracker, Simulation } from '../core';
import { type DepsSource, type EvalDeps, loaderFor } from './deps';
import {
  cloneFrame, frameTransferables, type HostScope, type LiveLoadOptions, type LiveMainToWorker,
  type LiveStatus, type LiveWorkerToMain,
} from './protocol';
import { type Clock, realClock } from './schedule';

export const LIVE_MIN_SPEED = 0.05;
export const LIVE_MAX_SPEED = 2;
export const clampSpeed = (s: number): number =>
  (Number.isFinite(s) ? Math.min(LIVE_MAX_SPEED, Math.max(LIVE_MIN_SPEED, s)) : 1);

export interface LiveHostOptions {
  clock?: Clock;
  /** Display tick (ms). Default 1000/60. */
  frameIntervalMs?: number;
  /** Cap on physics steps per tick (avoid spiral of death). Default 64. */
  maxStepsPerTick?: number;
  maxFramesInFlight?: number;
}

export function createLiveWorkerHost(scope: HostScope, depsSource: DepsSource<EvalDeps>, options: LiveHostOptions = {}): void {
  const clock = options.clock ?? realClock;
  const load = loaderFor(depsSource);
  const interval = options.frameIntervalMs ?? 1000 / 60;
  const maxSteps = options.maxStepsPerTick ?? 64;
  const maxInFlight = options.maxFramesInFlight ?? 2;

  let deps: EvalDeps | null = null;
  let current: { spec: ChallengeSpec; genome: Genome | null; opts: LiveLoadOptions; resolved: ChallengeSpec } | null = null;
  let sim: Simulation | null = null;
  let tracker: ObjectiveTracker | null = null;
  let steps = 0;
  let disqualified: string | null = null;
  let finished = false;
  let playing = false;
  let speed = 1;
  let acc = 0;
  let lastTick = 0;
  let timer: unknown = null;
  let inFlight = 0;
  let dirty = false;
  let lastSignalKey = '';

  const post = (m: LiveWorkerToMain, t?: Transferable[]) => { if (!scope.isClosed?.()) scope.postMessage(m, t); };

  const status = (): LiveStatus => ({
    time: sim ? sim.time : 0,
    simSteps: steps,
    playing,
    speed,
    done: !!sim && (sim.done || sim.integrity.length > 0),
    integrity: sim ? [...sim.integrity] : [],
    disqualified,
  });

  function disposeSim(): void {
    if (sim) { try { sim.dispose(); } catch { /* ignore */ } }
    sim = null; tracker = null;
  }

  function build(): void {
    disposeSim();
    if (!deps || !current) return;
    sim = deps.createSimulation(current.resolved, current.genome, { seed: current.opts.seed, variationIndex: current.opts.variationIndex ?? 0 });
    tracker = deps.createObjectiveTracker(current.resolved);
    steps = 0; disqualified = null; finished = false; acc = 0;
  }

  function stepOnce(): boolean {
    if (!sim || sim.done || sim.integrity.length) return false;
    const ok = sim.step();
    steps++;
    if (sim.time > 1e-9 && tracker && !disqualified && !sim.integrity.length) {
      const dq = tracker.onStep(sim.probe);
      if (dq) disqualified = dq;
    }
    if ((!ok || sim.done || sim.integrity.length) && !finished) finish();
    return ok;
  }

  function finish(): void {
    finished = true;
    playing = false;
    let score = null;
    try { score = tracker && sim ? tracker.finalize(sim.probe) : null; } catch { score = null; }
    post({ type: 'finished', score, status: status() });
  }

  function sendFrame(force = false): void {
    if (!sim) return;
    if (inFlight >= maxInFlight && !force) { dirty = true; return; }
    dirty = false;
    const frame = cloneFrame(sim.frame());
    const sig = sim.signals();
    // Insertion order of Simulation.signals() = genome.sensors then genome.controllers,
    // which is the LabServices Frame.signals contract (do not sort).
    const names = Object.keys(sig);
    const key = names.join('\u0000');
    frame.signals = Float32Array.from(names.map((n) => sig[n]));
    const msg: LiveWorkerToMain = { type: 'frame', frame, status: status() };
    if (key !== lastSignalKey) { msg.signalNames = names; lastSignalKey = key; }
    inFlight++;
    post(msg, frameTransferables(frame));
  }

  function schedule(): void {
    if (timer != null || !playing) return;
    timer = clock.setTimeout(tick, interval);
  }

  function stopTimer(): void {
    if (timer != null) { clock.clearTimeout(timer); timer = null; }
  }

  function tick(): void {
    timer = null;
    if (!playing || !sim || scope.isClosed?.()) return;
    const now = clock.now();
    acc += ((now - lastTick) / 1000) * speed;
    lastTick = now;
    const dt = current!.resolved.simulation.timestep;
    let n = Math.floor(acc / dt);
    if (n > maxSteps) { n = maxSteps; acc = 0; } else acc -= n * dt;
    for (let i = 0; i < n; i++) if (!stepOnce()) break;
    if (n > 0 || dirty) sendFrame();
    if (playing) schedule();
  }

  function resimulateTo(target: number): void {
    if (!sim) return;
    if (target < sim.time) build();
    while (sim && !sim.done && !sim.integrity.length && sim.time < target) if (!stepOnce()) break;
  }

  // Messages are handled strictly in order (a 'play' sent right after 'load' waits for the load).
  let chain: Promise<void> = Promise.resolve();
  scope.onMessage((raw) => { chain = chain.then(() => handle(raw as LiveMainToWorker)); });

  async function handle(msg: LiveMainToWorker): Promise<void> {
    try {
      switch (msg.type) {
        case 'load': {
          stopTimer(); playing = false;
          if (!deps) { const d = await load(); await d.initPhysics(); deps = d; }
          const resolved = deps.resolveChallenge(msg.spec, { seed: msg.opts.seed, variationIndex: msg.opts.variationIndex ?? 0, difficulty: msg.opts.difficulty });
          current = { spec: msg.spec, genome: msg.genome, opts: msg.opts, resolved };
          build();
          post({
            type: 'loaded', reqId: msg.reqId, scene: sim!.scene,
            info: { dt: resolved.simulation.timestep, duration: resolved.simulation.duration, settleTime: resolved.simulation.settleTime },
          });
          inFlight = 0;
          sendFrame(true);
          break;
        }
        case 'play':
          if (!sim) break;
          if (finished) { build(); }
          playing = true; lastTick = clock.now(); acc = 0; schedule();
          break;
        case 'pause': playing = false; stopTimer(); sendFrame(true); break;
        case 'step': {
          playing = false; stopTimer();
          const n = Math.max(1, Math.min(10_000, Math.floor(msg.steps || 1)));
          for (let i = 0; i < n; i++) if (!stepOnce()) break;
          sendFrame(true);
          break;
        }
        case 'speed': speed = clampSpeed(msg.speed); if (sim) sendFrame(); break;
        case 'restart': build(); sendFrame(true); if (playing) { lastTick = clock.now(); schedule(); } break;
        case 'seek': resimulateTo(Number(msg.time) || 0); sendFrame(true); break;
        case 'ack': inFlight = Math.max(0, inFlight - 1); if (dirty) sendFrame(); break;
        case 'dispose': stopTimer(); playing = false; disposeSim(); current = null; break;
      }
    } catch (e) {
      playing = false; stopTimer();
      post({ type: 'error', reqId: msg.type === 'load' ? msg.reqId : undefined, message: e instanceof Error ? e.message : String(e) });
    }
  }
}
