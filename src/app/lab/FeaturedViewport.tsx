import { useCallback, useEffect, useRef, useState } from 'react';
import type { Frame, Replay, SceneDescription } from '@/core';
import { Icon } from '../components/Icon';
import { Segmented } from '../components/controls';
import { fmtFit, fmtTime, shortId } from '../format';
import { useServices } from '../services/context';
import type { LiveSession } from '../services/LabServices';
import { selectChallenge, selectFeatured, useLab } from '../state/labStore';
import { prefersReducedMotion, useUi } from '../state/uiStore';
import { frameBus } from '../viewport/frameBus';
import { replayDuration, replayFrame } from '../viewport/replay';
import type { ViewportOverlays, ViewportRenderer } from '../viewport/types';
import { ViewportHost } from '../viewport/ViewportHost';

type Mode = 'replay' | 'live';
const OVERLAY_DEFS: { key: keyof ViewportOverlays; label: string; color: string }[] = [
  { key: 'forces', label: 'Forces', color: 'var(--amber)' },
  { key: 'velocities', label: 'Velocity', color: 'var(--cyan)' },
  { key: 'contacts', label: 'Contacts', color: 'var(--green)' },
  { key: 'energy', label: 'Energy', color: 'var(--amber)' },
  { key: 'joints', label: 'Joints', color: 'var(--ink)' },
  { key: 'regions', label: 'Regions', color: 'var(--green)' },
];

export function FeaturedViewport() {
  const services = useServices();
  const featured = useLab(selectFeatured);
  const challenge = useLab(selectChallenge);
  const generation = useLab((s) => s.history.at(-1)?.generation ?? null);
  const selection = useLab((s) => s.selection);
  const select = useLab((s) => s.select);
  const status = useLab((s) => s.status);
  const overlays = useUi((s) => s.overlays);
  const setOverlay = useUi((s) => s.setOverlay);
  const settings = useUi((s) => s.settings);
  const reduced = prefersReducedMotion(settings);

  const [mode, setMode] = useState<Mode>('replay');
  const [scene, setScene] = useState<SceneDescription | null>(null);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [energy, setEnergy] = useState<Float32Array | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const renderer = useRef<ViewportRenderer | null>(null);
  const replay = useRef<Replay | null>(null);
  const live = useRef<LiveSession | null>(null);
  const tRef = useRef(0);
  const playingRef = useRef(playing); playingRef.current = playing;
  const speedRef = useRef(speed); speedRef.current = speed;
  const lastUi = useRef(0);

  const pushFrame = useCallback((f: Frame) => {
    renderer.current?.setFrame(f);
    frameBus.publish(f);
    const now = performance.now();
    if (now - lastUi.current > 66) { lastUi.current = now; setTime(f.time); setEnergy(f.energy.slice()); }
  }, []);

  const genomeId = featured?.genome.id ?? null;
  const setSharedScene = useLab((s) => s.setScene);
  useEffect(() => { setSharedScene(scene); }, [scene, setSharedScene]);
  const challengeId = challenge?.id ?? null;

  // load replay or live session for the featured genome
  useEffect(() => {
    if (!services || !featured || !challengeId) { setScene(null); return; }
    let cancelled = false;
    setLoading(true); setError(null);
    frameBus.clear();
    if (mode === 'replay') {
      services.recordReplay(featured.genome, challengeId).then((r) => {
        if (cancelled) return;
        replay.current = r; setScene(r.scene); setDuration(replayDuration(r));
        tRef.current = Math.min(tRef.current, replayDuration(r));
        queueMicrotask(() => pushFrame(replayFrame(r, tRef.current / r.frameDt)));
      }).catch((e) => !cancelled && setError(String(e?.message ?? e))).finally(() => !cancelled && setLoading(false));
      return () => { cancelled = true; };
    }
    let session: LiveSession | null = null;
    services.openLive(featured.genome, challengeId).then((s) => {
      if (cancelled) { s.dispose(); return; }
      session = s; live.current = s; setScene(s.scene); setDuration(challenge?.simulation.duration ?? 0);
      s.onFrame(pushFrame);
      s.onEnd(() => setPlaying(false));
      if (playingRef.current) s.play(speedRef.current);
    }).catch((e) => !cancelled && setError(String(e?.message ?? e))).finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; session?.dispose(); live.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services, genomeId, challengeId, mode]);

  // replay clock
  useEffect(() => {
    if (mode !== 'replay' || !playing) return;
    let raf = 0, last = 0;
    const tick = (now: number) => {
      const r = replay.current;
      if (r) {
        const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
        last = now;
        const d = replayDuration(r);
        tRef.current += dt * speedRef.current;
        if (tRef.current > d) tRef.current = 0; // loop
        pushFrame(replayFrame(r, tRef.current / r.frameDt));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mode, playing, pushFrame]);

  // live play/pause/speed
  useEffect(() => {
    const s = live.current;
    if (mode !== 'live' || !s) return;
    if (playing) s.play(speed); else s.pause();
  }, [mode, playing, speed, scene]);

  const step = async () => {
    setPlaying(false);
    if (mode === 'live' && live.current) { await live.current.step(); return; }
    const r = replay.current;
    if (!r) return;
    tRef.current = Math.min(replayDuration(r), tRef.current + r.frameDt);
    pushFrame(replayFrame(r, tRef.current / r.frameDt));
  };
  const restart = () => {
    if (mode === 'live') { live.current?.reset(); return; }
    tRef.current = 0;
    if (replay.current) pushFrame(replayFrame(replay.current, 0));
  };
  const scrub = (t: number) => {
    const r = replay.current;
    if (!r) return;
    tRef.current = t; pushFrame(replayFrame(r, t / r.frameDt));
    setTime(t);
  };

  // keyboard shortcuts (ignored while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable], [role="slider"], [role="tab"], [role="radio"], button')) return;
      if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === '.') { e.preventDefault(); void step(); }
      else if (e.key === '[') setSpeed((s) => Math.max(0.1, Math.round((s - 0.1) * 10) / 10));
      else if (e.key === ']') setSpeed((s) => Math.min(1, Math.round((s + 0.1) * 10) / 10));
      else if (e.key === 'Home') restart();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const res = featured?.result;
  const success = res?.score.success;
  const label = featured
    ? `Viewport: ${featured.genome.name ?? `candidate ${shortId(featured.genome.id)}`} with ${featured.genome.parts.length} parts and ${featured.genome.joints.length} joints, fitness ${fmtFit(res?.fitness)}. Click parts to inspect them.`
    : 'Viewport: no candidate yet';

  return (
    <>
      <div className="sheet">
        <div className="sheet__corner" aria-hidden="true" />
        <div className="sheet__ruler-x" aria-hidden="true" />
        <div className="sheet__ruler-y" aria-hidden="true" />
        <ViewportHost scene={scene} overlays={overlays} selection={selection} onSelect={select} reducedMotion={reduced}
          onRenderer={(r) => { renderer.current = r; const f = frameBus.latest(); if (r && f) r.setFrame(f); }} label={label} />
        <span className="reg reg--tr" aria-hidden="true"><span /></span>
        <span className="reg reg--bl" aria-hidden="true"><span /></span>
        {!featured && (
          <div className="sheet__empty">
            <div>
              <h2>{status === 'idle' ? 'Nothing on the bench yet' : 'Waiting for the first generation'}</h2>
              <p>{status === 'idle' ? 'Pick a challenge and press Start. The best candidate of each generation is shown here.' : 'Evaluating the initial population…'}</p>
            </div>
          </div>
        )}
        {featured && overlays.energy && energy && <EnergyHud energy={energy} />}
        {featured && (
          <div className="sheet__badge">
            {loading && <span className="badge">Loading…</span>}
            {error && <span className="badge badge--bad">{error}</span>}
            {res && !res.valid && <span className="badge badge--bad">Invalid</span>}
            {success && <span className="badge badge--good"><Icon name="check" />Solved</span>}
          </div>
        )}
        {featured && (
          <dl className="titleblock" aria-label="Drawing title block">
            <div className="tb-wide"><dt>Challenge</dt><dd>{challenge?.title ?? '—'}</dd></div>
            <div className="tb-hide-sm"><dt>Candidate</dt><dd>{shortId(featured.genome.id)}</dd></div>
            <div><dt>Fitness</dt><dd>{fmtFit(res?.fitness)}</dd></div>
            <div className="tb-hide-sm"><dt>Gen</dt><dd>{generation ?? '—'}</dd></div>
            <div className="tb-hide-sm"><dt>Parts / joints</dt><dd>{featured.genome.parts.length} / {featured.genome.joints.length}</dd></div>
            <div><dt>Time</dt><dd>{fmtTime(time)}</dd></div>
            <div className="tb-hide-sm"><dt>Source</dt><dd>{mode === 'live' ? 'live sim' : 'replay'}</dd></div>
          </dl>
        )}
      </div>
      <div className="transport" role="toolbar" aria-label="Playback">
        <button type="button" className="btn btn--icon" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause playback (Space)' : 'Play (Space)'} disabled={!featured}>
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <button type="button" className="btn btn--icon" onClick={() => void step()} aria-label="Step one frame (.)" disabled={!featured}><Icon name="step" /></button>
        <button type="button" className="btn btn--icon" onClick={restart} aria-label="Restart from t = 0" disabled={!featured}><Icon name="reset" /></button>
        <div className="transport__scrub">
          <input className="range" type="range" min={0} max={duration || 1} step={0.01} value={Math.min(time, duration || 1)} aria-label="Replay position (seconds)"
            aria-valuetext={`${time.toFixed(2)} of ${duration.toFixed(1)} seconds`} disabled={mode !== 'replay' || !featured}
            style={{ ['--pct' as string]: `${(time / (duration || 1)) * 100}%` }} onChange={(e) => { setPlaying(false); scrub(Number(e.target.value)); }} />
          <span className="transport__time">{time.toFixed(2)} / {duration.toFixed(1)} s</span>
        </div>
        <div className="transport__extras">
        <label className="transport__speed">
          <span className="faint" style={{ fontSize: 'var(--fs-xs)' }}>Speed</span>
          <input className="range" type="range" min={0.1} max={1} step={0.1} value={speed} onChange={(e) => setSpeed(Number(e.target.value))}
            style={{ ['--pct' as string]: `${((speed - 0.1) / 0.9) * 100}%` }} aria-valuetext={`${speed.toFixed(1)} times real time`} />
          <span className="num" style={{ fontSize: 'var(--fs-sm)', minWidth: 32 }}>{speed.toFixed(1)}×</span>
        </label>
        <Segmented label="Playback source" value={mode} onChange={(m) => setMode(m)} options={[
          { value: 'replay', label: 'Replay', title: 'Recorded run: scrub back and forth' },
          { value: 'live', label: 'Live', title: 'Live simulation: forces, contacts and sensor signals' },
        ]} />
        <div className="overlay-toggles" role="group" aria-label="Overlays">
          {OVERLAY_DEFS.map((o) => (
            <button key={o.key} type="button" className="btn btn--sm" aria-pressed={overlays[o.key]} onClick={() => setOverlay(o.key, !overlays[o.key])}>
              <span className="dot" style={{ background: o.color }} aria-hidden="true" />{o.label}
            </button>
          ))}
        </div>
        </div>
      </div>
    </>
  );
}

function EnergyHud({ energy }: { energy: Float32Array }) {
  const rows: [string, number, string][] = [
    ['Kinetic', energy[0], 'var(--cyan)'], ['Potential', energy[1], 'var(--ink-2)'], ['Elastic', energy[2], 'var(--magenta)'],
    ['Actuator', energy[3], 'var(--amber)'], ['Power', energy[4], 'var(--amber)'],
  ];
  const max = Math.max(1, ...rows.slice(0, 4).map((r) => Math.abs(r[1])));
  return (
    <div className="sheet__hud" aria-label="Energy readout" role="group">
      {rows.map(([k, v, c], i) => (
        <div className="hud-row" key={k}>
          <span className="faint">{k}</span>
          <span className="bar"><i style={{ width: `${Math.min(100, (Math.abs(v) / (i === 4 ? 200 : max)) * 100)}%`, background: c }} /></span>
          <span className="num" style={{ textAlign: 'right' }}>{v.toFixed(0)} {i === 4 ? 'W' : 'J'}</span>
        </div>
      ))}
    </div>
  );
}
