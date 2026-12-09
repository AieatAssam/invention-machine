/**
 * LiveSimulation: main-thread controller for the featured candidate.
 * Live mode runs `createSimulation` in a dedicated worker (see liveHost.ts) and
 * streams Frames; replay mode plays back a recorded Replay on the main thread.
 * Same controls in both: play / pause / step / speed (0.05–2×) / restart / seek.
 */
import type { ChallengeSpec, Frame, Genome, Replay, SceneDescription, ScoreBreakdown } from '../core';
import { clampSpeed } from './liveHost';
import type { LiveInfo, LiveLoadOptions, LiveMainToWorker, LiveStatus, LiveWorkerToMain, WorkerLike } from './protocol';
import { type Clock, realClock } from './schedule';

export type FrameListener = (frame: Frame, status: LiveStatus, signals: Record<string, number>) => void;

// ───────────────────────────── replay playback ─────────────────────────────

export class ReplayPlayer {
  readonly duration: number;
  private readonly bodies: number;
  private readonly joints: number;
  private time = 0;
  private playing = false;
  private speed = 1;
  private timer: unknown = null;
  private last = 0;
  private listeners = new Set<(f: Frame, s: LiveStatus) => void>();

  constructor(readonly replay: Replay, private readonly clock: Clock = realClock, private readonly intervalMs = 1000 / 60) {
    this.bodies = replay.frameCount > 0 ? replay.transforms.length / replay.frameCount / 3 : replay.scene.bodies.length;
    this.joints = replay.scene.joints.length;
    this.duration = Math.max(0, (replay.frameCount - 1) * replay.frameDt);
  }

  onFrame(cb: (f: Frame, s: LiveStatus) => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }

  status(): LiveStatus {
    return {
      time: this.time, simSteps: 0, playing: this.playing, speed: this.speed,
      done: this.time >= this.duration, integrity: [], disqualified: null,
    };
  }

  /** Frame at time t (s), linearly interpolated between recorded frames (shortest-arc for angles). */
  frameAt(t: number): Frame {
    const r = this.replay;
    const n = r.frameCount;
    const b3 = this.bodies * 3;
    const transforms = new Float32Array(b3);
    const energy = new Float32Array(5);
    const jointState = new Float32Array(this.joints * 4);
    if (n > 0) {
      const u = Math.min(Math.max(t / (r.frameDt || 1), 0), n - 1);
      const i = Math.floor(u);
      const j = Math.min(n - 1, i + 1);
      const a = u - i;
      for (let k = 0; k < b3; k++) {
        const p = r.transforms[i * b3 + k];
        let q = r.transforms[j * b3 + k];
        if (k % 3 === 2) { // angle
          let d = q - p;
          d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
          q = p + d;
        }
        transforms[k] = p + (q - p) * a;
      }
      for (let k = 0; k < 5; k++) energy[k] = r.energy[i * 5 + k] + (r.energy[j * 5 + k] - r.energy[i * 5 + k]) * a;
      if (r.jointState && r.jointState.length >= n * this.joints * 4) {
        const js = this.joints * 4;
        jointState.set(r.jointState.subarray(i * js, (i + 1) * js));
      }
    }
    return { time: t, transforms, velocities: new Float32Array(b3), jointState, contacts: new Float32Array(0), energy };
  }

  private emit(): void {
    const f = this.frameAt(this.time);
    const s = this.status();
    for (const l of this.listeners) l(f, s);
  }

  play(): void {
    if (this.playing) return;
    if (this.time >= this.duration) this.time = 0;
    this.playing = true;
    this.last = this.clock.now();
    this.schedule();
  }
  pause(): void { this.playing = false; this.stop(); this.emit(); }
  /** Advance n recorded frames. */
  step(n = 1): void { this.playing = false; this.stop(); this.time = Math.min(this.duration, Math.max(0, this.time + n * this.replay.frameDt)); this.emit(); }
  setSpeed(s: number): void { this.speed = clampSpeed(s); }
  restart(): void { this.time = 0; this.last = this.clock.now(); this.emit(); }
  seek(t: number): void { this.time = Math.min(this.duration, Math.max(0, t)); this.emit(); }
  dispose(): void { this.playing = false; this.stop(); this.listeners.clear(); }

  private schedule(): void { if (this.timer == null && this.playing) this.timer = this.clock.setTimeout(() => this.tick(), this.intervalMs); }
  private stop(): void { if (this.timer != null) { this.clock.clearTimeout(this.timer); this.timer = null; } }
  private tick(): void {
    this.timer = null;
    if (!this.playing) return;
    const now = this.clock.now();
    this.time = Math.min(this.duration, this.time + ((now - this.last) / 1000) * this.speed);
    this.last = now;
    if (this.time >= this.duration) this.playing = false;
    this.emit();
    this.schedule();
  }
}

// ───────────────────────────── live controller ─────────────────────────────

export interface LiveSimulationOptions {
  /** Factory for the live worker (browser: createLiveWorker from './browser'; tests: loopback). */
  createWorker: () => WorkerLike;
  clock?: Clock;
}

export class LiveSimulation {
  private worker: WorkerLike | null = null;
  private mode: 'idle' | 'live' | 'replay' = 'idle';
  private player: ReplayPlayer | null = null;
  private reqId = 0;
  private pending = new Map<number, { resolve: (v: { scene: SceneDescription; info: LiveInfo }) => void; reject: (e: Error) => void }>();
  private frameListeners = new Set<FrameListener>();
  private finishListeners = new Set<(score: ScoreBreakdown | null, status: LiveStatus) => void>();
  private errorListeners = new Set<(err: Error) => void>();
  private signalNames: string[] = [];
  private lastStatus: LiveStatus | null = null;
  private lastSignals: Record<string, number> = {};
  private sceneDesc: SceneDescription | null = null;
  private infoData: LiveInfo | null = null;
  private speed = 1;
  private readonly clock: Clock;

  constructor(private readonly opts: LiveSimulationOptions) {
    this.clock = opts.clock ?? realClock;
  }

  get currentMode(): 'idle' | 'live' | 'replay' { return this.mode; }
  get status(): LiveStatus | null { return this.lastStatus; }
  get scene(): SceneDescription | null { return this.sceneDesc; }
  get info(): LiveInfo | null { return this.infoData; }
  /** Latest inspector signals (sensor & controller values). */
  get signals(): Record<string, number> { return this.lastSignals; }

  onFrame(cb: FrameListener): () => void { this.frameListeners.add(cb); return () => this.frameListeners.delete(cb); }
  onFinished(cb: (score: ScoreBreakdown | null, status: LiveStatus) => void): () => void { this.finishListeners.add(cb); return () => this.finishListeners.delete(cb); }
  onError(cb: (err: Error) => void): () => void { this.errorListeners.add(cb); return () => this.errorListeners.delete(cb); }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const w = this.opts.createWorker();
    w.listen((m) => this.onMessage(m as LiveWorkerToMain), (e) => this.onWorkerError(e));
    this.worker = w;
    return w;
  }

  private send(m: LiveMainToWorker): void { this.worker?.postMessage(m); }

  private onWorkerError(e: unknown): void {
    const err = e instanceof Error ? e : new Error(String(e));
    this.worker = null; // respawned on next load
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    for (const l of this.errorListeners) l(err);
  }

  private onMessage(m: LiveWorkerToMain): void {
    switch (m.type) {
      case 'loaded': {
        const p = this.pending.get(m.reqId);
        this.pending.delete(m.reqId);
        if (m.reqId !== this.reqId) return; // superseded
        this.sceneDesc = m.scene; this.infoData = m.info;
        p?.resolve({ scene: m.scene, info: m.info });
        break;
      }
      case 'frame': {
        this.send({ type: 'ack' });
        if (this.mode !== 'live') return;
        if (m.signalNames) this.signalNames = m.signalNames;
        const sig: Record<string, number> = {};
        const vals = m.frame.signals;
        if (vals) for (let i = 0; i < this.signalNames.length && i < vals.length; i++) sig[this.signalNames[i]] = vals[i];
        this.lastSignals = sig;
        this.lastStatus = m.status;
        for (const l of this.frameListeners) l(m.frame, m.status, sig);
        break;
      }
      case 'finished':
        if (this.mode !== 'live') return;
        this.lastStatus = m.status;
        for (const l of this.finishListeners) l(m.score, m.status);
        break;
      case 'error': {
        const err = new Error(m.message);
        if (m.reqId != null) { this.pending.get(m.reqId)?.reject(err); this.pending.delete(m.reqId); }
        for (const l of this.errorListeners) l(err);
        break;
      }
    }
  }

  /** Simulate `genome` live (null = empty world). Resolves when the scene is built; the first frame follows. */
  load(spec: ChallengeSpec, genome: Genome | null, opts: LiveLoadOptions): Promise<{ scene: SceneDescription; info: LiveInfo }> {
    this.stopReplay();
    this.mode = 'live';
    this.signalNames = [];
    const reqId = ++this.reqId;
    const w = this.ensureWorker();
    const p = new Promise<{ scene: SceneDescription; info: LiveInfo }>((resolve, reject) => this.pending.set(reqId, { resolve, reject }));
    w.postMessage({ type: 'load', reqId, spec, genome, opts } satisfies LiveMainToWorker);
    if (this.speed !== 1) this.send({ type: 'speed', speed: this.speed });
    return p;
  }

  /** Play back a recorded replay (no worker needed). */
  loadReplay(replay: Replay): { scene: SceneDescription; duration: number } {
    this.stopReplay();
    if (this.mode === 'live') this.send({ type: 'pause' });
    this.mode = 'replay';
    const player = new ReplayPlayer(replay, this.clock);
    player.setSpeed(this.speed);
    player.onFrame((f, s) => {
      this.lastStatus = s;
      this.lastSignals = {};
      for (const l of this.frameListeners) l(f, s, this.lastSignals);
      if (s.done && !s.playing) for (const l of this.finishListeners) l(null, s);
    });
    this.player = player;
    this.sceneDesc = replay.scene;
    this.infoData = { dt: replay.frameDt, duration: player.duration, settleTime: 0 };
    player.seek(0);
    return { scene: replay.scene, duration: player.duration };
  }

  private stopReplay(): void { this.player?.dispose(); this.player = null; }

  play(): void { if (this.mode === 'replay') this.player!.play(); else if (this.mode === 'live') this.send({ type: 'play' }); }
  pause(): void { if (this.mode === 'replay') this.player!.pause(); else if (this.mode === 'live') this.send({ type: 'pause' }); }
  /** Advance n physics steps (live) or n recorded frames (replay); pauses. */
  step(n = 1): void { if (this.mode === 'replay') this.player!.step(n); else if (this.mode === 'live') this.send({ type: 'step', steps: n }); }
  setSpeed(s: number): void {
    this.speed = clampSpeed(s);
    if (this.mode === 'replay') this.player!.setSpeed(this.speed); else if (this.mode === 'live') this.send({ type: 'speed', speed: this.speed });
  }
  restart(): void { if (this.mode === 'replay') this.player!.restart(); else if (this.mode === 'live') this.send({ type: 'restart' }); }
  /** Seek to scored time t (s). Live mode re-simulates from the start when seeking backwards. */
  seek(t: number): void { if (this.mode === 'replay') this.player!.seek(t); else if (this.mode === 'live') this.send({ type: 'seek', time: t }); }

  dispose(): void {
    this.stopReplay();
    if (this.worker) { this.send({ type: 'dispose' }); try { this.worker.terminate(); } catch { /* ignore */ } }
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error('disposed'));
    this.pending.clear();
    this.frameListeners.clear(); this.finishListeners.clear(); this.errorListeners.clear();
    this.mode = 'idle';
  }
}
