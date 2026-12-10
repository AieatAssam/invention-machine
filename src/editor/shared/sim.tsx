/** Simulation display helpers: draw a SceneDescription + Frame in a CadCanvas, and a score breakdown. */
import { useEffect, useRef, useState } from 'react';
import type { ChallengeSpec, EvalResult, Frame, Replay, SceneDescription, ShapeSpec } from '@/core';
import { DISQUALIFIED_FITNESS } from '@/core';
import { createEmptyGenome } from '@/genome';
import type { LabServices, LiveSession } from '@/app';
import { shapePoints } from '../challenge/entities';
import { toWorld } from './geom';
import { fmtNum, Icon } from './ui';

const ptsPath = (pts: { x: number; y: number }[], closed: boolean) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(4)} ${p.y.toFixed(4)}`).join('') + (closed ? 'Z' : '');

export function shapePath(sh: ShapeSpec): string {
  const { pts, closed } = shapePoints(sh);
  return ptsPath(pts, closed);
}

/** Bodies of a scene at a frame (world coordinates). */
export function SceneLayer({ scene, frame, showMachineOnly }: { scene: SceneDescription; frame: Frame | null; showMachineOnly?: boolean }) {
  const tf = frame?.transforms;
  return (
    <g className="simlayer" pointerEvents="none">
      {scene.bodies.map((b) => {
        if (showMachineOnly && b.source !== 'machine') return null;
        const i = b.index * 3;
        const x = tf ? tf[i] : 0, y = tf ? tf[i + 1] : 0, a = tf ? tf[i + 2] : 0;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        const cls = b.source === 'machine' ? 'sim-machine' : b.source === 'terrain' ? 'sim-terrain' : 'sim-object';
        return (
          <g key={b.index} transform={`translate(${x} ${y}) rotate(${(a * 180) / Math.PI})`} className={cls}>
            {b.shapes.map((s, k) => <path key={k} d={shapePath(s)} vectorEffect="non-scaling-stroke" style={b.color && b.source !== 'machine' ? { fill: b.color, fillOpacity: 0.35 } : undefined} />)}
          </g>
        );
      })}
      {scene.joints.map((j) => {
        if (!tf) return null;
        const body = j.bodyA >= 0 ? scene.bodies[j.bodyA] : null;
        const at = body ? toWorld({ x: tf[body.index * 3], y: tf[body.index * 3 + 1], angle: tf[body.index * 3 + 2] }, j.anchorA) : j.anchorA;
        return <circle key={`j${j.index}`} cx={at.x} cy={at.y} r={0.03} className={j.motorised ? 'sim-joint sim-joint--motor' : 'sim-joint'} vectorEffect="non-scaling-stroke" />;
      })}
    </g>
  );
}

/** Frame at index from a Replay (transforms only). */
export function replayFrameAt(r: Replay, k: number): Frame {
  const n = r.scene.bodies.length;
  const i = Math.max(0, Math.min(r.frameCount - 1, Math.floor(k)));
  return {
    time: i * r.frameDt, transforms: r.transforms.subarray(i * n * 3, (i + 1) * n * 3), velocities: new Float32Array(0),
    jointState: new Float32Array(0), contacts: new Float32Array(0), energy: r.energy.subarray(i * 5, i * 5 + 5),
  };
}

/**
 * The "do nothing" baseline (M4): the challenge world simulated with NO machine, scored by the challenge's
 * own objective tracker. A regular evaluation disqualifies a genome without parts (the Lab must never
 * rank an empty machine), so this runs in the live simulator instead, seeking straight to the end of the
 * trial (the worker steps the whole run at full speed) and reporting the tracker's final score.
 */
export async function evaluateEmptyMachine(services: LabServices, spec: ChallengeSpec, timeoutMs = 120_000): Promise<EvalResult> {
  const s = await services.openLive(createEmptyGenome('empty-machine'), spec.id);
  try {
    if (!s.seek) throw new Error('This engine cannot run the empty world to the end; use Watch instead.');
    const seek = s.seek.bind(s);
    return await new Promise<EvalResult>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The empty-machine run did not finish in time.')), timeoutMs);
      s.onEnd((r) => { clearTimeout(timer); resolve(r); });
      seek(spec.simulation.duration + spec.simulation.settleTime + 1);
    });
  } finally { s.dispose(); }
}

export interface LiveState { session: LiveSession | null; frame: Frame | null; result: EvalResult | null; playing: boolean; error: string | null }

/** Manage a LiveSession lifecycle (open, frames, end, dispose). */
export function useLiveSession(): [LiveState, { open: (services: LabServices, g: Parameters<LabServices['openLive']>[0], challengeId: string) => Promise<void>; play: () => void; pause: () => void; reset: () => void; step: () => void; close: () => void; setSpeed: (s: number) => void }] {
  const [st, setSt] = useState<LiveState>({ session: null, frame: null, result: null, playing: false, error: null });
  const ref = useRef<LiveSession | null>(null);
  const speed = useRef(1);
  const raf = useRef(0);
  const pending = useRef<Frame | null>(null);
  const close = () => { ref.current?.dispose(); ref.current = null; cancelAnimationFrame(raf.current); setSt({ session: null, frame: null, result: null, playing: false, error: null }); };
  useEffect(() => () => { ref.current?.dispose(); cancelAnimationFrame(raf.current); }, []);
  const api = {
    open: async (services: LabServices, g: Parameters<LabServices['openLive']>[0], challengeId: string) => {
      close();
      try {
        const s = await services.openLive(g, challengeId);
        ref.current = s;
        s.onFrame((f) => {
          pending.current = f;
          if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; const fr = pending.current; if (fr) setSt((x) => ({ ...x, frame: fr })); });
        });
        s.onEnd((r) => setSt((x) => ({ ...x, result: r, playing: false })));
        setSt({ session: s, frame: null, result: null, playing: true, error: null });
        s.play(speed.current);
      } catch (e) {
        setSt({ session: null, frame: null, result: null, playing: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
    play: () => { ref.current?.play(speed.current); setSt((x) => ({ ...x, playing: true })); },
    pause: () => { ref.current?.pause(); setSt((x) => ({ ...x, playing: false })); },
    reset: () => { ref.current?.reset(); setSt((x) => ({ ...x, result: null })); },
    step: () => { void ref.current?.step().then((f) => setSt((x) => ({ ...x, frame: f, playing: false }))); },
    close,
    setSpeed: (s: number) => { speed.current = s; ref.current?.setSpeed(s); },
  };
  return [st, api];
}

export function Transport({ live, api, duration }: { live: LiveState; api: ReturnType<typeof useLiveSession>[1]; duration?: number }) {
  const [speed, setSpeed] = useState(1);
  if (!live.session) return null;
  const t = live.frame?.time ?? 0;
  return (
    <div className="etransport" role="group" aria-label="Simulation playback">
      {live.playing
        ? <button type="button" className="btn btn--sm btn--icon" aria-label="Pause" onClick={api.pause}><Icon name="pause" /></button>
        : <button type="button" className="btn btn--sm btn--icon" aria-label="Play" onClick={api.play}><Icon name="play" /></button>}
      <button type="button" className="btn btn--sm btn--icon" aria-label="Step one timestep" onClick={api.step}><Icon name="step" /></button>
      <button type="button" className="btn btn--sm btn--icon" aria-label="Restart" onClick={api.reset}><Icon name="reset" /></button>
      <span className="num etransport__t">{t.toFixed(2)}{duration ? ` / ${duration.toFixed(1)}` : ''} s</span>
      <label className="etransport__speed">
        <span className="sr-only">Speed</span>
        <select className="select" value={speed} onChange={(e) => { const s = Number(e.target.value); setSpeed(s); api.setSpeed(s); }}>
          {[0.1, 0.25, 0.5, 1, 2].map((s) => <option key={s} value={s}>{s}×</option>)}
        </select>
      </label>
      <button type="button" className="btn btn--sm" onClick={api.close}><Icon name="close" />Close</button>
    </div>
  );
}

export const isDQ = (f: number) => f <= DISQUALIFIED_FITNESS / 2;

/** Score breakdown: fitness, success, objectives (raw + normalised), penalties, metrics. */
export function ScoreView({ result, spec, note }: { result: EvalResult; spec: ChallengeSpec | null; note?: string }) {
  const s = result.score;
  const label = (id: string) => spec?.objectives.find((o) => o.id === id)?.label ?? id;
  const unit = (id: string) => spec?.objectives.find((o) => o.id === id)?.unit;
  const weight = (id: string) => spec?.objectives.find((o) => o.id === id)?.weight;
  return (
    <div className="score">
      <div className="hero-fit">
        <span className="hero-fit__v" style={{ color: isDQ(result.fitness) ? 'var(--red)' : undefined }}>{isDQ(result.fitness) ? 'DQ' : fmtNum(result.fitness, 3)}</span>
        <span className={`badge ${s.success ? 'badge--good' : 'badge--bad'}`}>{s.success ? 'success' : 'not solved'}</span>
        {!result.valid && <span className="badge badge--bad">invalid</span>}
        {result.integrity.map((f) => <span key={f} className="badge badge--warn">{f}</span>)}
      </div>
      {s.disqualified && <p className="notice notice--bad"><Icon name="cross" />Disqualified: {s.disqualified.label}</p>}
      {note && <p className="field__hint">{note}</p>}
      <table className="table score__table">
        <thead><tr><th scope="col">Objective</th><th scope="col">Raw</th><th scope="col">Normalised</th><th scope="col">w</th></tr></thead>
        <tbody>
          {Object.keys(s.objectives).map((id) => (
            <tr key={id}>
              <th scope="row">{label(id)}</th>
              <td>{fmtNum(s.objectives[id])}{unit(id) ? ` ${unit(id)}` : ''}</td>
              <td><span className="minibar" aria-label={`${Math.round((s.normalized[id] ?? 0) * 100)} percent`}><i style={{ width: `${Math.max(0, Math.min(1, s.normalized[id] ?? 0)) * 100}%` }} /></span> {fmtNum(s.normalized[id], 2)}</td>
              <td>{fmtNum(weight(id), 2)}</td>
            </tr>
          ))}
          {Object.keys(s.penalties).map((id) => (
            <tr key={`p${id}`}><th scope="row">Penalty: {spec?.penalties.find((p) => p.id === id)?.label ?? id}</th><td colSpan={3}>{fmtNum(s.penalties[id])}</td></tr>
          ))}
        </tbody>
      </table>
      {Object.keys(s.metrics).length > 0 && (
        <dl className="kv" style={{ marginTop: 8 }}>
          {Object.entries(s.metrics).map(([k, v]) => <div key={k}><dt>{spec?.metrics[k]?.label ?? k}</dt><dd>{fmtNum(v)}<small>{spec?.metrics[k]?.unit ?? ''}</small></dd></div>)}
        </dl>
      )}
      <dl className="kv" style={{ marginTop: 8 }}>
        <div><dt>Mass</dt><dd>{fmtNum(result.physical.mass, 2)}<small>kg</small></dd></div>
        <div><dt>Energy used</dt><dd>{fmtNum(result.physical.energyUsed, 1)}<small>J</small></dd></div>
        <div><dt>Displacement x</dt><dd>{fmtNum(result.physical.displacement.x, 2)}<small>m</small></dd></div>
        <div><dt>Sim time</dt><dd>{fmtNum(result.simTime, 2)}<small>s</small></dd></div>
      </dl>
    </div>
  );
}
