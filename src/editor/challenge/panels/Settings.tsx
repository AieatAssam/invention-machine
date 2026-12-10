/** Brief, Environment, Build rules and Simulation panels of the challenge editor. */
import { useState } from 'react';
import type { ChallengeSpec, EventSpec, MaterialSpec, VariationSpec } from '@/core';
import { CHALLENGE_CATEGORIES, CHALLENGE_LIMITS, CONTROLLER_KINDS, JOINT_KINDS, PART_KINDS } from '@/core';
import { DEFAULT_BUILD_LIMITS, STANDARD_MATERIALS, parseSpecPath } from '@/challenge';
import { Check, Group, Icon, Num, Select, Text, VecField } from '../../shared/ui';
import { useEditor } from '../store';
import type { Sel } from '../entities';
import { round } from '../../shared/geom';

const commit = (fn: (s: ChallengeSpec) => ChallengeSpec, k?: string) => useEditor.getState().commit(fn, k);

// ───────────────────────── Brief ─────────────────────────

export function BriefPanel() {
  const spec = useEditor((s) => s.history.present);
  const up = <K extends keyof ChallengeSpec>(k: K, v: ChallengeSpec[K]) => commit((s) => ({ ...s, [k]: v }), `meta:${String(k)}`);
  return (
    <div className="epanel-body">
      <Text label="Title" value={spec.title} maxLength={200} onChange={(v) => up('title', v)} />
      <div className="egrid">
        <Text label="Id" value={spec.id} maxLength={64} invalid={!/^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/.test(spec.id)} hint="Unique; letters, digits, _ and -."
          onChange={(v) => up('id', v.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64))} />
        <Select label="Category" value={spec.category} options={CHALLENGE_CATEGORIES} onChange={(v) => up('category', v)} />
      </div>
      <Text label="Summary (one line)" value={spec.summary} maxLength={300} onChange={(v) => up('summary', v)} />
      <Text label="Description / brief" multiline value={spec.description} maxLength={CHALLENGE_LIMITS.maxStringLength} onChange={(v) => up('description', v)} hint="Shown to players: what to build, how it is scored, tips." />
      <div className="egrid">
        <Num label="Difficulty" step={1} min={1} max={5} value={spec.difficulty} onChange={(v) => up('difficulty', Math.round(v))} />
        <Text label="Tags (comma separated)" value={spec.tags.join(', ')} onChange={(v) => up('tags', v.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 16))} />
      </div>
      <div className="egrid">
        <Text label="Author" value={spec.author ?? ''} maxLength={200} onChange={(v) => commit((s) => { const { author: _a, ...r } = s; void _a; return v ? { ...r, author: v } : r; }, 'meta:author')} />
        <Text label="License" value={spec.license ?? ''} maxLength={100} placeholder="e.g. CC-BY-4.0" onChange={(v) => commit((s) => { const { license: _l, ...r } = s; void _l; return v ? { ...r, license: v } : r; }, 'meta:license')} />
      </div>
      <Group title="Visual" open={false}>
        <Text label="Scene description (alt text)" multiline value={spec.visual.description} maxLength={1000} onChange={(v) => commit((s) => ({ ...s, visual: { ...s.visual, description: v } }), 'vis:d')} />
        <div className="efield"><label className="efield__label" htmlFor="accent">Accent colour</label>
          <input id="accent" type="color" className="ecolor" value={spec.visual.accent ?? '#3fd0e0'} onChange={(e) => commit((s) => ({ ...s, visual: { ...s.visual, accent: e.target.value } }), 'vis:a')} /></div>
        <Check label="Custom camera" checked={!!spec.visual.camera} onChange={(on) => commit((s) => { const { camera: _c, ...v } = s.visual; void _c; return { ...s, visual: on ? { ...v, camera: { center: { x: s.build.spawn.x + 4, y: s.build.spawn.y + 1 }, width: 16 } } : v }; })} />
        {spec.visual.camera && <>
          <VecField label="Camera centre" value={spec.visual.camera.center} onChange={(center) => commit((s) => ({ ...s, visual: { ...s.visual, camera: { ...s.visual.camera!, center } } }), 'cam:c')} />
          <Num label="Camera width" unit="m" min={1} value={spec.visual.camera.width} onChange={(width) => commit((s) => ({ ...s, visual: { ...s.visual, camera: { ...s.visual.camera!, width } } }), 'cam:w')} />
        </>}
      </Group>
      <Group title="Reference notes" open={false}>
        <Text label="Notes for solvers / reviewers" multiline value={spec.reference?.notes ?? ''} maxLength={CHALLENGE_LIMITS.maxStringLength}
          onChange={(notes) => commit((s) => ({ ...s, reference: { ...s.reference, notes } }), 'ref:n')} />
        <div className="egrid">
          <Num label="Baseline fitness" value={spec.reference?.baselineFitness} onChange={(baselineFitness) => commit((s) => ({ ...s, reference: { ...s.reference, baselineFitness } }), 'ref:b')} />
          <Num label="Target fitness" value={spec.reference?.targetFitness} onChange={(targetFitness) => commit((s) => ({ ...s, reference: { ...s.reference, targetFitness } }), 'ref:t')} />
        </div>
      </Group>
    </div>
  );
}

// ───────────────────────── Environment ─────────────────────────

const GRAVITY_PRESETS: { id: string; label: string; g: number }[] = [
  { id: 'earth', label: 'Earth', g: -9.81 }, { id: 'moon', label: 'Moon', g: -1.62 }, { id: 'mars', label: 'Mars', g: -3.71 },
  { id: 'high', label: 'High-g', g: -19.6 }, { id: 'zero', label: 'Zero-g', g: 0 },
];

export function EnvironmentPanel() {
  const spec = useEditor((s) => s.history.present);
  const w = spec.world;
  const upW = (fn: (w: ChallengeSpec['world']) => ChallengeSpec['world'], k: string) => commit((s) => ({ ...s, world: fn(s.world) }), `world:${k}`);
  const preset = GRAVITY_PRESETS.find((p) => w.gravity.x === 0 && Math.abs(w.gravity.y - p.g) < 1e-6)?.id;
  return (
    <div className="epanel-body">
      <Group title="World bounds">
        <p className="field__hint">Anything leaving these bounds is removed / counts as “left the world”. Max extent {CHALLENGE_LIMITS.maxWorldExtent} m.</p>
        <VecField label="min" value={w.bounds.min} onChange={(min) => upW((x) => ({ ...x, bounds: { ...x.bounds, min } }), 'bmin')} />
        <VecField label="max" value={w.bounds.max} onChange={(max) => upW((x) => ({ ...x, bounds: { ...x.bounds, max } }), 'bmax')} />
      </Group>
      <Group title="Gravity & air">
        <div className="seg" role="group" aria-label="Gravity presets">
          {GRAVITY_PRESETS.map((p) => (
            <button key={p.id} type="button" className={`seg__btn${preset === p.id ? ' is-active' : ''}`} aria-pressed={preset === p.id}
              onClick={() => upW((x) => ({ ...x, gravity: { x: 0, y: p.g } }), 'g')}>{p.label}<span className="faint"> {Math.abs(p.g)}</span></button>
          ))}
        </div>
        <VecField label="Gravity" unit="m/s²" value={w.gravity} onChange={(gravity) => upW((x) => ({ ...x, gravity }), 'g')} />
        <Num label="Air drag" min={0} max={10} value={w.airDrag ?? 0} onChange={(airDrag) => upW((x) => ({ ...x, airDrag }), 'drag')} hint="Linear damping applied to every body (0 = vacuum)." />
        <VecField label="Wind" unit="m/s" value={w.wind ?? { x: 0, y: 0 }} onChange={(wind) => upW((x) => { const { wind: _w, ...r } = x; void _w; return wind.x || wind.y ? { ...r, wind } : r; }, 'wind')} />
      </Group>
      <MaterialsEditor spec={spec} />
    </div>
  );
}

function MaterialsEditor({ spec }: { spec: ChallengeSpec }) {
  const [newName, setNewName] = useState('');
  const used = new Set<string>([...spec.terrain.map((t) => t.material), ...spec.objects.map((o) => o.material)]);
  const setMat = (name: string, m: MaterialSpec | null) => commit((s) => { const materials = { ...s.materials }; if (m) materials[name] = m; else delete materials[name]; return { ...s, materials }; }, `mat:${name}`);
  const valid = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/.test(newName) && !spec.materials[newName];
  const missingStd = Object.keys(STANDARD_MATERIALS).filter((n) => !spec.materials[n]);
  return (
    <Group title={`Materials (${Object.keys(spec.materials).length})`}>
      <table className="table mattable">
        <thead><tr><th scope="col">Name</th><th scope="col">Friction</th><th scope="col">Bounce</th><th scope="col">Density <span className="faint">kg/m²</span></th><th scope="col"><span className="sr-only">Colour</span></th><th /></tr></thead>
        <tbody>
          {Object.entries(spec.materials).map(([name, m]) => (
            <tr key={name}>
              <th scope="row"><span className="mono">{name}</span>{used.has(name) && <span className="faint"> ·used</span>}</th>
              <td><Num compact label={<span className="sr-only">{name} friction</span>} min={0} max={10} value={m.friction} onChange={(friction) => setMat(name, { ...m, friction })} /></td>
              <td><Num compact label={<span className="sr-only">{name} restitution</span>} min={0} max={1} value={m.restitution} onChange={(restitution) => setMat(name, { ...m, restitution })} /></td>
              <td><Num compact label={<span className="sr-only">{name} density</span>} min={0.01} step={1} value={m.density} onChange={(density) => setMat(name, { ...m, density })} /></td>
              <td><input type="color" className="ecolor" aria-label={`${name} colour`} value={m.color ?? '#888888'} onChange={(e) => setMat(name, { ...m, color: e.target.value })} /></td>
              <td><button type="button" className="btn btn--icon btn--ghost btn--sm" disabled={used.has(name)} title={used.has(name) ? 'In use' : 'Delete'} aria-label={`Delete material ${name}`} onClick={() => setMat(name, null)}><Icon name="trash" /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ebar">
        <input className="input input--sm" aria-label="New material name" placeholder="new material" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button type="button" className="btn btn--sm" disabled={!valid} onClick={() => { setMat(newName, { friction: 0.6, restitution: 0.1, density: 800, color: '#8a8f99' }); setNewName(''); }}>Add</button>
        {missingStd.length > 0 && <select className="select select--sm" aria-label="Add standard material" value="" onChange={(e) => e.target.value && setMat(e.target.value, { ...STANDARD_MATERIALS[e.target.value] })}>
          <option value="">+ standard…</option>{missingStd.map((n) => <option key={n}>{n}</option>)}
        </select>}
      </div>
    </Group>
  );
}

// ───────────────────────── Build rules ─────────────────────────

type Limits = ChallengeSpec['build']['limits'];
const LIMIT_FIELDS: { k: keyof Limits; label: string; unit?: string; int?: boolean; optional?: boolean; min?: number }[] = [
  { k: 'maxParts', label: 'Max parts', int: true, min: 1 },
  { k: 'maxJoints', label: 'Max joints', int: true, min: 0 },
  { k: 'maxMass', label: 'Max mass', unit: 'kg', min: 0.01 },
  { k: 'minMass', label: 'Min mass', unit: 'kg', optional: true, min: 0 },
  { k: 'maxMotors', label: 'Max motors', int: true, min: 0 },
  { k: 'maxMotorTorque', label: 'Max motor torque', unit: 'N·m', min: 0 },
  { k: 'maxMotorSpeed', label: 'Max motor speed', unit: 'rad/s', min: 0 },
  { k: 'maxPower', label: 'Max power', unit: 'W', optional: true, min: 0 },
  { k: 'energyBudget', label: 'Energy budget', unit: 'J', optional: true, min: 0 },
  { k: 'maxSprings', label: 'Max springs', int: true, optional: true, min: 0 },
  { k: 'maxSpringStiffness', label: 'Max spring stiffness', optional: true, min: 0 },
  { k: 'maxMaterialArea', label: 'Max material area', unit: 'm²', optional: true, min: 0 },
];

export function BuildPanel() {
  const spec = useEditor((s) => s.history.present);
  const b = spec.build;
  const upB = (fn: (b: ChallengeSpec['build']) => ChallengeSpec['build'], k: string) => commit((s) => ({ ...s, build: fn(s.build) }), `build:${k}`);
  const toggle = <T extends string>(list: readonly T[], all: readonly T[], item: T, on: boolean): T[] => all.filter((x) => (x === item ? on : list.includes(x)));
  const setLimit = (k: keyof Limits, v: number | undefined) => upB((x) => { const limits = { ...x.limits } as Record<string, unknown>; if (v === undefined) delete limits[k]; else limits[k] = v; return { ...x, limits: limits as Limits }; }, `lim:${k}`);
  return (
    <div className="epanel-body">
      <Group title="Allowed components">
        <fieldset className="echips"><legend className="efield__label">Parts</legend>
          {PART_KINDS.map((k) => <Check key={k} label={k} checked={b.allowedParts.includes(k)} onChange={(on) => upB((x) => ({ ...x, allowedParts: toggle(x.allowedParts, PART_KINDS, k, on) }), 'parts')} />)}
        </fieldset>
        <fieldset className="echips"><legend className="efield__label">Joints</legend>
          {JOINT_KINDS.map((k) => <Check key={k} label={k} checked={b.allowedJoints.includes(k)} onChange={(on) => upB((x) => ({ ...x, allowedJoints: toggle(x.allowedJoints, JOINT_KINDS, k, on) }), 'joints')} />)}
        </fieldset>
        <fieldset className="echips"><legend className="efield__label">Controllers</legend>
          {CONTROLLER_KINDS.map((k) => <Check key={k} label={k} checked={b.allowedControllers.includes(k)} onChange={(on) => upB((x) => ({ ...x, allowedControllers: toggle(x.allowedControllers, CONTROLLER_KINDS, k, on) }), 'ctrl')} />)}
        </fieldset>
        <div className="echips">
          <Check label="Motors" checked={b.allowMotors} onChange={(allowMotors) => upB((x) => ({ ...x, allowMotors }), 'm')} />
          <Check label="Sensors" checked={b.allowSensors} onChange={(allowSensors) => upB((x) => ({ ...x, allowSensors }), 's')} />
          <Check label="Gears" checked={b.allowGears} onChange={(allowGears) => upB((x) => ({ ...x, allowGears }), 'g')} />
          <Check label="Spring preload" checked={!!b.limits.allowPreload} onChange={(on) => upB((x) => { const { allowPreload: _p, ...l } = x.limits; void _p; return { ...x, limits: on ? { ...l, allowPreload: true } : l }; }, 'pre')} />
        </div>
      </Group>
      <Group title="Limits">
        <div className="egrid egrid--limits">
          {LIMIT_FIELDS.map((f) => {
            const v = b.limits[f.k] as number | undefined;
            return (
              <div key={f.k} className="elimit">
                {f.optional && <input type="checkbox" aria-label={`Enable ${f.label}`} checked={v !== undefined} onChange={(e) => setLimit(f.k, e.target.checked ? (DEFAULT_BUILD_LIMITS[f.k] as number | undefined) ?? 100 : undefined)} />}
                <Num compact label={f.label} unit={f.unit} min={f.min} step={f.int ? 1 : 0.1} disabled={v === undefined} value={v} onChange={(n) => setLimit(f.k, f.int ? Math.round(n) : n)} />
              </div>
            );
          })}
        </div>
        <button type="button" className="btn btn--sm btn--ghost" onClick={() => upB((x) => ({ ...x, limits: { ...DEFAULT_BUILD_LIMITS } }), 'reset')}>Reset to defaults</button>
      </Group>
      <Group title="Spawn & envelope">
        <p className="field__hint">Also editable on the canvas: drag the spawn crosshair and the dashed envelope handles.</p>
        <div className="egrid">
          <Num label="Spawn x" unit="m" value={b.spawn.x} onChange={(x) => upB((s) => ({ ...s, spawn: { ...s.spawn, x } }), 'sx')} />
          <Num label="Spawn y" unit="m" value={b.spawn.y} onChange={(y) => upB((s) => ({ ...s, spawn: { ...s.spawn, y } }), 'sy')} />
        </div>
        <VecField label="Envelope min" value={b.envelope.min} onChange={(min) => upB((s) => ({ ...s, envelope: { ...s.envelope, min } }), 'emin')} />
        <VecField label="Envelope max" value={b.envelope.max} onChange={(max) => upB((s) => ({ ...s, envelope: { ...s.envelope, max } }), 'emax')} />
      </Group>
    </div>
  );
}

// ───────────────────────── Simulation ─────────────────────────

const EVENT_TYPES: EventSpec['type'][] = ['impulse', 'force', 'disableMotor', 'breakJoint', 'setGravity', 'setWind', 'removeObject', 'releaseObject', 'setMotion'];

function newEvent(type: EventSpec['type'], at: number, spec: ChallengeSpec): EventSpec {
  const obj = spec.objects[0]?.id ?? 'object';
  switch (type) {
    case 'impulse': return { at, type, target: 'machine', impulse: { x: 20, y: 0 } };
    case 'force': return { at, type, target: 'machine', force: { x: 50, y: 0 }, duration: 0.5 };
    case 'disableMotor': return { at, type, motor: 'random' };
    case 'breakJoint': return { at, type, joint: 'random' };
    case 'setGravity': return { at, type, gravity: { x: 0, y: -9.81 } };
    case 'setWind': return { at, type, wind: { x: 2, y: 0 } };
    case 'removeObject': return { at, type, object: obj };
    case 'releaseObject': return { at, type, object: obj };
    case 'setMotion': return { at, type, object: obj, motion: null };
  }
}

export function SimulationPanel({ selection }: { selection: Sel | null }) {
  const spec = useEditor((s) => s.history.present);
  const sim = spec.simulation;
  const upS = (fn: (s: ChallengeSpec['simulation']) => ChallengeSpec['simulation'], k: string) => commit((s) => ({ ...s, simulation: fn(s.simulation) }), `sim:${k}`);
  return (
    <div className="epanel-body">
      <Group title="Timing">
        <div className="egrid">
          <Num label="Duration" unit="s" min={0.5} max={CHALLENGE_LIMITS.maxDuration} step={0.5} value={sim.duration} onChange={(duration) => upS((x) => ({ ...x, duration }), 'dur')} />
          <Select label="Timestep" value={String(sim.timestep)} options={[{ value: String(1 / 60), label: '1/60 s' }, { value: String(1 / 120), label: '1/120 s' }, { value: String(1 / 240), label: '1/240 s' }]}
            onChange={(v) => upS((x) => ({ ...x, timestep: Number(v) }), 'dt')} />
          <Num label="Settle time" unit="s" min={0} max={5} step={0.1} value={sim.settleTime} onChange={(settleTime) => upS((x) => ({ ...x, settleTime }), 'settle')} hint="Unscored time at the start so the machine can settle." />
        </div>
      </Group>
      <EventsEditor spec={spec} />
      <VariationsEditor spec={spec} selection={selection} />
    </div>
  );
}

function EventsEditor({ spec }: { spec: ChallengeSpec }) {
  const [open, setOpen] = useState<number | null>(null);
  const dur = spec.simulation.duration;
  const setEvents = (events: EventSpec[], k = 'ev') => commit((s) => ({ ...s, events }), k);
  const upE = (i: number, e: EventSpec) => setEvents(spec.events.map((x, j) => (j === i ? e : x)), `ev:${i}`);
  return (
    <Group title={`Events (${spec.events.length}/${CHALLENGE_LIMITS.maxEvents})`} open={spec.events.length > 0}>
      <div className="timeline" role="list" aria-label="Event timeline">
        <div className="timeline__axis"><span>0 s</span><span>{round(dur / 2, 1)} s</span><span>{dur} s</span></div>
        <div className="timeline__track">
          <span className="timeline__settle" style={{ width: `${Math.min(100, (spec.simulation.settleTime / dur) * 100)}%` }} title="settle" />
          {spec.events.map((e, i) => (
            <button key={i} type="button" role="listitem" className={`timeline__ev${open === i ? ' is-active' : ''}`} style={{ left: `${Math.min(100, (e.at / dur) * 100)}%` }}
              title={`${e.type} at ${e.at}s`} aria-label={`${e.type} at ${e.at} seconds`} onClick={() => setOpen(open === i ? null : i)} />
          ))}
        </div>
      </div>
      <ul className="olist">
        {spec.events.map((e, i) => (
          <li key={i} className="olist__item">
            <div className="olist__row">
              <button type="button" className="olist__title" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                <span className="olist__label"><span className="mono">{e.at}s</span> {e.type}</span><span className="faint">{eventDetail(e)}</span>
              </button>
              <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={`Delete event ${i + 1}`} onClick={() => { setEvents(spec.events.filter((_, j) => j !== i)); setOpen(null); }}><Icon name="trash" /></button>
            </div>
            {open === i && <div className="olist__body"><EventFields spec={spec} e={e} onChange={(n) => upE(i, n)} /></div>}
          </li>
        ))}
      </ul>
      <div className="ebar">
        <select className="select select--sm" aria-label="Add event" value="" disabled={spec.events.length >= CHALLENGE_LIMITS.maxEvents}
          onChange={(ev) => { const t = ev.target.value as EventSpec['type']; if (!t) return; const events = [...spec.events, newEvent(t, round(Math.min(dur, spec.simulation.settleTime + dur / 2), 2), spec)].sort((a, b) => a.at - b.at); setEvents(events); }}>
          <option value="">+ event…</option>{EVENT_TYPES.map((t) => <option key={t}>{t}</option>)}
        </select>
      </div>
    </Group>
  );
}

function eventDetail(e: EventSpec): string {
  switch (e.type) {
    case 'impulse': return `${e.target} (${e.impulse.x}, ${e.impulse.y}) N·s`;
    case 'force': return `${e.target} (${e.force.x}, ${e.force.y}) N for ${e.duration}s`;
    case 'disableMotor': return `motor ${e.motor}`;
    case 'breakJoint': return `joint ${e.joint}`;
    case 'setGravity': return `(${e.gravity.x}, ${e.gravity.y})`;
    case 'setWind': return `(${e.wind.x}, ${e.wind.y})`;
    case 'removeObject': case 'releaseObject': return e.object;
    case 'setMotion': return `${e.object} → ${e.motion ? e.motion.type : 'stop'}`;
  }
}

function EventFields({ spec, e, onChange }: { spec: ChallengeSpec; e: EventSpec; onChange: (e: EventSpec) => void }) {
  const objects = spec.objects.map((o) => o.id);
  const targets = ['machine', ...objects.map((o) => `object:${o}`)];
  const at = <Num label="At" unit="s" min={0} max={spec.simulation.duration} value={e.at} onChange={(v) => onChange({ ...e, at: v })} />;
  switch (e.type) {
    case 'impulse': return <>{at}<Select label="Target" value={e.target} options={targets} onChange={(target) => onChange({ ...e, target })} />
      <VecField label="Impulse" unit="N·s" value={e.impulse} onChange={(impulse) => onChange({ ...e, impulse })} />
      <Num label="Direction jitter" unit="rad" min={0} value={e.jitter} onChange={(jitter) => onChange({ ...e, jitter })} /></>;
    case 'force': return <>{at}<Select label="Target" value={e.target} options={targets} onChange={(target) => onChange({ ...e, target })} />
      <VecField label="Force" unit="N" value={e.force} onChange={(force) => onChange({ ...e, force })} />
      <Num label="Duration" unit="s" min={0} value={e.duration} onChange={(duration) => onChange({ ...e, duration })} /></>;
    case 'disableMotor': return <>{at}<Text label="Motor index or “random”" value={String(e.motor)} onChange={(v) => onChange({ ...e, motor: v === 'random' ? 'random' : Math.max(0, Math.round(Number(v) || 0)) })} /></>;
    case 'breakJoint': return <>{at}<Text label="Joint index or “random”" value={String(e.joint)} onChange={(v) => onChange({ ...e, joint: v === 'random' ? 'random' : Math.max(0, Math.round(Number(v) || 0)) })} /></>;
    case 'setGravity': return <>{at}<VecField label="Gravity" unit="m/s²" value={e.gravity} onChange={(gravity) => onChange({ ...e, gravity })} /></>;
    case 'setWind': return <>{at}<VecField label="Wind" unit="m/s" value={e.wind} onChange={(wind) => onChange({ ...e, wind })} /></>;
    case 'removeObject': case 'releaseObject': return <>{at}<Select label="Object" value={e.object} options={objects} onChange={(object) => onChange({ ...e, object })} /></>;
    case 'setMotion': return <>{at}<Select label="Object" value={e.object} options={objects} onChange={(object) => onChange({ ...e, object })} />
      <p className="field__hint">Motion: {e.motion ? e.motion.type : 'stop (null)'} — edit details in the JSON tab.</p></>;
  }
}

/** All numeric leaves of an entity (or the world) in variation-path syntax. */
export function numericPaths(spec: ChallengeSpec, sel: Sel | null): { path: string; value: number }[] {
  const out: { path: string; value: number }[] = [];
  const walk = (v: unknown, path: string, depth: number) => {
    if (out.length > 80 || depth > 5) return;
    if (typeof v === 'number') { out.push({ path, value: v }); return; }
    if (Array.isArray(v)) { if (v.length <= 8) v.forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1)); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k)) walk(x, `${path}.${k}`, depth + 1);
  };
  if (!sel) {
    walk(spec.world, 'world', 0);
    for (const [n, m] of Object.entries(spec.materials)) walk(m, `materials.${n}`, 1);
  } else {
    const coll = sel.kind === 'terrain' ? 'terrain' : sel.kind === 'object' ? 'objects' : sel.kind === 'region' ? 'regions' : sel.kind === 'mount' ? 'mounts' : sel.kind === 'joint' ? 'joints' : null;
    if (coll) {
      const ent = (spec[coll] as { id: string }[]).find((x) => x.id === sel.id);
      if (ent) for (const [k, x] of Object.entries(ent)) if (k !== 'id') walk(x, `${coll}[${sel.id}].${k}`, 1);
    } else if (sel.kind === 'spawn') walk(spec.build.spawn, 'build.spawn', 1);
    else if (sel.kind === 'envelope') walk(spec.build.envelope, 'build.envelope', 1);
  }
  return out.filter((p) => !p.path.startsWith('simulation.timestep') && parseSpecPath(p.path).ok);
}

function VariationsEditor({ spec, selection }: { spec: ChallengeSpec; selection: Sel | null }) {
  const v = spec.variations;
  const [pathText, setPathText] = useState('');
  const setV = (fn: (v: ChallengeSpec['variations']) => ChallengeSpec['variations'], k = 'var') => commit((s) => ({ ...s, variations: fn(s.variations) }), k);
  const candidates = numericPaths(spec, selection);
  const add = (path: string, value: number) => {
    const span = Math.max(Math.abs(value) * 0.1, 0.05);
    const p: VariationSpec = { path, distribution: { type: 'uniform', min: round(value - span, 4), max: round(value + span, 4) } };
    setV((x) => ({ count: Math.max(x.count, 3), params: [...x.params, p] }));
  };
  const upP = (i: number, p: VariationSpec) => setV((x) => ({ ...x, params: x.params.map((q, j) => (j === i ? p : q)) }), `var:${i}`);
  const parsed = pathText ? parseSpecPath(pathText) : null;
  return (
    <Group title={`Variations (${v.params.length}/${CHALLENGE_LIMITS.maxVariationParams})`}>
      <p className="field__hint">Each candidate is evaluated on the nominal world plus <em>count</em> sampled variants, so open-loop tricks tuned to one exact world don't generalise.</p>
      <Num label="Variant count" step={1} min={0} max={CHALLENGE_LIMITS.maxVariationCount} value={v.count} onChange={(count) => setV((x) => ({ ...x, count: Math.round(count) }), 'var:count')} />
      <ul className="olist">
        {v.params.map((p, i) => (
          <li key={i} className="olist__item">
            <div className="olist__row">
              <span className="olist__label mono">{p.path}</span>
              <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={`Delete variation ${p.path}`} onClick={() => setV((x) => ({ ...x, params: x.params.filter((_, j) => j !== i) }))}><Icon name="trash" /></button>
            </div>
            <div className="olist__body olist__body--inline">
              <Select label="Distribution" value={p.distribution.type} options={['uniform', 'normal', 'choice'] as const} onChange={(t) => {
                const d = p.distribution;
                const mid = d.type === 'uniform' ? (d.min + d.max) / 2 : d.type === 'normal' ? d.mean : d.values[0] ?? 0;
                upP(i, { ...p, distribution: t === 'uniform' ? { type: 'uniform', min: mid - 0.1, max: mid + 0.1 } : t === 'normal' ? { type: 'normal', mean: mid, sd: 0.05 } : { type: 'choice', values: [mid, mid * 1.1] } });
              }} />
              {p.distribution.type === 'uniform' && <><Num compact label="min" value={p.distribution.min} onChange={(min) => upP(i, { ...p, distribution: { ...(p.distribution as { type: 'uniform'; min: number; max: number }), min } })} />
                <Num compact label="max" value={p.distribution.max} onChange={(max) => upP(i, { ...p, distribution: { ...(p.distribution as { type: 'uniform'; min: number; max: number }), max } })} /></>}
              {p.distribution.type === 'normal' && <><Num compact label="mean" value={p.distribution.mean} onChange={(mean) => upP(i, { ...p, distribution: { ...(p.distribution as { type: 'normal'; mean: number; sd: number }), mean } })} />
                <Num compact label="sd" min={0} value={p.distribution.sd} onChange={(sd) => upP(i, { ...p, distribution: { ...(p.distribution as { type: 'normal'; mean: number; sd: number }), sd } })} /></>}
              {p.distribution.type === 'choice' && <Text label="values" value={p.distribution.values.join(', ')} onChange={(t) => upP(i, { ...p, distribution: { type: 'choice', values: t.split(',').map(Number).filter(Number.isFinite).slice(0, 16) } })} />}
              <Check label="relative (× nominal)" checked={!!p.relative} onChange={(relative) => upP(i, relative ? { ...p, relative } : { path: p.path, distribution: p.distribution })} />
            </div>
          </li>
        ))}
      </ul>
      <div className="vpicker">
        <span className="efield__label">Add a parameter {selection ? <>from <strong>{selection.id}</strong></> : 'from the world'} <span className="faint">(select an entity on the canvas to vary its fields)</span></span>
        <div className="chips">
          {candidates.slice(0, 40).map((c) => (
            <button key={c.path} type="button" className="chip" disabled={v.params.length >= CHALLENGE_LIMITS.maxVariationParams || v.params.some((p) => p.path === c.path)}
              onClick={() => add(c.path, c.value)} title={`nominal ${c.value}`}>{c.path.replace(/^[a-z]+\[[^\]]+\]\./, '')}</button>
          ))}
        </div>
        <div className="ebar">
          <input className={`input input--sm input--mono${parsed && !parsed.ok ? ' is-invalid' : ''}`} aria-label="Custom variation path" placeholder="e.g. materials.ground.friction" value={pathText} onChange={(e) => setPathText(e.target.value)} />
          <button type="button" className="btn btn--sm" disabled={!parsed?.ok} onClick={() => { add(pathText, 0); setPathText(''); }}>Add path</button>
        </div>
        {parsed && !parsed.ok && <span className="field__hint is-error">{parsed.error}</span>}
      </div>
    </Group>
  );
}
