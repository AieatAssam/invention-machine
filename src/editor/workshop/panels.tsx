/** Workshop side panels: component palette, inspector, validation & budgets. */
import { useMemo } from 'react';
import type { ControllerGene, ControllerKind, Genome, GenomeContext, JointGene, PartGene, PartKind, SensorKind } from '@/core';
import { CONTROLLER_KINDS, GENOME_LIMITS, JOINT_KINDS, PART_KINDS } from '@/core';
import {
  COMPONENT_LIBRARY, MODULE_KINDS, availableModules, effectiveLimits, genomeMass, genomeMaterialArea, genomeOps, motorCount, springCount, swapPartKind,
  type ComponentInfo, type ModuleKind,
} from '@/genome';
import { Check, Gauge, Group, Icon, IssueList, Num, Select, Text, VecField } from '../shared/ui';
import { deg, rad, round } from '../shared/geom';
import {
  addController, addGear, addSensor, isPart, refLabel, selFromIssuePath, setMotor, setPartParam, updateController, updateJoint, updatePart, updateSensor,
  type WsSel,
} from './ops';
import { useWorkshop } from './store';

const commit = (fn: (g: Genome) => Genome, k?: string) => useWorkshop.getState().commit(fn, k);

function FidelityBadge({ f }: { f: 'physical' | 'idealised' }) {
  return <span className={`badge ${f === 'physical' ? 'badge--phys' : 'badge--ideal'}`} title={f === 'physical' ? 'Simulated as real rigid bodies and contacts' : 'Idealised element (not a physically complete model)'}>{f === 'physical' ? 'phys' : 'ideal'}</span>;
}

// ───────────────────────── palette ─────────────────────────

export function Palette() {
  const ctx = useWorkshop((s) => s.ctx);
  const tool = useWorkshop((s) => s.tool);
  const allowedParts = ctx?.build.allowedParts ?? PART_KINDS;
  const allowedJoints = ctx?.build.allowedJoints ?? JOINT_KINDS;
  const mods = useMemo(() => (ctx ? new Set(availableModules(ctx)) : new Set<ModuleKind>(MODULE_KINDS)), [ctx]);
  const item = (info: ComponentInfo, active: boolean, allowed: boolean, onClick: () => void, glyph: string) => (
    <li key={`${info.category}:${info.id}`}>
      <button type="button" className={`palette__item${active ? ' is-active' : ''}`} aria-pressed={active} disabled={!allowed} onClick={onClick}
        title={`${info.description}${allowed ? '' : ' — not allowed by this challenge'}`}>
        <span className="palette__glyph" aria-hidden="true">{glyph}</span>
        <span className="palette__label">{info.label}</span>
        <FidelityBadge f={info.fidelity} />
      </button>
    </li>
  );
  const PG: Record<PartKind, string> = { beam: '━', plate: '▬', wheel: '◯', gear: '✺', cam: '◔', weight: '●', polygon: '⬠' };
  const JG: Record<string, string> = { revolute: '⊙', prismatic: '⇿', weld: '▪', spring: '⌇', distance: '┄' };
  return (
    <div className="palette">
      <Group title="Parts">
        <ul className="palette__list">
          {PART_KINDS.map((k) => item(COMPONENT_LIBRARY.parts[k], tool.t === 'part' && tool.kind === k, allowedParts.includes(k), () => useWorkshop.getState().setTool({ t: 'part', kind: k }), PG[k]))}
        </ul>
      </Group>
      <Group title="Joints (click two attachment points)">
        <ul className="palette__list">
          {JOINT_KINDS.map((k) => item(COMPONENT_LIBRARY.joints[k], tool.t === 'joint' && tool.kind === k, allowedJoints.includes(k), () => useWorkshop.getState().setTool({ t: 'joint', kind: k }), JG[k]))}
        </ul>
      </Group>
      <Group title="Modules" open={false}>
        <ul className="palette__list">
          {MODULE_KINDS.map((k) => item(COMPONENT_LIBRARY.modules[k], tool.t === 'module' && tool.kind === k, !!ctx && mods.has(k), () => useWorkshop.getState().setTool({ t: 'module', kind: k }), '⚙'))}
        </ul>
      </Group>
      <p className="field__hint">Sensors and controllers are added from the inspector of a part or a joint.</p>
    </div>
  );
}

// ───────────────────────── inspector ─────────────────────────

export function WsInspector() {
  const g = useWorkshop((s) => s.history.present);
  const ctx = useWorkshop((s) => s.ctx);
  const selection = useWorkshop((s) => s.selection);
  const st = useWorkshop.getState;
  const parts = selection.filter((s) => s.kind === 'part');
  if (selection.length === 0) return <MachineOverview g={g} />;
  if (selection.length > 1) {
    return (
      <div className="einspector">
        <header className="einspector__head"><span className="badge">{selection.length} selected</span></header>
        <div className="ebar">
          <button type="button" className="btn btn--sm" disabled={!parts.length} onClick={() => st().duplicateSelection()}>Duplicate</button>
          <button type="button" className="btn btn--sm" disabled={!parts.length} onClick={() => st().mirrorSelection()}>Mirror ↔</button>
          <button type="button" className="btn btn--sm btn--danger" onClick={() => st().deleteSelection()}><Icon name="trash" />Delete</button>
        </div>
        {parts.length > 1 && <>
          <span className="efield__label">Align</span>
          <div className="ebar">
            {(['left', 'center', 'right', 'top', 'middle', 'bottom'] as const).map((m) => <button key={m} type="button" className="btn btn--sm" onClick={() => st().align(m)}>{m}</button>)}
          </div>
          <span className="efield__label">Distribute</span>
          <div className="ebar">
            <button type="button" className="btn btn--sm" disabled={parts.length < 3} onClick={() => st().distribute('x')}>horizontally</button>
            <button type="button" className="btn btn--sm" disabled={parts.length < 3} onClick={() => st().distribute('y')}>vertically</button>
          </div>
        </>}
      </div>
    );
  }
  const s = selection[0];
  return (
    <div className="einspector">
      {s.kind === 'part' && <PartInspector g={g} ctx={ctx} id={s.id} />}
      {s.kind === 'joint' && <JointInspector g={g} ctx={ctx} id={s.id} />}
      {s.kind === 'sensor' && <SensorInspector g={g} id={s.id} />}
      {s.kind === 'controller' && <ControllerInspector g={g} id={s.id} />}
      {s.kind === 'gear' && <GearInspector g={g} id={s.id} />}
      <div className="ebar">
        {s.kind === 'part' && <button type="button" className="btn btn--sm" onClick={() => st().duplicateSelection()}>Duplicate <kbd>Ctrl D</kbd></button>}
        {s.kind === 'part' && <button type="button" className="btn btn--sm" onClick={() => st().mirrorSelection()}>Mirror</button>}
        <button type="button" className="btn btn--sm btn--danger" onClick={() => st().deleteSelection()}><Icon name="trash" />Delete</button>
      </div>
    </div>
  );
}

function MachineOverview({ g }: { g: Genome }) {
  const sel = (s: WsSel) => useWorkshop.getState().select([s]);
  return (
    <div className="einspector">
      <Text label="Invention name" value={g.name ?? ''} maxLength={120} onChange={(name) => commit((x) => ({ ...x, name }), 'name')} />
      <p className="muted">Pick a part from the palette and click the canvas to place it; join parts with a joint tool by clicking two attachment points. Select something to edit it.</p>
      <dl className="kv">
        <div><dt>Parts</dt><dd>{g.parts.length}</dd></div><div><dt>Joints</dt><dd>{g.joints.length}</dd></div>
        <div><dt>Motors</dt><dd>{motorCount(g)}</dd></div><div><dt>Mass</dt><dd>{genomeMass(g).toFixed(1)}<small>kg</small></dd></div>
      </dl>
      {(g.parts.length > 0 || g.joints.length > 0) && (
        <ul className="outline" aria-label="Machine outline">
          {g.parts.map((c) => <li key={c.id}><button type="button" onClick={() => sel({ kind: 'part', id: c.id })}><span className="outline__dot outline__dot--object" /><span className="outline__label">{c.id}</span><span className="outline__detail">{c.kind}</span></button></li>)}
          {g.joints.map((c) => <li key={c.id}><button type="button" onClick={() => sel({ kind: 'joint', id: c.id })}><span className="outline__dot outline__dot--joint" /><span className="outline__label">{c.id}</span><span className="outline__detail">{c.kind} · {refLabel(c.a)} ↔ {refLabel(c.b)}</span></button></li>)}
          {g.controllers.map((c) => <li key={c.id}><button type="button" onClick={() => sel({ kind: 'controller', id: c.id })}><span className="outline__dot outline__dot--mount" /><span className="outline__label">controller {c.id}</span><span className="outline__detail">{c.kind}</span></button></li>)}
          {g.sensors.map((c) => <li key={c.id}><button type="button" onClick={() => sel({ kind: 'sensor', id: c.id })}><span className="outline__dot outline__dot--region" /><span className="outline__label">sensor {c.id}</span><span className="outline__detail">{c.kind}</span></button></li>)}
          {g.gears.map((c) => <li key={c.id}><button type="button" onClick={() => sel({ kind: 'gear', id: c.id })}><span className="outline__dot outline__dot--joint" /><span className="outline__label">gear {c.id}</span><span className="outline__detail">{c.jointA}↔{c.jointB}</span></button></li>)}
        </ul>
      )}
    </div>
  );
}

function PartInspector({ g, ctx, id }: { g: Genome; ctx: GenomeContext | null; id: string }) {
  const p = g.parts.find((x) => x.id === id);
  if (!p) return null;
  const info = COMPONENT_LIBRARY.parts[p.kind];
  const k = (n: string) => `part:${id}:${n}`;
  const joints = g.joints.filter((j) => (isPart(j.a) && j.a.part === id) || (isPart(j.b) && j.b.part === id));
  const allowedParts = ctx?.build.allowedParts ?? PART_KINDS;
  return (
    <>
      <header className="einspector__head"><span className="badge">part</span><strong>{p.id}</strong><FidelityBadge f={info.fidelity} /></header>
      <Select label="Kind" value={p.kind} options={PART_KINDS.map((x) => ({ value: x, label: `${x}${allowedParts.includes(x) ? '' : ' (not allowed)'}` }))}
        onChange={(kind) => commit((x) => ({ ...x, parts: x.parts.map((q) => (q.id === id ? swapPartKind(q, kind) : q)) }))} />
      <div className="evec evec--3">
        <Num compact label="x" unit="m" step={0.01} value={p.x} onChange={(v) => commit((x) => updatePart(x, id, (q) => ({ ...q, x: v })), k('x'))} />
        <Num compact label="y" unit="m" step={0.01} value={p.y} onChange={(v) => commit((x) => updatePart(x, id, (q) => ({ ...q, y: v })), k('y'))} />
        <Num compact label="angle" unit="°" step={1} value={round(deg(p.angle), 2)} onChange={(v) => commit((x) => updatePart(x, id, (q) => ({ ...q, angle: round(rad(v), 5) })), k('a'))} />
      </div>
      <div className="egrid">
        {info.params.map((d) => (
          <Num key={d.name} label={d.label} unit={d.unit} min={d.min} max={d.max} step={d.step}
            value={paramValue(p, d.name)} onChange={(v) => commit((x) => setPartParam(x, id, d.name, v), k(d.name))} />
        ))}
      </div>
      {joints.length > 0 && <div><span className="efield__label">Joints</span>
        <ul className="outline">{joints.map((j) => <li key={j.id}><button type="button" onClick={() => useWorkshop.getState().select([{ kind: 'joint', id: j.id }])}><span className="outline__dot outline__dot--joint" /><span className="outline__label">{j.id} · {j.kind}</span><span className="outline__detail">{refLabel(j.a)} ↔ {refLabel(j.b)}</span></button></li>)}</ul>
      </div>}
      {ctx?.build.allowSensors !== false && <AddSensor target={id} kinds={['contact', 'distance', 'tilt', 'speed']} />}
    </>
  );
}

function paramValue(p: PartGene, name: string): number | undefined {
  if (name === 'vertices' && p.kind === 'polygon') return p.vertices.length;
  const v = (p as unknown as Record<string, unknown>)[name];
  return typeof v === 'number' ? v : undefined;
}

function AddSensor({ target, kinds }: { target: string; kinds: SensorKind[] }) {
  return (
    <div className="ebar">
      <select className="select select--sm" aria-label="Add sensor" value="" onChange={(e) => {
        const kind = e.target.value as SensorKind; if (!kind) return;
        const r = addSensor(useWorkshop.getState().history.present, kind, target);
        commit(() => r.genome); useWorkshop.getState().select([{ kind: 'sensor', id: r.id }]);
      }}>
        <option value="">+ sensor…</option>
        {kinds.map((k) => <option key={k} value={k}>{COMPONENT_LIBRARY.sensors[k].label}</option>)}
      </select>
    </div>
  );
}

function JointInspector({ g, ctx, id }: { g: Genome; ctx: GenomeContext | null; id: string }) {
  const j = g.joints.find((x) => x.id === id);
  if (!j) return null;
  const k = (n: string) => `joint:${id}:${n}`;
  const up = (fn: (j: JointGene) => JointGene, n: string) => commit((x) => updateJoint(x, id, fn), k(n));
  const lim = ctx ? effectiveLimits(ctx) : null;
  const motorised = j.kind === 'revolute' || j.kind === 'prismatic';
  const motor = motorised ? j.motor ?? null : null;
  const revolutes = g.joints.filter((x) => x.kind === 'revolute' && x.id !== id);
  return (
    <>
      <header className="einspector__head"><span className="badge">joint</span><strong>{j.id}</strong><span className="faint">{j.kind}</span><FidelityBadge f={COMPONENT_LIBRARY.joints[j.kind].fidelity} /></header>
      <p className="field__hint">{refLabel(j.a)} ↔ {refLabel(j.b)} · drag the end handles on the canvas to re-attach.</p>
      <VecField label={`Anchor A (${refLabel(j.a)} local)`} value={j.anchorA} onChange={(anchorA) => up((x) => ({ ...x, anchorA }), 'aa')} />
      <VecField label={`Anchor B (${refLabel(j.b)} local)`} value={j.anchorB} onChange={(anchorB) => up((x) => ({ ...x, anchorB }), 'ab')} />
      {j.kind === 'revolute' && <>
        <Check label="Angle limits" checked={!!j.limits} onChange={(on) => up((x) => ({ ...x, limits: on ? [-Math.PI / 4, Math.PI / 4] : null } as JointGene), 'lim')} />
        {j.limits && <div className="egrid">
          <Num label="lower" unit="°" value={round(deg(j.limits[0]), 1)} onChange={(v) => up((x) => ({ ...x, limits: [rad(v), (x as typeof j).limits?.[1] ?? 0] } as JointGene), 'lo')} />
          <Num label="upper" unit="°" value={round(deg(j.limits[1]), 1)} onChange={(v) => up((x) => ({ ...x, limits: [(x as typeof j).limits?.[0] ?? 0, rad(v)] } as JointGene), 'hi')} />
        </div>}
        <div className="egrid">
          <Num label="torsion stiffness" min={0} value={j.stiffness ?? 0} onChange={(v) => up((x) => ({ ...x, stiffness: v } as JointGene), 'st')} />
          <Num label="damping" min={0} value={j.damping ?? 0} onChange={(v) => up((x) => ({ ...x, damping: v } as JointGene), 'dm')} />
        </div>
      </>}
      {j.kind === 'prismatic' && <>
        <VecField label="Axis (part A frame)" unit="" value={j.axis} onChange={(axis) => up((x) => ({ ...x, axis } as JointGene), 'axis')} />
        <div className="egrid">
          <Num label="lower" unit="m" value={j.limits[0]} onChange={(v) => up((x) => ({ ...x, limits: [v, (x as typeof j).limits[1]] } as JointGene), 'lo')} />
          <Num label="upper" unit="m" value={j.limits[1]} onChange={(v) => up((x) => ({ ...x, limits: [(x as typeof j).limits[0], v] } as JointGene), 'hi')} />
        </div>
      </>}
      {j.kind === 'spring' && <div className="egrid">
        <Num label="rest length" unit="m" min={0} value={j.restLength} onChange={(v) => up((x) => ({ ...x, restLength: v } as JointGene), 'rl')} />
        <Num label="stiffness" unit="N/m" min={0} max={lim?.maxSpringStiffness} value={j.stiffness} onChange={(v) => up((x) => ({ ...x, stiffness: v } as JointGene), 'st')} />
        <Num label="damping" unit="N·s/m" min={0} max={GENOME_LIMITS.maxSpringDamping} value={j.damping} onChange={(v) => up((x) => ({ ...x, damping: v } as JointGene), 'dm')} />
      </div>}
      {j.kind === 'distance' && <div className="egrid">
        <Num label="length" unit="m" min={0} value={j.length} onChange={(v) => up((x) => ({ ...x, length: v } as JointGene), 'len')} />
        <Check label="rope (slack allowed)" checked={!!j.rope} onChange={(rope) => up((x) => ({ ...x, rope } as JointGene), 'rope')} />
      </div>}
      {motorised && (
        <Group title="Motor">
          {ctx && !ctx.build.allowMotors && <p className="notice notice--warn">This challenge does not allow motors.</p>}
          <Check label="Motorised" checked={!!motor} onChange={(on) => commit((x) => setMotor(x, id, on, { maxTorque: Math.min(50, lim?.maxTorque ?? 50), maxSpeed: Math.min(5, lim?.maxSpeed ?? 5) }))} />
          {motor && <>
            <div className="egrid">
              <Select label="Mode" value={motor.mode} options={['velocity', 'position'] as const} onChange={(mode) => up((x) => ({ ...x, motor: { ...motor, mode } } as JointGene), 'mm')} />
              <Num label="max torque" unit={j.kind === 'prismatic' ? 'N' : 'N·m'} min={0} max={lim?.maxTorque} value={motor.maxTorque} onChange={(v) => up((x) => ({ ...x, motor: { ...motor, maxTorque: v } } as JointGene), 'mt')} />
              <Num label="max speed" unit={j.kind === 'prismatic' ? 'm/s' : 'rad/s'} min={0} max={lim?.maxSpeed} value={motor.maxSpeed} onChange={(v) => up((x) => ({ ...x, motor: { ...motor, maxSpeed: v } } as JointGene), 'ms')} />
            </div>
            <div className="ebar">
              <Select label="Controller" value={motor.controller} options={g.controllers.map((c) => ({ value: c.id, label: `${c.id} · ${c.kind}` }))} onChange={(controller) => up((x) => ({ ...x, motor: { ...motor, controller } } as JointGene), 'mc')} />
              <button type="button" className="btn btn--sm" onClick={() => useWorkshop.getState().select([{ kind: 'controller', id: motor.controller }])}>Edit controller</button>
              <select className="select select--sm" aria-label="New controller" value="" onChange={(e) => {
                const kind = e.target.value as ControllerKind; if (!kind) return;
                const r = addController(useWorkshop.getState().history.present, kind);
                commit(() => updateJoint(r.genome, id, (x) => ({ ...x, motor: { ...motor, controller: r.id } } as JointGene)));
              }}>
                <option value="">+ new controller…</option>
                {(ctx?.build.allowedControllers ?? CONTROLLER_KINDS).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </>}
        </Group>
      )}
      {j.kind === 'revolute' && (ctx?.build.allowGears ?? true) && revolutes.length > 0 && (
        <div className="ebar">
          <select className="select select--sm" aria-label="Couple with a gear" value="" onChange={(e) => {
            if (!e.target.value) return;
            const r = addGear(useWorkshop.getState().history.present, id, e.target.value, -1);
            if (r) { commit(() => r.genome); useWorkshop.getState().select([{ kind: 'gear', id: r.id }]); }
          }}>
            <option value="">+ gear-couple with…</option>
            {revolutes.map((x) => <option key={x.id} value={x.id}>{x.id}</option>)}
          </select>
        </div>
      )}
      {(ctx?.build.allowSensors ?? true) && <AddSensor target={id} kinds={['jointAngle']} />}
      <Num label="Break force" unit="N" min={0} value={j.breakForce ?? undefined} onChange={(v) => up((x) => ({ ...x, breakForce: v > 0 ? v : null }), 'bf')} hint="Empty / 0 = unbreakable." />
      <Select label="Kind" value={j.kind} options={JOINT_KINDS} hint="Changing the kind keeps the endpoints."
        onChange={(kind) => commit((x) => updateJoint(x, id, (q) => convertJoint(q, kind)))} />
    </>
  );
}

function convertJoint(j: JointGene, kind: JointGene['kind']): JointGene {
  const base = { id: j.id, a: j.a, b: j.b, anchorA: j.anchorA, anchorB: j.anchorB, ...(j.breakForce ? { breakForce: j.breakForce } : {}) };
  switch (kind) {
    case 'revolute': return { ...base, kind, limits: null, motor: j.kind === 'prismatic' ? j.motor ?? null : null };
    case 'prismatic': return { ...base, kind, axis: { x: 1, y: 0 }, limits: [-0.2, 0.2], motor: j.kind === 'revolute' ? j.motor ?? null : null };
    case 'weld': return { ...base, kind };
    case 'spring': return { ...base, kind, restLength: 0.3, stiffness: 2000, damping: 50 };
    case 'distance': return { ...base, kind, length: 0.3 };
  }
}

function SensorInspector({ g, id }: { g: Genome; id: string }) {
  const s = g.sensors.find((x) => x.id === id);
  if (!s) return null;
  const up = (fn: (x: typeof s) => typeof s, n: string) => commit((x) => updateSensor(x, id, fn as never), `sensor:${id}:${n}`);
  return (
    <>
      <header className="einspector__head"><span className="badge badge--ideal">sensor</span><strong>{s.id}</strong><span className="faint">{s.kind}</span></header>
      <p className="field__hint">{COMPONENT_LIBRARY.sensors[s.kind].description}</p>
      {'part' in s && <Select label="Part" value={s.part} options={g.parts.map((p) => p.id)} onChange={(part) => up((x) => ({ ...x, part } as typeof s), 'p')} />}
      {s.kind === 'jointAngle' && <Select label="Joint" value={s.joint} options={g.joints.map((j) => j.id)} onChange={(joint) => up((x) => ({ ...x, joint } as typeof s), 'j')} />}
      {s.kind === 'distance' && <>
        <VecField label="Ray origin (part local)" value={s.origin} onChange={(origin) => up((x) => ({ ...x, origin } as typeof s), 'o')} />
        <div className="egrid">
          <Num label="direction" unit="°" value={round(deg(s.direction), 1)} onChange={(v) => up((x) => ({ ...x, direction: rad(v) } as typeof s), 'd')} />
          <Num label="range" unit="m" min={0.05} value={s.range} onChange={(range) => up((x) => ({ ...x, range } as typeof s), 'r')} />
        </div>
      </>}
    </>
  );
}

function ControllerInspector({ g, id }: { g: Genome; id: string }) {
  const c = g.controllers.find((x) => x.id === id);
  if (!c) return null;
  const up = (fn: (x: ControllerGene) => ControllerGene, n: string) => commit((x) => updateController(x, id, fn), `ctrl:${id}:${n}`);
  const users = g.joints.filter((j) => (j.kind === 'revolute' || j.kind === 'prismatic') && j.motor?.controller === id).map((j) => j.id);
  const sensors = g.sensors.map((s) => ({ value: s.id, label: `${s.id} · ${s.kind}` }));
  return (
    <>
      <header className="einspector__head"><span className="badge badge--ideal">controller</span><strong>{c.id}</strong><span className="faint">{c.kind}</span></header>
      <p className="field__hint">{COMPONENT_LIBRARY.controllers[c.kind].description} Drives: {users.join(', ') || 'nothing yet'}.</p>
      {c.kind === 'constant' && <Num label="value" min={-1} max={1} value={c.value} onChange={(value) => up((x) => ({ ...x, value } as ControllerGene), 'v')} />}
      {c.kind === 'oscillator' && <div className="egrid">
        <Select label="waveform" value={c.waveform} options={['sine', 'square', 'triangle'] as const} onChange={(waveform) => up((x) => ({ ...x, waveform } as ControllerGene), 'w')} />
        <Num label="amplitude" min={0} max={1} value={c.amplitude} onChange={(amplitude) => up((x) => ({ ...x, amplitude } as ControllerGene), 'a')} />
        <Num label="frequency" unit="Hz" min={0} max={GENOME_LIMITS.maxFrequency} value={c.frequency} onChange={(frequency) => up((x) => ({ ...x, frequency } as ControllerGene), 'f')} />
        <Num label="phase" unit="rad" value={c.phase} onChange={(phase) => up((x) => ({ ...x, phase } as ControllerGene), 'p')} />
        <Num label="offset" min={-1} max={1} value={c.offset} onChange={(offset) => up((x) => ({ ...x, offset } as ControllerGene), 'o')} />
      </div>}
      {c.kind === 'neuron' && <>
        <div className="egrid">
          <Num label="bias" value={c.bias} onChange={(bias) => up((x) => ({ ...x, bias } as ControllerGene), 'b')} />
          <Num label="tau (low-pass)" unit="s" min={0} value={c.tau} onChange={(tau) => up((x) => ({ ...x, tau } as ControllerGene), 't')} />
        </div>
        {c.inputs.map((inp, i) => (
          <div key={i} className="ebar">
            <Select label={`input ${i + 1}`} value={inp.sensor} options={sensors} onChange={(sensor) => up((x) => ({ ...x, inputs: (x as typeof c).inputs.map((q, k) => (k === i ? { ...q, sensor } : q)) } as ControllerGene), `in${i}`)} />
            <Num label="weight" value={inp.weight} onChange={(weight) => up((x) => ({ ...x, inputs: (x as typeof c).inputs.map((q, k) => (k === i ? { ...q, weight } : q)) } as ControllerGene), `w${i}`)} />
            <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={`Remove input ${i + 1}`} onClick={() => up((x) => ({ ...x, inputs: (x as typeof c).inputs.filter((_, k) => k !== i) } as ControllerGene), 'rm')}><Icon name="close" /></button>
          </div>
        ))}
        <button type="button" className="btn btn--sm btn--ghost" disabled={!g.sensors.length || c.inputs.length >= GENOME_LIMITS.maxNeuronInputs}
          onClick={() => up((x) => ({ ...x, inputs: [...(x as typeof c).inputs, { sensor: g.sensors[0].id, weight: 1 }] } as ControllerGene), 'add')}>+ input</button>
      </>}
      {c.kind === 'threshold' && <div className="egrid">
        <Select label="sensor" value={c.sensor} options={sensors} onChange={(sensor) => up((x) => ({ ...x, sensor } as ControllerGene), 's')} />
        <Num label="threshold" value={c.threshold} onChange={(threshold) => up((x) => ({ ...x, threshold } as ControllerGene), 't')} />
        <Num label="hysteresis" min={0} value={c.hysteresis} onChange={(hysteresis) => up((x) => ({ ...x, hysteresis } as ControllerGene), 'h')} />
        <Num label="low" min={-1} max={1} value={c.low} onChange={(low) => up((x) => ({ ...x, low } as ControllerGene), 'l')} />
        <Num label="high" min={-1} max={1} value={c.high} onChange={(high) => up((x) => ({ ...x, high } as ControllerGene), 'hi')} />
      </div>}
      {c.kind === 'sequence' && <>
        <Check label="loop" checked={c.loop} onChange={(loop) => up((x) => ({ ...x, loop } as ControllerGene), 'loop')} />
        {c.steps.map((s, i) => (
          <div key={i} className="ebar">
            <Num compact label={`step ${i + 1} duration`} unit="s" min={0.01} value={s.duration} onChange={(duration) => up((x) => ({ ...x, steps: (x as typeof c).steps.map((q, k) => (k === i ? { ...q, duration } : q)) } as ControllerGene), `d${i}`)} />
            <Num compact label="value" min={-1} max={1} value={s.value} onChange={(value) => up((x) => ({ ...x, steps: (x as typeof c).steps.map((q, k) => (k === i ? { ...q, value } : q)) } as ControllerGene), `v${i}`)} />
            <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={`Remove step ${i + 1}`} disabled={c.steps.length <= 1} onClick={() => up((x) => ({ ...x, steps: (x as typeof c).steps.filter((_, k) => k !== i) } as ControllerGene), 'rm')}><Icon name="close" /></button>
          </div>
        ))}
        <button type="button" className="btn btn--sm btn--ghost" disabled={c.steps.length >= GENOME_LIMITS.maxSequenceSteps} onClick={() => up((x) => ({ ...x, steps: [...(x as typeof c).steps, { duration: 0.5, value: 0 }] } as ControllerGene), 'add')}>+ step</button>
      </>}
    </>
  );
}

function GearInspector({ g, id }: { g: Genome; id: string }) {
  const c = g.gears.find((x) => x.id === id);
  if (!c) return null;
  return (
    <>
      <header className="einspector__head"><span className="badge badge--ideal">gear coupling</span><strong>{c.id}</strong></header>
      <p className="field__hint">Idealised coupling: ω({c.jointB}) = ratio × ω({c.jointA}). Negative ratio = external gears (opposite direction).</p>
      <Num label="ratio" min={-GENOME_LIMITS.maxGearRatio} max={GENOME_LIMITS.maxGearRatio} value={c.ratio} onChange={(ratio) => commit((x) => ({ ...x, gears: x.gears.map((q) => (q.id === id ? { ...q, ratio } : q)) }), `gear:${id}`)} />
    </>
  );
}

// ───────────────────────── validation & budgets ─────────────────────────

export function ValidationPanel({ onRepaired }: { onRepaired?: (ok: boolean) => void }) {
  const g = useWorkshop((s) => s.history.present);
  const ctx = useWorkshop((s) => s.ctx);
  const issues = useMemo(() => (ctx ? genomeOps.validate(g, ctx) : []), [g, ctx]);
  if (!ctx) return <p className="muted">Choose a challenge to check the design against its build rules.</p>;
  const lim = effectiveLimits(ctx);
  const errors = issues.filter((i) => i.severity === 'error');
  return (
    <div className="epanel-body">
      <div className="wbudgets">
        <Gauge label="Mass" value={genomeMass(g)} max={Number.isFinite(lim.maxMass) ? lim.maxMass : undefined} unit="kg" />
        <Gauge label="Parts" value={g.parts.length} max={lim.maxParts} digits={0} />
        <Gauge label="Joints" value={g.joints.length} max={lim.maxJoints} digits={0} />
        <Gauge label="Motors" value={motorCount(g)} max={lim.maxMotors} digits={0} />
        <Gauge label="Springs" value={springCount(g)} max={lim.maxSprings} digits={0} />
        <Gauge label="Material area" value={genomeMaterialArea(g)} max={Number.isFinite(lim.maxArea) ? lim.maxArea : undefined} unit="m²" digits={2} />
      </div>
      <div className="ebar">
        <span className={`badge ${errors.length ? 'badge--bad' : 'badge--good'}`}>{errors.length ? `${errors.length} error(s)` : 'valid'}</span>
        <span className="faint">{issues.length - errors.length} warning(s)</span>
        <span className="ed__spacer" />
        <button type="button" className="btn btn--sm" disabled={!issues.length} onClick={() => onRepaired?.(useWorkshop.getState().repair())}
          title="Clamp parameters, fix anchors, prune what breaks the rules (undoable)">One-click repair</button>
      </div>
      <IssueList issues={issues} empty="No problems: this design obeys the challenge's build rules."
        onPick={(i) => { const s = selFromIssuePath(useWorkshop.getState().history.present, i.path); if (s) useWorkshop.getState().select([s]); }} />
    </div>
  );
}
