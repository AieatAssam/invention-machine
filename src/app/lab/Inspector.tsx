import { useEffect, useRef, useState } from 'react';
import type { ControllerGene, Genome, JointGene, PartGene, SensorGene } from '@/core';
import { selectFeatured, useLab } from '../state/labStore';
import { frameBus } from '../viewport/frameBus';

/** Fidelity class of a component (see src/core/types/genome.ts header). */
export function partFidelity(p: PartGene): 'physical' | 'idealised' { return p.kind === 'gear' ? 'idealised' : 'physical'; }
export function jointFidelity(j: JointGene): 'physical' | 'idealised' {
  if (j.kind === 'spring' || j.kind === 'distance') return 'idealised';
  if ((j.kind === 'revolute' || j.kind === 'prismatic') && (j.stiffness ?? 0) > 0) return 'idealised';
  return 'physical';
}

const n = (v: number | undefined | null, d = 3) => (v === undefined || v === null ? '—' : Number.isInteger(v) ? String(v) : v.toFixed(d));

function partRows(p: PartGene): [string, string][] {
  const base: [string, string][] = [['Kind', p.kind], ['Position', `${n(p.x)}, ${n(p.y)} m`], ['Angle', `${n((p.angle * 180) / Math.PI, 1)}°`], ['Density', `${n(p.density, 0)} kg/m²`], ['Friction', n(p.friction, 2)], ['Restitution', n(p.restitution, 2)], ['Layer', String(p.layer)]];
  switch (p.kind) {
    case 'beam': return [...base, ['Length', `${n(p.length)} m`], ['Thickness', `${n(p.thickness)} m`]];
    case 'plate': return [...base, ['Size', `${n(p.width)} × ${n(p.height)} m`]];
    case 'wheel': case 'weight': return [...base, ['Radius', `${n(p.radius)} m`]];
    case 'gear': return [...base, ['Pitch radius', `${n(p.radius)} m`], ['Teeth', String(p.teeth)]];
    case 'cam': return [...base, ['Base radius', `${n(p.baseRadius)} m`], ['Lobe radius', `${n(p.lobeRadius)} m`], ['Eccentricity', `${n(p.eccentricity)} m`]];
    case 'polygon': return [...base, ['Vertices', String(p.vertices.length)]];
  }
}

function jointRows(j: JointGene): [string, string][] {
  const ref = (r: JointGene['a']) => ('part' in r ? `part ${r.part}` : `mount ${r.mount}`);
  const rows: [string, string][] = [['Kind', j.kind], ['Connects', `${ref(j.a)} → ${ref(j.b)}`], ['Break force', j.breakForce ? `${n(j.breakForce, 0)} N` : 'unbreakable']];
  if (j.kind === 'revolute' || j.kind === 'prismatic') {
    if (j.limits) rows.push(['Limits', `${n(j.limits[0], 2)} … ${n(j.limits[1], 2)}`]);
    if (j.motor) rows.push(['Motor', `${j.motor.mode}, ≤ ${n(j.motor.maxTorque, 1)} ${j.kind === 'revolute' ? 'N·m' : 'N'}, ≤ ${n(j.motor.maxSpeed, 1)} ${j.kind === 'revolute' ? 'rad/s' : 'm/s'}`], ['Driven by', j.motor.controller]);
    if (j.stiffness) rows.push(['Spring', `${n(j.stiffness, 0)} @ ${n(j.damping ?? 0, 1)} damping`]);
  }
  if (j.kind === 'spring') rows.push(['Rest length', `${n(j.restLength)} m`], ['Stiffness', `${n(j.stiffness, 0)} N/m`], ['Damping', `${n(j.damping, 1)} N·s/m`]);
  if (j.kind === 'distance') rows.push(['Length', `${n(j.length)} m`], ['Type', j.rope ? 'rope (max length)' : 'rigid rod']);
  return rows;
}

function Spark({ values, color, min = -1, max = 1 }: { values: number[]; color: string; min?: number; max?: number }) {
  const w = 200, h = 28;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(i / Math.max(1, values.length - 1)) * w},${h - ((Math.max(min, Math.min(max, v)) - min) / (max - min || 1)) * h}`).join('');
  return <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true"><line x1={0} x2={w} y1={h / 2} y2={h / 2} stroke="var(--rule)" /><path d={d} fill="none" stroke={color} strokeWidth={1.4} vectorEffect="non-scaling-stroke" /></svg>;
}

/** Samples a channel of the latest frame at ~10 Hz into a rolling buffer. */
function useSampled(pick: (f: NonNullable<ReturnType<typeof frameBus.latest>>) => number[] | null, len = 60): number[][] {
  const [buf, setBuf] = useState<number[][]>([]);
  const pickRef = useRef(pick); pickRef.current = pick;
  useEffect(() => {
    setBuf([]);
    const id = setInterval(() => {
      const f = frameBus.latest();
      const v = f ? pickRef.current(f) : null;
      if (!v) return;
      setBuf((b) => { const next = v.map((x, i) => [...(b[i] ?? []), x].slice(-len)); return next; });
    }, 100);
    return () => clearInterval(id);
  }, [len]);
  return buf;
}

export function Inspector() {
  const ind = useLab(selectFeatured);
  const scene = useLab((s) => s.scene);
  const selection = useLab((s) => s.selection);
  const select = useLab((s) => s.select);
  if (!ind) return <p className="muted">Click a part or joint in the viewport (or pick one below) to see its parameters and live signals.</p>;
  const g = ind.genome;
  const selPart = selection?.kind === 'body' ? g.parts.find((p) => p.id === selection.id) : undefined;
  const selJoint = selection?.kind === 'joint' ? g.joints.find((j) => j.id === selection.id) : undefined;
  const selObject = selection?.kind === 'body' && !selPart ? scene?.bodies[selection.index] : undefined;
  const choose = (kind: 'body' | 'joint', id: string) => {
    const index = kind === 'body' ? scene?.bodies.findIndex((b) => b.id === id && b.source === 'machine') ?? -1 : scene?.joints.findIndex((j) => j.id === id) ?? -1;
    select({ kind, id, index } as never);
  };

  return (
    <div>
      {selPart && <PartDetail p={selPart} />}
      {selJoint && <JointDetail j={selJoint} index={selection!.index} />}
      {selObject && (
        <div className="section"><h3>{selObject.label ?? selObject.id}</h3>
          <table className="table"><tbody><tr><th>Source</th><td>challenge {selObject.source}</td></tr><tr><th>Mass</th><td>{n(selObject.mass, 2)} kg</td></tr><tr><th>Dynamic</th><td>{selObject.dynamic ? 'yes' : 'no'}</td></tr></tbody></table>
        </div>
      )}
      {!selection && <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>Select a component in the viewport or from the lists below.</p>}
      <Signals g={g} />
      <div className="section">
        <h3>Parts <span className="faint">{g.parts.length}</span></h3>
        <div className="parts-list" role="list">
          {g.parts.map((p) => (
            <button key={p.id} type="button" role="listitem" aria-pressed={selPart?.id === p.id} onClick={() => choose('body', p.id)}>
              <span className="num faint">{p.id}</span>{p.kind}
              <span style={{ marginLeft: 'auto' }}><Fidelity f={partFidelity(p)} /></span>
            </button>
          ))}
        </div>
      </div>
      <div className="section">
        <h3>Joints <span className="faint">{g.joints.length}</span></h3>
        <div className="parts-list" role="list">
          {g.joints.map((j) => (
            <button key={j.id} type="button" role="listitem" aria-pressed={selJoint?.id === j.id} onClick={() => choose('joint', j.id)}>
              <span className="num faint">{j.id}</span>{j.kind}{(j.kind === 'revolute' || j.kind === 'prismatic') && j.motor && <span className="badge badge--warn">motor</span>}
              <span style={{ marginLeft: 'auto' }}><Fidelity f={jointFidelity(j)} /></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Fidelity({ f }: { f: 'physical' | 'idealised' }) {
  return <span className={`badge ${f === 'physical' ? 'badge--phys' : 'badge--ideal'}`} title={f === 'physical' ? 'Simulated with rigid-body contact and constraints' : 'Idealised model: massless or kinematic coupling, not tooth/coil contact'}>{f}</span>;
}

function PartDetail({ p }: { p: PartGene }) {
  return (
    <div className="section">
      <h3>Part {p.id} <Fidelity f={partFidelity(p)} /></h3>
      <table className="table"><tbody>{partRows(p).map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
    </div>
  );
}

function JointDetail({ j, index }: { j: JointGene; index: number }) {
  const live = useSampled((f) => (index >= 0 && f.jointState.length >= (index + 1) * 4 ? [f.jointState[index * 4], f.jointState[index * 4 + 1], f.jointState[index * 4 + 2], f.jointState[index * 4 + 3]] : null));
  const lastv = (i: number) => live[i]?.at(-1);
  const maxF = Math.max(1, ...(live[0] ?? [1]));
  return (
    <div className="section">
      <h3>Joint {j.id} <Fidelity f={jointFidelity(j)} /></h3>
      <table className="table"><tbody>{jointRows(j).map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
      {live.length > 0 && (
        <div style={{ marginTop: 10, display: 'grid', gap: 6 }} aria-live="off">
          <div className="field__label">Reaction force <output>{n(lastv(0), 0)} N</output></div>
          <Spark values={live[0] ?? []} color="var(--amber)" min={0} max={maxF} />
          <div className="field__label">Motor torque <output>{n(lastv(1), 1)}</output></div>
          <Spark values={live[1] ?? []} color="var(--amber)" min={-Math.max(1, ...(live[1] ?? [1]).map(Math.abs))} max={Math.max(1, ...(live[1] ?? [1]).map(Math.abs))} />
          <div className="field__label">Motor power <output>{n(lastv(2), 1)} W</output></div>
          {lastv(3) ? <span className="badge badge--bad">Broken</span> : null}
        </div>
      )}
    </div>
  );
}

function Signals({ g }: { g: Genome }) {
  const names: { id: string; kind: string; group: 'sensor' | 'controller' }[] = [
    ...g.sensors.map((s: SensorGene) => ({ id: s.id, kind: s.kind, group: 'sensor' as const })),
    ...g.controllers.map((c: ControllerGene) => ({ id: c.id, kind: c.kind, group: 'controller' as const })),
  ];
  const live = useSampled((f) => (f.signals && f.signals.length ? Array.from(f.signals) : null));
  if (!names.length) return null;
  return (
    <div className="section">
      <h3>Sensors and controllers</h3>
      {live.length === 0 && <p className="faint" style={{ fontSize: 'var(--fs-xs)' }}>Switch the viewport to Live to stream signal values.</p>}
      <div style={{ display: 'grid', gap: 6 }}>
        {names.map((s, i) => (
          <div key={s.id}>
            <div className="field__label">
              <span><span className="dot" style={{ background: s.group === 'sensor' ? 'var(--magenta)' : 'var(--amber)', marginRight: 6 }} aria-hidden="true" />{s.id} · {s.kind}</span>
              <output>{live[i]?.length ? live[i].at(-1)!.toFixed(2) : '—'}</output>
            </div>
            {live[i] && <Spark values={live[i]} color={s.group === 'sensor' ? 'var(--magenta)' : 'var(--amber)'} />}
          </div>
        ))}
      </div>
    </div>
  );
}
