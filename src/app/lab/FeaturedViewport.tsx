import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Frame, Individual, Replay, SceneDescription } from '@/core';
import { sceneFromChallenge } from '@/viz';
import { create } from 'zustand';
import { Icon } from '../components/Icon';
import { Segmented } from '../components/controls';
import { fmtFit, fmtTime, shortId } from '../format';
import { useServices } from '../services/context';
import type { LiveSession } from '../services/LabServices';
import { selectChallenge, selectFeatured, useLab } from '../state/labStore';
import { isPartial, PARTIAL_LABEL } from './candidateStatus';
import { prefersReducedMotion, useUi } from '../state/uiStore';
import { frameBus } from '../viewport/frameBus';
import { physicsTolerance, replayDuration, replayFrame, replayToSimTime, withPhysics } from '../viewport/replay';
import { pinned3dWithoutWebGL } from '../viewport/webgl';
import type { CameraMode, ViewMode, ViewportOverlays, ViewportRenderer } from '../viewport/types';
import { ViewportHost } from '../viewport/ViewportHost';
import { TargetIndicator } from './TargetIndicator';
import { useIsMobile } from './useIsMobile';

type Mode = 'replay' | 'live';
const OVERLAY_DEFS: { key: keyof ViewportOverlays; label: string; color: string; replayHint?: string }[] = [
  { key: 'forces', label: 'Forces', color: 'var(--amber)', replayHint: 'Joint reaction forces, recorded with the replay (exact values come from a re-simulation at the replay’s seed).' },
  { key: 'velocities', label: 'Velocity', color: 'var(--cyan)', replayHint: 'Body velocities, re-simulated at the replay’s seed (estimated from the recorded motion until the re-simulation catches up).' },
  { key: 'contacts', label: 'Contacts', color: 'var(--green)', replayHint: 'Contact points and normal forces are not stored in replays: the live simulator re-runs this candidate at the replay’s seed to show them.' },
  { key: 'energy', label: 'Energy', color: 'var(--amber)' },
  { key: 'joints', label: 'Joints', color: 'var(--ink)' },
  { key: 'regions', label: 'Regions', color: 'var(--green)' },
];
/** Overlays that need per-step physics the replay does not record (served by a re-simulation in Replay mode). */
const PHYSICS_OVERLAYS: (keyof ViewportOverlays)[] = ['forces', 'velocities', 'contacts'];
/** Playback speed limits: the live simulator runs at most 2× real time; replays are cheap to fast-forward. */
const MAX_SPEED: Record<Mode, number> = { replay: 4, live: 2 };

let webglCache: boolean | null = null;
function hasWebGL(): boolean {
  if (webglCache !== null) return webglCache;
  try {
    const c = document.createElement('canvas');
    webglCache = !!(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch { webglCache = false; }
  return webglCache;
}

/**
 * Re-simulation companion for Replay mode: a live session of the same genome at the replay's seed,
 * seeked along with the replay clock (forward seeks only step the difference; going back
 * re-simulates from the start). Its frames supply what replays do not record.
 */
interface Companion {
  session: LiveSession;
  replay: Replay;
  last: Frame | null;
  inFlightSince: number;
  /** When the last seek went out, and a pending throttled re-send. */
  sentAt: number;
  timer: ReturnType<typeof setTimeout> | 0;
  want: number | null;
}

const SEEK_INTERVAL_MS = 50;

/**
 * Playback clock readouts (time, energy) at ~10 Hz. Kept in a tiny store so only the readouts re-render
 * while a replay plays — not the whole viewport with its toolbar (review M12).
 */
const useClock = create<{ time: number; energy: Float32Array | null }>(() => ({ time: 0, energy: null }));
const setTime = (time: number) => useClock.setState({ time });
const setEnergy = (energy: Float32Array | null) => useClock.setState({ energy });

/** `t` in the title block ("settling" for the live pre-roll). */
function ClockFact({ live }: { live: boolean }) {
  const time = useClock((s) => s.time);
  return <dd>{live && time < 0 ? 'settling' : fmtTime(time)}</dd>;
}

function Scrubber({ duration, disabled, onScrub }: { duration: number; disabled: boolean; onScrub: (t: number) => void }) {
  const time = useClock((s) => s.time);
  return (
    <input className="range" type="range" min={0} max={duration || 1} step={0.01} value={Math.max(0, Math.min(time, duration || 1))} aria-label="Replay position (seconds)"
      aria-valuetext={`${time.toFixed(2)} of ${duration.toFixed(1)} seconds`} disabled={disabled}
      style={{ ['--pct' as string]: `${(Math.max(0, time) / (duration || 1)) * 100}%` }} onChange={(e) => onScrub(Number(e.target.value))} />
  );
}

function ClockText({ live, duration }: { live: boolean; duration: number }) {
  const time = useClock((s) => s.time);
  const settling = live && time < 0;
  return (
    <span className="transport__time" title={settling ? 'The machine settles onto the ground before scored time starts at t = 0' : undefined}>
      {settling ? `settling ${time.toFixed(2)}` : time.toFixed(2)} / {duration.toFixed(1)} s
    </span>
  );
}

export function FeaturedViewport() {
  const services = useServices();
  const featured = useLab(selectFeatured);
  const file = useLab((s) => s.openedReplay);
  const openReplay = useLab((s) => s.openReplay);
  const viewing = file !== null;
  const followBest = useLab((s) => s.followBest);
  const challenge = useLab(selectChallenge);
  const generation = useLab((s) => s.history.at(-1)?.generation ?? null);
  const selection = useLab((s) => s.selection);
  const select = useLab((s) => s.select);
  const status = useLab((s) => s.status);
  const statusMessage = useLab((s) => s.statusMessage);
  const overlays = useUi((s) => s.overlays);
  const setOverlay = useUi((s) => s.setOverlay);
  const settings = useUi((s) => s.settings);
  const reduced = prefersReducedMotion(settings);
  const mobile = useIsMobile();

  const [mode, setMode] = useState<Mode>('replay');
  const [scene, setScene] = useState<SceneDescription | null>(null);
  // Reduced motion: the viewport only plays when the user presses play.
  const [playing, setPlayingState] = useState(() => !reduced);
  const userPlayed = useRef(false);
  const setPlaying = useCallback((v: boolean | ((p: boolean) => boolean)) => { userPlayed.current = true; setPlayingState(v); }, []);
  const [speed, setSpeed] = useState(1);
  const [duration, setDuration] = useState(0);
  const hasEnergy = useClock((s) => s.energy !== null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [physicsNote, setPhysicsNote] = useState<string | null>(null);
  const [camera, setCamera] = useState<CameraMode>('follow');
  const [viewMode, setViewModeState] = useState<ViewMode | null>(null);
  const [rendererReady, setRendererReady] = useState<ViewportRenderer | null>(null);
  const [rendererNote, setRendererNote] = useState<string | null>(null);
  const [energyOpenMobile, setEnergyOpenMobile] = useState(false);
  /** Live mode keeps simulating this candidate until the user switches or its trial ends. */
  const [liveInd, setLiveInd] = useState<Individual | null>(null);
  const liveEnded = useRef(false);

  const renderer = useRef<ViewportRenderer | null>(null);
  const replay = useRef<Replay | null>(null);
  /** Genome id the replay in `replay` was recorded for. */
  const replayOf = useRef<string | null>(null);
  const live = useRef<LiveSession | null>(null);
  const companion = useRef<Companion | null>(null);
  const tRef = useRef(0);
  const playingRef = useRef(playing); playingRef.current = playing;
  const speedRef = useRef(speed); speedRef.current = speed;
  const modeRef = useRef(mode); modeRef.current = mode;
  const lastUi = useRef(0);

  // settings load asynchronously: honour a reduced-motion preference that arrives after mount
  useEffect(() => { if (reduced && !userPlayed.current) setPlayingState(false); }, [reduced]);
  // keep the speed inside the current mode's range
  useEffect(() => { setSpeed((s) => Math.min(MAX_SPEED[mode], s)); }, [mode]);

  const pushFrame = useCallback((f: Frame) => {
    renderer.current?.setFrame(f);
    frameBus.publish(f);
    const now = performance.now();
    if (now - lastUi.current > 100) { lastUi.current = now; setTime(f.time); setEnergy(f.energy.slice()); }
  }, []);

  /** Ask the re-simulation companion for the physics at replay time t (one request in flight). */
  const requestPhysics = useCallback((t: number) => {
    const c = companion.current;
    if (!c) return;
    c.want = t;
    const now = performance.now();
    if (c.inFlightSince && now - c.inFlightSince < 1500) return;
    const target = replayToSimTime(c.replay, t);
    if (c.last && Math.abs(c.last.time - target) < c.replay.frameDt * 0.5) { c.want = null; return; }
    // at most ~20 seeks a second: each one is a worker round trip plus a structured clone (M12)
    const wait = SEEK_INTERVAL_MS - (now - c.sentAt);
    if (wait > 0) {
      if (!c.timer) c.timer = setTimeout(() => { c.timer = 0; if (companion.current === c && c.want !== null) requestPhysicsRef.current(c.want); }, wait);
      return;
    }
    c.want = null;
    c.inFlightSince = now; c.sentAt = now;
    c.session.seek?.(target);
  }, []);
  const requestPhysicsRef = useRef(requestPhysics); requestPhysicsRef.current = requestPhysics;

  /** The replay frame at time t, with re-simulated contacts / velocities / signals when available. */
  const replayAt = useCallback((r: Replay, t: number): Frame => {
    requestPhysics(t);
    const c = companion.current;
    // seeks are throttled, so allow the physics to trail by what the clock covers in two intervals
    const tol = Math.max(physicsTolerance(r), (speedRef.current * SEEK_INTERVAL_MS * 2.5) / 1000);
    return withPhysics(r, replayFrame(r, t / r.frameDt), c && c.replay === r ? c.last : null, tol);
  }, [requestPhysics]);

  /** Hand a scene to the renderer before any of its frames (avoids applying frames to the previous scene). */
  const showScene = useCallback((s: SceneDescription | null) => {
    renderer.current?.setScene(s);
    setScene(s);
  }, []);

  // Live mode: pick the candidate to simulate. A new best found while a live trial runs does not restart
  // it (that reset the clock every few seconds); it is offered instead, and taken when the trial ends.
  useEffect(() => {
    if (mode !== 'live' || !featured) { setLiveInd(null); return; }
    setLiveInd((cur) => {
      if (!cur || cur.genome.id === featured.genome.id) return featured;
      if (!followBest || liveEnded.current) return featured; // the user picked it, or a clean boundary
      return cur;
    });
  }, [mode, featured, followBest]);

  const shown = viewing ? null : mode === 'live' ? liveInd : featured;
  /** Something to play: a candidate, or a replay file. */
  const subject = viewing || !!shown;
  const pending = mode === 'live' && liveInd && featured && featured.genome.id !== liveInd.genome.id ? featured : null;
  const genomeId = shown?.genome.id ?? null;
  const setSharedScene = useLab((s) => s.setScene);
  useEffect(() => { setSharedScene(featured ? scene : null); }, [scene, featured, setSharedScene]);
  const challengeId = challenge?.id ?? null;

  // Idle: draw the challenge itself (terrain, objects, target regions) so the bench is never blank.
  const idle = useMemo(() => {
    if (featured || viewing || !challenge) return null;
    try { return sceneFromChallenge(challenge); } catch { return null; }
  }, [featured, viewing, challenge]);
  useEffect(() => {
    if (!idle) return;
    showScene(idle.scene);
    frameBus.clear();
    renderer.current?.setFrame(idle.frame);
    setTime(0); setDuration(challenge?.simulation.duration ?? 0); setEnergy(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idle, showScene]);

  // a replay file opened from disk (M3): shown as-is (no genome, so nothing to re-simulate)
  useEffect(() => {
    if (!file) return;
    const r = file.replay;
    replay.current = r; replayOf.current = null; setError(null); setLoading(false);
    frameBus.clear();
    showScene(r.scene); setDuration(replayDuration(r));
    tRef.current = 0;
    pushFrame(replayFrame(r, 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  // load replay or live session for the shown genome
  useEffect(() => {
    if (viewing) return;
    if (!services || !shown || !challengeId) { if (!idle) setScene(null); return; }
    let cancelled = false;
    setLoading(true); setError(null);
    frameBus.clear();
    if (mode === 'replay') {
      services.recordReplay(shown.genome, challengeId).then((r) => {
        if (cancelled) return;
        replay.current = r; replayOf.current = shown.genome.id; showScene(r.scene); setDuration(replayDuration(r));
        tRef.current = Math.min(tRef.current, replayDuration(r));
        pushFrame(replayAt(r, tRef.current));
      }).catch((e) => !cancelled && setError(String(e?.message ?? e))).finally(() => !cancelled && setLoading(false));
      return () => { cancelled = true; };
    }
    let session: LiveSession | null = null;
    liveEnded.current = false;
    services.openLive(shown.genome, challengeId).then((s) => {
      if (cancelled) { s.dispose(); return; }
      session = s; live.current = s; showScene(s.scene); setDuration(challenge?.simulation.duration ?? 0);
      s.onFrame(pushFrame);
      s.onEnd(() => {
        liveEnded.current = true;
        // clean boundary: the trial is over, so a pending new best can take the bench now
        const next = selectFeatured(useLab.getState());
        if (next && next.genome.id !== shown.genome.id && useLab.getState().followBest) setLiveInd(next);
        else setPlayingState(false);
      });
      if (playingRef.current) s.play(speedRef.current);
    }).catch((e) => !cancelled && setError(String(e?.message ?? e))).finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; session?.dispose(); live.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, genomeId, challengeId, mode, viewing]);

  // Replay mode + Forces / Velocity / Contacts: re-simulate the candidate alongside the replay.
  // While evolution runs and the replay plays, the extra simulation would compete with the evaluation
  // workers for the CPU (review M12): re-simulate when the replay is paused / scrubbed or the run is idle.
  // (Velocities come from the recorded motion and joint forces from the recording meanwhile.)
  const evolving = status === 'running' || status === 'starting';
  const physicsDeferred = evolving && playing;
  const physicsWanted = mode === 'replay' && !viewing && !!featured && !physicsDeferred && PHYSICS_OVERLAYS.some((k) => overlays[k]);
  useEffect(() => {
    if (!physicsWanted || !services || !featured || !challengeId) return;
    let cancelled = false;
    let session: LiveSession | null = null;
    setPhysicsNote(null);
    const wait = (): Promise<Replay> => new Promise((resolve) => {
      const poll = () => {
        if (cancelled) return;
        const r = replay.current;
        if (r && replayOf.current === featured.genome.id) resolve(r); else setTimeout(poll, 50);
      };
      poll();
    });
    void wait().then(async (r) => {
      const s = await services.openLive(featured.genome, challengeId);
      if (cancelled) { s.dispose(); return; }
      if (!s.seek) { s.dispose(); setPhysicsNote('This engine cannot re-simulate replays; switch to Live for contacts and forces.'); return; }
      session = s;
      const c: Companion = { session: s, replay: r, last: null, inFlightSince: 0, sentAt: 0, timer: 0, want: null };
      companion.current = c;
      s.onFrame((f) => {
        c.last = f; c.inFlightSince = 0;
        if (c.want !== null) { requestPhysics(c.want); return; }
        // paused / scrubbed: redraw the replay frame with the physics that just arrived
        if (!playingRef.current && modeRef.current === 'replay' && replay.current === r) pushFrame(replayAt(r, tRef.current));
      });
      requestPhysics(tRef.current);
    }).catch((e) => { if (!cancelled && !/superseded|closed/.test(String(e?.message ?? e))) setPhysicsNote(`Re-simulation unavailable: ${String(e?.message ?? e)}`); });
    return () => { cancelled = true; const c = companion.current; if (c?.timer) clearTimeout(c.timer); companion.current = null; session?.dispose(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [physicsWanted, services, genomeId, challengeId]);

  // replay clock
  useEffect(() => {
    if ((mode !== 'replay' && !viewing) || !playing || !(featured || viewing)) return;
    let raf = 0, last = 0;
    const tick = (now: number) => {
      const r = replay.current;
      if (r && r.scene === scene) {
        const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
        last = now;
        const d = replayDuration(r);
        tRef.current += dt * speedRef.current;
        if (tRef.current > d) tRef.current = 0; // loop
        pushFrame(replayAt(r, tRef.current));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mode, viewing, playing, pushFrame, replayAt, scene, featured]);

  // live play/pause/speed
  useEffect(() => {
    const s = live.current;
    if (mode !== 'live' || !s) return;
    if (playing) s.play(speed); else s.pause();
  }, [mode, playing, speed, scene]);

  const step = async () => {
    setPlaying(false);
    if (mode === 'live' && !viewing && live.current) { await live.current.step(); return; }
    const r = replay.current;
    if (!r) return;
    tRef.current = Math.min(replayDuration(r), tRef.current + r.frameDt);
    pushFrame(replayAt(r, tRef.current));
  };
  const restart = () => {
    if (mode === 'live' && !viewing) { liveEnded.current = false; live.current?.reset(); return; }
    tRef.current = 0;
    if (replay.current) pushFrame(replayAt(replay.current, 0));
  };
  const scrub = (t: number) => {
    const r = replay.current;
    if (!r) return;
    tRef.current = t; pushFrame(replayAt(r, t));
    setTime(t);
  };
  const cam = (m: 'follow' | 'scene') => { renderer.current?.setCamera?.(m); setCamera(m); };
  const toggleView = () => {
    const r = renderer.current;
    if (!r?.setViewMode) return;
    const next: ViewMode = (r.getViewMode?.() ?? viewMode) === '3d' ? '2d' : '3d';
    r.setViewMode(next);
    setViewModeState(r.getViewMode?.() ?? next);
  };
  const maxSpeed = MAX_SPEED[mode];

  // keyboard shortcuts (ignored while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (el.closest('input, textarea, select, [contenteditable], [role="slider"], [role="tab"], [role="radio"], [role="separator"], [role="dialog"], button')) return;
      if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === '.') { e.preventDefault(); void step(); }
      else if (e.key === '[') setSpeed((s) => Math.max(0.1, Math.round((s - 0.1) * 10) / 10));
      else if (e.key === ']') setSpeed((s) => Math.min(maxSpeed, Math.round((s + 0.1) * 10) / 10));
      else if (e.key === 'Home') restart();
      else if (e.key === 'f' || e.key === 'F') cam(camera === 'follow' ? 'scene' : 'follow');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const res = shown?.result;
  // "Solved" is the challenge's own success condition (ScoreBreakdown.success), never a fitness threshold.
  const success = res?.score.success;
  const name = shown ? (shown.genome.name ?? `candidate ${shortId(shown.genome.id)}`) : null;
  const fileChallenge = file ? (useLab.getState().challenges.find((c) => c.id === file.replay.scene.challengeId)?.title ?? file.replay.scene.challengeId) : null;
  const label = file
    ? `Viewport: replay file ${file.name} (${fileChallenge}). Click parts to inspect them.`
    : shown
    ? `Viewport: ${name} with ${shown.genome.parts.length} parts and ${shown.genome.joints.length} joints, fitness ${fmtFit(res?.fitness)}, on ${challenge?.title ?? 'the challenge'}. Click parts to inspect them.`
    : challenge ? `Viewport: the ${challenge.title} challenge with no machine yet. Start an experiment to evolve one.` : 'Viewport: no challenge selected';
  const canSwitchView = !!rendererReady?.setViewMode && hasWebGL();
  const showEnergy = subject && hasEnergy && (mobile ? energyOpenMobile : overlays.energy);
  const liveClock = mode === 'live' && !viewing;
  const effMode: Mode = viewing ? 'replay' : mode;
  const engineError = status === 'error';

  return (
    <>
      <div className="vp-head" aria-label="Drawing title block" role="group">
        <span className="vp-head__title" title={fileChallenge ?? challenge?.title}>{fileChallenge ?? challenge?.title ?? 'No challenge'}</span>
        {file ? (
          <dl className="vp-head__facts">
            <div><dt>Replay file</dt><dd>{file.name}</dd></div>
            <div className="hide-sm"><dt>Frames</dt><dd>{file.replay.frameCount}</dd></div>
            <div className="hide-sm"><dt>Seed</dt><dd>{file.replay.seed}</dd></div>
            <div><dt>t</dt><ClockFact live={false} /></div>
          </dl>
        ) : shown ? (
          <dl className="vp-head__facts">
            <div className="hide-sm"><dt>Candidate</dt><dd>{shortId(shown.genome.id)}</dd></div>
            <div><dt>Fitness</dt><dd>{fmtFit(res?.fitness)}</dd></div>
            <div className="hide-sm"><dt>Gen</dt><dd>{generation ?? '—'}</dd></div>
            <div className="hide-sm"><dt>Parts / joints</dt><dd>{shown.genome.parts.length} / {shown.genome.joints.length}</dd></div>
            <div><dt>t</dt><ClockFact live={liveClock} /></div>
            <div className="hide-sm"><dt>Source</dt><dd>{mode === 'live' ? 'live sim' : 'replay'}</dd></div>
          </dl>
        ) : (
          <span className="vp-head__hint">{challenge?.summary ?? ''}</span>
        )}
        {shown && (
          <div className="sheet__badge">
            {loading && <span className="badge">Loading…</span>}
            {error && <span className="badge badge--bad" title={error}>Error</span>}
            {res && !res.valid && <span className="badge badge--bad">Invalid</span>}
            {res && isPartial(res) && <span className="badge" title="Staged robust evaluation: judged on the standard world only"><Icon name="info" />{PARTIAL_LABEL}</span>}
            {success && <span className="badge badge--good" title="Meets this challenge’s success condition"><Icon name="check" />Solved</span>}
          </div>
        )}
      </div>
      <div className="sheet">
        <div className="sheet__corner" aria-hidden="true" />
        <div className="sheet__ruler-x" aria-hidden="true" />
        <div className="sheet__ruler-y" aria-hidden="true" />
        <ViewportHost scene={scene} overlays={overlays} selection={selection} onSelect={select} reducedMotion={reduced}
          onCamera={setCamera} onViewMode={setViewModeState} onFallback={setRendererNote}
          onRenderer={(r) => {
            renderer.current = r; setRendererReady(r);
            if (!r) return;
            setCamera(r.getCamera?.() ?? 'follow');
            const vm = r.getViewMode?.() ?? null;
            setViewModeState(vm);
            if (vm === '2d' && pinned3dWithoutWebGL(hasWebGL())) setRendererNote('The 3D view needs WebGL, which this browser does not provide (or has turned off). Showing the 2D drawing instead.');
            const f = frameBus.latest();
            if (f) r.setFrame(f); else if (idle) r.setFrame(idle.frame);
          }} label={label} />
        <span className="reg reg--tr" aria-hidden="true"><span /></span>
        <span className="reg reg--bl" aria-hidden="true"><span /></span>
        {scene && <TargetIndicator renderer={rendererReady} scene={scene} idleFrame={featured ? null : idle?.frame ?? null} />}
        {scene && rendererReady && (
          <div className="vp-chrome" role="toolbar" aria-label="View">
            {rendererReady.setCamera && (
              <>
                <button type="button" className="btn btn--sm" aria-pressed={camera === 'follow'} aria-label="Follow machine" onClick={() => cam('follow')} title="Keep the machine centred with a few metres of context (F)">
                  <Icon name="live" /><span className="vp-chrome__l">Follow</span>
                </button>
                <button type="button" className="btn btn--sm" aria-pressed={camera === 'scene'} aria-label="Fit scene" onClick={() => cam('scene')} title="Show the whole challenge world (F)">
                  <Icon name="fit" /><span className="vp-chrome__l">Fit scene</span>
                </button>
              </>
            )}
            {canSwitchView && (
              <button type="button" className="btn btn--sm" onClick={toggleView} aria-label={`Switch to ${viewMode === '3d' ? '2D drawing' : '3D view'}`}
                title={viewMode === '3d' ? 'Flat engineering drawing — fastest' : 'Extruded 3D solids — needs a GPU'}>
                <span className="vp-chrome__mode" aria-hidden="true">{viewMode === '3d' ? '2D' : '3D'}</span>
              </button>
            )}
            {mobile && subject && (
              <button type="button" className="btn btn--sm" aria-pressed={energyOpenMobile} aria-label="Energy readout" onClick={() => setEnergyOpenMobile((v) => !v)} title="Energy readout">
                <span className="dot dot--amber" aria-hidden="true" /><span className="vp-chrome__l">Energy</span>
              </button>
            )}
          </div>
        )}
        {(pending || rendererNote || file) && (
          <div className="vp-notes">
            {file && (
              <div className="vp-note" role="status">
                <span>Viewing the replay file <strong>{file.name}</strong>. Contacts and live signals are not stored in replay files.</span>
                <button type="button" className="btn btn--sm" onClick={() => openReplay(null)}>Close replay</button>
              </div>
            )}
            {pending && (
              <div className="vp-note" role="status">
                <span>New best <span className="num">{fmtFit(pending.result.fitness)}</span> — the current live trial keeps running and switches when it ends.</span>
                <button type="button" className="btn btn--sm" onClick={() => { liveEnded.current = false; setLiveInd(pending); }}>Show it now</button>
              </div>
            )}
            {rendererNote && (
              <div className="vp-note vp-note--warn" role="status">
                <span>{rendererNote}</span>
                <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Dismiss renderer notice" onClick={() => setRendererNote(null)}><Icon name="close" /></button>
              </div>
            )}
          </div>
        )}
        {!featured && !viewing && (
          <div className={`sheet__empty${idle ? ' sheet__empty--over' : ''}${engineError ? ' sheet__empty--error' : ''}`}>
            <div>
              <h2>{engineError ? 'The engine stopped with an error' : status === 'idle' ? (idle ? 'The bench is set — no machine yet' : 'Nothing on the bench yet') : 'Waiting for the first generation'}</h2>
              <p>{engineError ? (statusMessage ?? 'No machine could be evaluated.') + ' See the banner above for ways to recover.'
                : status === 'idle' ? 'Press Start to evolve machines for this challenge. The best candidate of each generation appears here.' : 'Evaluating the initial population…'}</p>
            </div>
          </div>
        )}
      </div>
      {showEnergy && <EnergyStrip onClose={() => (mobile ? setEnergyOpenMobile(false) : setOverlay('energy', false))} />}
      <div className="transport" role="toolbar" aria-label="Playback">
        <button type="button" className="btn btn--icon" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause playback (Space)' : 'Play (Space)'} disabled={!subject}>
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <button type="button" className="btn btn--icon" onClick={() => void step()} aria-label="Step one frame (.)" disabled={!subject}><Icon name="step" /></button>
        <button type="button" className="btn btn--icon" onClick={restart} aria-label="Restart from t = 0" disabled={!subject}><Icon name="reset" /></button>
        <div className="transport__scrub">
          <Scrubber duration={duration} disabled={effMode !== 'replay' || !subject} onScrub={(t) => { setPlaying(false); scrub(t); }} />
          <ClockText live={liveClock} duration={duration} />
        </div>
        <div className="transport__extras">
        <label className="transport__speed">
          <span className="transport__speed-k">Speed</span>
          <input className="range" type="range" min={0.1} max={maxSpeed} step={0.1} value={Math.min(speed, maxSpeed)} onChange={(e) => setSpeed(Number(e.target.value))}
            style={{ ['--pct' as string]: `${((Math.min(speed, maxSpeed) - 0.1) / (maxSpeed - 0.1)) * 100}%` }} aria-valuetext={`${speed.toFixed(1)} times real time`} />
          <span className="num transport__speed-v">{speed.toFixed(1)}×</span>
        </label>
        <Segmented label="Playback source" value={effMode} onChange={(m) => setMode(m)} disabled={viewing} options={[
          { value: 'replay', label: 'Replay', title: 'Recorded run: scrub back and forth (forces, velocities and contacts are re-simulated at the replay’s seed)' },
          { value: 'live', label: 'Live', title: 'Live simulation: forces, contacts and sensor signals' },
        ]} />
        <div className="overlay-toggles" role="group" aria-label="Overlays">
          {OVERLAY_DEFS.map((o) => (
            <button key={o.key} type="button" className="btn btn--sm" aria-pressed={overlays[o.key]} onClick={() => setOverlay(o.key, !overlays[o.key])}
              title={viewing && o.replayHint ? 'Not stored in replay files.' : effMode === 'replay' && o.replayHint ? (physicsNote ?? `${o.replayHint}${physicsDeferred ? ' While evolving, the re-simulation runs when you pause or scrub the replay.' : ''}`) : undefined}>
              <span className="dot" style={{ background: o.color }} aria-hidden="true" />{o.label}
            </button>
          ))}
        </div>
        </div>
      </div>
    </>
  );
}

/** Compact energy instrument row docked below the drawing (never over it). */
function EnergyStrip({ onClose }: { onClose: () => void }) {
  const energy = useClock((s) => s.energy) ?? new Float32Array(5);
  const rows: [string, number, string, string][] = [
    ['Kinetic', energy[0] ?? 0, 'var(--cyan)', 'J'], ['Potential', energy[1] ?? 0, 'var(--ink-2)', 'J'], ['Elastic', energy[2] ?? 0, 'var(--magenta)', 'J'],
    ['Actuator work', energy[3] ?? 0, 'var(--amber)', 'J'], ['Power', energy[4] ?? 0, 'var(--amber)', 'W'],
  ];
  const max = Math.max(1, ...rows.slice(0, 4).map((r) => Math.abs(r[1])));
  return (
    <div className="vp-energy" role="group" aria-label="Energy readout">
      {rows.map(([k, v, c, u], i) => (
        <div className="vp-energy__m" key={k} title={i === 1 ? 'Potential energy relative to the start pose' : undefined}>
          <span className="vp-energy__k">{k}</span>
          <span className="bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (Math.abs(v) / (i === 4 ? 200 : max)) * 100)}%`, background: c }} /></span>
          <span className="num">{Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)} k` : v.toFixed(0)} {u}</span>
        </div>
      ))}
      <button type="button" className="btn btn--ghost btn--icon btn--sm vp-energy__x" aria-label="Hide energy readout" onClick={onClose}><Icon name="close" /></button>
    </div>
  );
}
