/** Property inspector for the selected canvas entity. */
import type { ChallengeSpec, JointKind, MotionSpec, ObjectSpec, RegionSpec, ShapeSpec, TerrainSpec, WorldJointSpec } from '@/core';
import { JOINT_KINDS } from '@/core';
import { STANDARD_MATERIALS } from '@/challenge';
import { deg, rad, round } from '../../shared/geom';
import { Check, CommitText, Group, Icon, Num, Select, Text, VecField } from '../../shared/ui';
import {
  deleteEntity, duplicateEntity, ensureMaterial, isValidId, listEntities, renameEntity, updateJoint, updateMount, updateObject, updateRegion, updateTerrain,
  ZERO_POSE, type Sel,
} from '../entities';
import { useEditor } from '../store';
import { useEd } from '../context';

export function Inspector() {
  const spec = useEditor((s) => s.history.present);
  const sel = useEditor((s) => s.selection);
  const { toast } = useEd();
  if (!sel) return <EmptyInspector spec={spec} />;
  const commit = useEditor.getState().commit;
  const key = (k: string) => `${sel.kind}:${sel.id}:${k}`;
  const actions = sel.kind !== 'spawn' && sel.kind !== 'envelope' && (
    <div className="ebar">
      <button type="button" className="btn btn--sm" onClick={() => { const r = duplicateEntity(spec, sel); if (r) { commit(() => r.spec); useEditor.getState().select(r.sel); } }}>Duplicate <kbd>Ctrl D</kbd></button>
      <button type="button" className="btn btn--sm btn--danger" onClick={() => { commit((s) => deleteEntity(s, sel)); useEditor.getState().select(null); toast(`Deleted ${sel.id}.`); }}><Icon name="trash" />Delete</button>
    </div>
  );
  const rename = (
    sel.kind !== 'spawn' && sel.kind !== 'envelope'
      ? <CommitText label="Id" value={sel.id} hint="Renaming updates every reference (joints, mounts, expressions)." validate={(v) => (isValidId(v) ? null : 'Letters, digits, _ and - only (max 64); not ground/machine/terrain.')}
        onCommit={(v) => { const r = renameEntity(spec, sel, v); if (!r) return false; commit(() => r); useEditor.getState().select({ ...sel, id: v }); }} />
      : null
  );
  let body: React.ReactNode = null;
  switch (sel.kind) {
    case 'spawn': {
      const sp = spec.build.spawn;
      body = (
        <>
          <p className="field__hint">Origin of the machine's build frame. Parts are placed relative to it; it must lie inside the build envelope.</p>
          <div className="egrid">
            <Num label="x" unit="m" value={sp.x} onChange={(x) => commit((s) => ({ ...s, build: { ...s.build, spawn: { ...s.build.spawn, x } } }), key('x'))} />
            <Num label="y" unit="m" value={sp.y} onChange={(y) => commit((s) => ({ ...s, build: { ...s.build, spawn: { ...s.build.spawn, y } } }), key('y'))} />
            <Num label="angle" unit="°" step={1} value={round(deg(sp.angle), 2)} onChange={(a) => commit((s) => ({ ...s, build: { ...s.build, spawn: { ...s.build.spawn, angle: round(rad(a), 5) } } }), key('a'))} />
          </div>
        </>
      );
      break;
    }
    case 'envelope': {
      const e = spec.build.envelope;
      body = (
        <>
          <p className="field__hint">Every part must start inside this world-space box. Drag its handles on the canvas.</p>
          <VecField label="min" value={e.min} onChange={(min) => commit((s) => ({ ...s, build: { ...s.build, envelope: { ...s.build.envelope, min } } }), key('min'))} />
          <VecField label="max" value={e.max} onChange={(max) => commit((s) => ({ ...s, build: { ...s.build, envelope: { ...s.build.envelope, max } } }), key('max'))} />
        </>
      );
      break;
    }
    case 'terrain': {
      const t = spec.terrain.find((x) => x.id === sel.id);
      if (!t) return null;
      const up = (fn: (t: TerrainSpec) => TerrainSpec, k: string) => commit((s) => updateTerrain(s, t.id, fn), key(k));
      const pose = t.pose ?? ZERO_POSE;
      body = (
        <>
          {rename}
          <Text label="Label" value={t.label ?? ''} onChange={(v) => up((x) => withOpt(x, 'label', v || undefined), 'label')} maxLength={200} />
          <MaterialSelect spec={spec} value={t.material} onChange={(m) => commit((s) => updateTerrain(ensureMaterial(s, m), t.id, (x) => ({ ...x, material: m })))} />
          <PoseFields pose={pose} onChange={(p) => up((x) => ({ ...x, pose: p }), 'pose')} />
          <ShapeFields shape={t.shape} terrain onChange={(sh) => up((x) => ({ ...x, shape: sh }), 'shape')} />
        </>
      );
      break;
    }
    case 'object': {
      const o = spec.objects.find((x) => x.id === sel.id);
      if (!o) return null;
      body = <ObjectFields spec={spec} o={o} k={key} />;
      body = <>{rename}{body}</>;
      break;
    }
    case 'region': {
      const r = spec.regions.find((x) => x.id === sel.id);
      if (!r) return null;
      const up = (fn: (r: RegionSpec) => RegionSpec, k: string) => commit((s) => updateRegion(s, r.id, fn), key(k));
      body = (
        <>
          {rename}
          <Text label="Label" value={r.label ?? ''} onChange={(v) => up((x) => withOpt(x, 'label', v || undefined), 'label')} maxLength={200} />
          <Select label="Role" value={r.role} options={['start', 'target', 'forbidden', 'checkpoint', 'info'] as const} onChange={(role) => up((x) => ({ ...x, role }), 'role')} />
          <Select label="Shape" value={r.shape.type} options={['box', 'circle'] as const} onChange={(t) => up((x) => ({ ...x, shape: t === 'box' ? { type: 'box', width: 2, height: 2 } : { type: 'circle', radius: 1 } }), 'shape')} />
          {r.shape.type === 'box'
            ? <div className="egrid"><Num label="width" unit="m" min={0.01} value={r.shape.width} onChange={(w) => up((x) => ({ ...x, shape: { type: 'box', width: w, height: x.shape.type === 'box' ? x.shape.height : 1 } }), 'w')} />
              <Num label="height" unit="m" min={0.01} value={r.shape.height} onChange={(h) => up((x) => ({ ...x, shape: { type: 'box', height: h, width: x.shape.type === 'box' ? x.shape.width : 1 } }), 'h')} /></div>
            : <Num label="radius" unit="m" min={0.01} value={r.shape.radius} onChange={(radius) => up((x) => ({ ...x, shape: { type: 'circle', radius } }), 'r')} />}
          <PoseFields pose={r.pose} onChange={(p) => up((x) => ({ ...x, pose: p }), 'pose')} note={r.attachedTo ? `relative to ${r.attachedTo}` : undefined} />
          <Select label="Attached to" value={r.attachedTo ?? ''} options={[{ value: '', label: '— world —' }, ...spec.objects.map((o) => ({ value: o.id, label: o.id }))]}
            onChange={(v) => up((x) => withOpt(x, 'attachedTo', v || undefined), 'att')} hint="An attached region rides along with the object (pose becomes object-local)." />
        </>
      );
      break;
    }
    case 'mount': {
      const m = spec.mounts.find((x) => x.id === sel.id);
      if (!m) return null;
      const up = (fn: (m: typeof spec.mounts[number]) => typeof spec.mounts[number], k: string) => commit((s) => updateMount(s, m.id, fn), key(k));
      body = (
        <>
          {rename}
          <Text label="Label" value={m.label ?? ''} onChange={(v) => up((x) => withOpt(x, 'label', v || undefined), 'label')} maxLength={200} />
          <Select label="On" value={m.on} options={[{ value: 'ground', label: 'ground (world-fixed)' }, ...spec.objects.map((o) => ({ value: o.id, label: o.id }))]} onChange={(on) => up((x) => ({ ...x, on }), 'on')} />
          <VecField label={m.on === 'ground' ? 'Position (world)' : 'Position (object-local)'} value={m.position} onChange={(position) => up((x) => ({ ...x, position }), 'pos')} />
          <fieldset className="echips"><legend className="efield__label">Allowed joints (none ticked = all)</legend>
            {JOINT_KINDS.map((k) => <Check key={k} label={k} checked={m.allowedJoints?.includes(k) ?? false}
              onChange={(on) => up((x) => { const cur = new Set(x.allowedJoints ?? []); if (on) cur.add(k); else cur.delete(k); return withOpt(x, 'allowedJoints', cur.size ? JOINT_KINDS.filter((j) => cur.has(j)) : undefined); }, 'aj')} />)}
          </fieldset>
          <Num label="Capacity" step={1} min={1} max={16} value={m.capacity ?? 2} onChange={(c) => up((x) => ({ ...x, capacity: Math.round(c) }), 'cap')} hint="Max genome joints on this mount (default 2)." />
        </>
      );
      break;
    }
    case 'joint': {
      const j = spec.joints.find((x) => x.id === sel.id);
      if (!j) return null;
      body = <>{rename}<JointFields spec={spec} j={j} k={key} /></>;
      break;
    }
  }
  const info = listEntities(spec).find((e) => e.kind === sel.kind && e.id === sel.id);
  return (
    <div className="einspector">
      <header className="einspector__head"><span className="badge">{sel.kind}</span><strong>{info?.label ?? sel.id}</strong><span className="faint">{info?.detail}</span></header>
      {body}
      {actions}
    </div>
  );
}

function withOpt<T extends object, K extends string>(x: T, k: K, v: unknown): T {
  const c = { ...x } as Record<string, unknown>;
  if (v === undefined) delete c[k]; else c[k] = v;
  return c as T;
}

function EmptyInspector({ spec }: { spec: ChallengeSpec }) {
  return (
    <div className="einspector">
      <p className="muted">Select something on the canvas (or in the outline) to edit it. Use the tool bar to draw terrain, place objects, regions, mounts and joints.</p>
      <dl className="kv">
        <div><dt>Terrain</dt><dd>{spec.terrain.length}</dd></div>
        <div><dt>Objects</dt><dd>{spec.objects.length}</dd></div>
        <div><dt>Regions</dt><dd>{spec.regions.length}</dd></div>
        <div><dt>Mounts</dt><dd>{spec.mounts.length}</dd></div>
        <div><dt>Joints</dt><dd>{spec.joints.length}</dd></div>
        <div><dt>Objectives</dt><dd>{spec.objectives.length}</dd></div>
      </dl>
    </div>
  );
}

function PoseFields({ pose, onChange, note }: { pose: { x: number; y: number; angle: number }; onChange: (p: { x: number; y: number; angle: number }) => void; note?: string }) {
  return (
    <fieldset className="evec evec--3">
      <legend className="efield__label">Pose{note && <span className="faint"> ({note})</span>}</legend>
      <Num compact label="x" unit="m" value={pose.x} onChange={(x) => onChange({ ...pose, x })} />
      <Num compact label="y" unit="m" value={pose.y} onChange={(y) => onChange({ ...pose, y })} />
      <Num compact label="angle" unit="°" step={1} value={round(deg(pose.angle), 2)} onChange={(a) => onChange({ ...pose, angle: round(rad(a), 5) })} />
    </fieldset>
  );
}

export function MaterialSelect({ spec, value, onChange }: { spec: ChallengeSpec; value: string; onChange: (m: string) => void }) {
  const names = [...new Set([...Object.keys(spec.materials), ...Object.keys(STANDARD_MATERIALS)])];
  return <Select label="Material" value={value} options={names.map((n) => ({ value: n, label: spec.materials[n] ? n : `${n} (add standard)` }))} onChange={onChange} />;
}

function ShapeFields({ shape, onChange, terrain }: { shape: ShapeSpec; onChange: (s: ShapeSpec) => void; terrain?: boolean }) {
  const types: ShapeSpec['type'][] = terrain ? ['box', 'circle', 'polygon', 'polyline', 'heightfield'] : ['box', 'circle', 'polygon'];
  const convert = (t: ShapeSpec['type']): ShapeSpec => {
    switch (t) {
      case 'box': return { type: 'box', width: 1, height: 0.5 };
      case 'circle': return { type: 'circle', radius: 0.3 };
      case 'polygon': return { type: 'polygon', vertices: [{ x: -0.4, y: -0.3 }, { x: 0.4, y: -0.3 }, { x: 0, y: 0.4 }] };
      case 'polyline': return { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 2, y: 0.5 }, { x: 4, y: 0 }] };
      case 'heightfield': return { type: 'heightfield', heights: Array.from({ length: 21 }, () => 0), spacing: 0.25 };
    }
  };
  return (
    <Group title={`Shape · ${shape.type}`}>
      <Select label="Type" value={shape.type} options={types} onChange={(t) => t !== shape.type && onChange(convert(t))} />
      {shape.type === 'box' && <div className="egrid">
        <Num label="width" unit="m" min={0.01} value={shape.width} onChange={(width) => onChange({ ...shape, width })} />
        <Num label="height" unit="m" min={0.01} value={shape.height} onChange={(height) => onChange({ ...shape, height })} />
      </div>}
      {shape.type === 'circle' && <Num label="radius" unit="m" min={0.01} value={shape.radius} onChange={(radius) => onChange({ ...shape, radius })} />}
      {shape.type === 'polygon' && <p className="field__hint">{shape.vertices.length} vertices (convex, counter-clockwise, ≤ 12). Drag the diamond handles on the canvas.</p>}
      {shape.type === 'polyline' && <>
        <p className="field__hint">{shape.points.length} points (≤ 400). Drag the diamonds to edit.</p>
        <div className="ebar">
          <button type="button" className="btn btn--sm" disabled={shape.points.length >= 400} onClick={() => { const l = shape.points[shape.points.length - 1]; onChange({ ...shape, points: [...shape.points, { x: round(l.x + 1), y: l.y }] }); }}>Add point at end</button>
          <button type="button" className="btn btn--sm" disabled={shape.points.length <= 2} onClick={() => onChange({ ...shape, points: shape.points.slice(0, -1) })}>Remove last</button>
        </div>
      </>}
      {shape.type === 'heightfield' && <>
        <div className="egrid">
          <Num label="spacing" unit="m" min={0.01} value={shape.spacing} onChange={(spacing) => onChange({ ...shape, spacing })} />
          <Num label="samples" step={1} min={2} max={400} value={shape.heights.length} onChange={(n) => { const k = Math.round(n); onChange({ ...shape, heights: Array.from({ length: k }, (_, i) => shape.heights[i] ?? shape.heights[shape.heights.length - 1] ?? 0) }); }} />
        </div>
        <div className="ebar">
          <button type="button" className="btn btn--sm" onClick={() => useEditor.getState().setTool({ t: 'sculpt' })}>Sculpt on canvas</button>
          <button type="button" className="btn btn--sm" onClick={() => onChange({ ...shape, heights: shape.heights.map(() => 0) })}>Flatten</button>
          <button type="button" className="btn btn--sm" onClick={() => onChange({ ...shape, heights: shape.heights.map((h, i, a) => round((h + (a[i - 1] ?? h) + (a[i + 1] ?? h)) / 3)) })}>Smooth</button>
        </div>
      </>}
    </Group>
  );
}

function ObjectFields({ spec, o, k }: { spec: ChallengeSpec; o: ObjectSpec; k: (s: string) => string }) {
  const commit = useEditor.getState().commit;
  const up = (fn: (o: ObjectSpec) => ObjectSpec, key: string) => commit((s) => updateObject(s, o.id, fn), k(key));
  return (
    <>
      <Text label="Label" value={o.label ?? ''} onChange={(v) => up((x) => withOpt(x, 'label', v || undefined), 'label')} maxLength={200} />
      <div className="egrid">
        <Select label="Body" value={o.body} options={['dynamic', 'kinematic', 'static'] as const} onChange={(body) => up((x) => {
          let n: ObjectSpec = { ...x, body };
          if (body !== 'kinematic') n = withOpt(n, 'motion', undefined);
          if (body === 'kinematic' && !n.motion) n = { ...n, motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 1, frequency: 0.25 } };
          if (body !== 'dynamic') { n = withOpt(n, 'velocity', undefined); }
          return n;
        }, 'body')} />
        <MaterialSelect spec={spec} value={o.material} onChange={(m) => commit((s) => updateObject(ensureMaterial(s, m), o.id, (x) => ({ ...x, material: m })))} />
      </div>
      <PoseFields pose={o.pose} onChange={(p) => up((x) => ({ ...x, pose: p }), 'pose')} />
      {o.shapes.length === 1
        ? <ShapeFields shape={o.shapes[0]} onChange={(sh) => up((x) => ({ ...x, shapes: [sh] }), 'shape')} />
        : <p className="field__hint">{o.shapes.length} shapes (compound body) — edit them in the JSON tab.</p>}
      <div className="egrid">
        <Check label="Mass override" checked={o.mass !== undefined} onChange={(on) => up((x) => withOpt(x, 'mass', on ? 1 : undefined), 'massOn')} />
        {o.mass !== undefined && <Num label="mass" unit="kg" min={0.001} value={o.mass} onChange={(mass) => up((x) => ({ ...x, mass }), 'mass')} />}
      </div>
      <Text label="Tags (comma separated)" value={(o.tags ?? []).join(', ')} hint="Objectives can aggregate over tags, e.g. count “cargo” in a bin."
        onChange={(v) => up((x) => withOpt(x, 'tags', v.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 16)), 'tags')} />
      <Group title="Behaviour" open={false}>
        <Check label="Fragile" checked={!!o.fragile} onChange={(on) => up((x) => withOpt(x, 'fragile', on ? { maxAcceleration: 60 } : undefined), 'frag')} hint="Becomes “broken” once its limits are exceeded." />
        {o.fragile && <div className="egrid">
          <Num label="max accel." unit="m/s²" min={0} value={o.fragile.maxAcceleration} onChange={(v) => up((x) => ({ ...x, fragile: { ...x.fragile, maxAcceleration: v } }), 'fa')} />
          <Num label="max impulse" unit="N·s" min={0} value={o.fragile.maxImpulse} onChange={(v) => up((x) => ({ ...x, fragile: { ...x.fragile, maxImpulse: v } }), 'fi')} />
        </div>}
        <Check label="Sensor (trigger only, no collision)" checked={!!o.sensor} onChange={(on) => up((x) => withOpt(x, 'sensor', on || undefined), 'sensor')} />
        <Check label="Collides with the machine" checked={o.collidesWithMachine !== false} onChange={(on) => up((x) => withOpt(x, 'collidesWithMachine', on ? undefined : false), 'cwm')} />
        <div className="efield"><label className="efield__label" htmlFor={`col-${o.id}`}>Colour</label>
          <input id={`col-${o.id}`} type="color" className="ecolor" value={o.color ?? spec.materials[o.material]?.color ?? '#888888'} onChange={(e) => up((x) => ({ ...x, color: e.target.value }), 'color')} />
        </div>
        {o.body === 'dynamic' && <VecField label="Initial velocity" unit="m/s" value={{ x: o.velocity?.x ?? 0, y: o.velocity?.y ?? 0 }} onChange={(v) => up((x) => withOpt(x, 'velocity', v.x || v.y ? { ...x.velocity, x: v.x, y: v.y } : undefined), 'vel')} />}
      </Group>
      {o.body === 'kinematic' && <MotionFields motion={o.motion} onChange={(m) => up((x) => withOpt(x, 'motion', m), 'motion')} />}
    </>
  );
}

function MotionFields({ motion, onChange }: { motion: MotionSpec | undefined; onChange: (m: MotionSpec | undefined) => void }) {
  const type = motion?.type ?? 'none';
  const make = (t: string): MotionSpec | undefined => {
    switch (t) {
      case 'oscillate': return { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 1, frequency: 0.25 };
      case 'linear': return { type: 'linear', velocity: { x: 0.5, y: 0 } };
      case 'rotate': return { type: 'rotate', angularVelocity: 1 };
      case 'path': return { type: 'path', points: [{ x: 0, y: 0 }, { x: 2, y: 0 }], speed: 0.5, loop: true };
      default: return undefined;
    }
  };
  return (
    <Group title="Scripted motion (kinematic)">
      <Select label="Motion" value={type} options={['none', 'oscillate', 'linear', 'rotate', 'path']} onChange={(t) => onChange(make(t))} />
      {motion?.type === 'oscillate' && <>
        <VecField label="Axis" unit="" value={motion.axis} onChange={(axis) => onChange({ ...motion, axis })} />
        <div className="egrid">
          <Num label="amplitude" unit="m" value={motion.amplitude} onChange={(amplitude) => onChange({ ...motion, amplitude })} />
          <Num label="frequency" unit="Hz" min={0} value={motion.frequency} onChange={(frequency) => onChange({ ...motion, frequency })} />
          <Num label="phase" unit="rad" value={motion.phase ?? 0} onChange={(phase) => onChange({ ...motion, phase })} />
        </div>
      </>}
      {motion?.type === 'linear' && <>
        <VecField label="Velocity" unit="m/s" value={motion.velocity} onChange={(velocity) => onChange({ ...motion, velocity })} />
        <Num label="wrap distance" unit="m" min={0} value={motion.wrapDistance} onChange={(wrapDistance) => onChange({ ...motion, wrapDistance })} />
      </>}
      {motion?.type === 'rotate' && <Num label="angular velocity" unit="rad/s" value={motion.angularVelocity} onChange={(angularVelocity) => onChange({ ...motion, angularVelocity })} />}
      {motion?.type === 'path' && <>
        <p className="field__hint">{motion.points.length} waypoints (object-relative offsets) — edit coordinates in the JSON tab.</p>
        <div className="egrid">
          <Num label="speed" unit="m/s" min={0.001} value={motion.speed} onChange={(speed) => onChange({ ...motion, speed })} />
          <Check label="loop" checked={!!motion.loop} onChange={(loop) => onChange({ ...motion, loop })} />
        </div>
      </>}
    </Group>
  );
}

function JointFields({ spec, j, k }: { spec: ChallengeSpec; j: WorldJointSpec; k: (s: string) => string }) {
  const commit = useEditor.getState().commit;
  const up = (fn: (j: WorldJointSpec) => WorldJointSpec, key: string) => commit((s) => updateJoint(s, j.id, fn), k(key));
  const bodies = [{ value: 'ground', label: 'ground' }, ...spec.objects.map((o) => ({ value: o.id, label: o.id }))];
  const motorised = j.kind === 'revolute' || j.kind === 'prismatic';
  return (
    <>
      <Select label="Kind" value={j.kind} options={JOINT_KINDS} onChange={(kind: JointKind) => up((x) => {
        let n: WorldJointSpec = { ...x, kind };
        if (kind === 'prismatic' && !n.axis) n = { ...n, axis: { x: 1, y: 0 } };
        if (kind !== 'revolute' && kind !== 'prismatic') { n = withOpt(withOpt(n, 'drive', undefined), 'load', undefined); }
        if (kind === 'distance' && n.length === undefined) n = { ...n, length: 1 };
        return n;
      }, 'kind')} />
      <div className="egrid">
        <Select label="Body A" value={j.a} options={bodies} onChange={(a) => up((x) => ({ ...x, a }), 'a')} />
        <Select label="Body B" value={j.b} options={bodies} onChange={(b) => up((x) => ({ ...x, b }), 'b')} />
      </div>
      <VecField label={`Anchor A (${j.a === 'ground' ? 'world' : 'local'})`} value={j.anchorA} onChange={(anchorA) => up((x) => ({ ...x, anchorA }), 'aa')} />
      <VecField label={`Anchor B (${j.b === 'ground' ? 'world' : 'local'})`} value={j.anchorB} onChange={(anchorB) => up((x) => ({ ...x, anchorB }), 'ab')} />
      {j.kind === 'prismatic' && <VecField label="Axis (body A frame)" unit="" value={j.axis ?? { x: 1, y: 0 }} onChange={(axis) => up((x) => ({ ...x, axis }), 'axis')} />}
      <Check label="Limits" checked={!!j.limits} onChange={(on) => up((x) => withOpt(x, 'limits', on ? [-1, 1] : undefined), 'limOn')} />
      {j.limits && <div className="egrid">
        <Num label="lower" unit={j.kind === 'prismatic' ? 'm' : 'rad'} value={j.limits[0]} onChange={(v) => up((x) => ({ ...x, limits: [v, x.limits?.[1] ?? 1] }), 'lo')} />
        <Num label="upper" unit={j.kind === 'prismatic' ? 'm' : 'rad'} value={j.limits[1]} onChange={(v) => up((x) => ({ ...x, limits: [x.limits?.[0] ?? -1, v] }), 'hi')} />
      </div>}
      {(j.kind === 'revolute' || j.kind === 'prismatic' || j.kind === 'spring') && <div className="egrid">
        <Num label="stiffness" min={0} value={j.stiffness} onChange={(v) => up((x) => ({ ...x, stiffness: v }), 'st')} />
        <Num label="damping" min={0} value={j.damping} onChange={(v) => up((x) => ({ ...x, damping: v }), 'dm')} />
        <Num label="rest" value={j.rest} onChange={(v) => up((x) => ({ ...x, rest: v }), 'rest')} />
      </div>}
      {(j.kind === 'distance' || j.kind === 'spring') && <div className="egrid">
        <Num label="length" unit="m" min={0} value={j.length} onChange={(v) => up((x) => ({ ...x, length: v }), 'len')} />
        {j.kind === 'distance' && <Check label="rope (max length only)" checked={!!j.rope} onChange={(rope) => up((x) => withOpt(x, 'rope', rope || undefined), 'rope')} />}
      </div>}
      {motorised && <Group title="Drive & load" open={!!(j.drive || j.load)}>
        <Check label="Drive (challenge-powered input)" checked={!!j.drive} onChange={(on) => up((x) => withOpt(x, 'drive', on ? { speed: 2, maxTorque: 50 } : undefined), 'drOn')} />
        {j.drive && <div className="egrid">
          <Num label="speed" unit={j.kind === 'prismatic' ? 'm/s' : 'rad/s'} value={j.drive.speed} onChange={(speed) => up((x) => ({ ...x, drive: { ...x.drive!, speed } }), 'dsp')} />
          <Num label="max torque" unit="N·m" min={0} value={j.drive.maxTorque} onChange={(maxTorque) => up((x) => ({ ...x, drive: { ...x.drive!, maxTorque } }), 'dtq')} />
          <Num label="on time" unit="s" min={0} value={j.drive.onTime} onChange={(onTime) => up((x) => ({ ...x, drive: { ...x.drive!, onTime } }), 'don')} />
          <Num label="off time" unit="s" min={0} value={j.drive.offTime} onChange={(offTime) => up((x) => ({ ...x, drive: { ...x.drive!, offTime } }), 'doff')} />
        </div>}
        <Check label="Load (resistance to work against)" checked={!!j.load} onChange={(on) => up((x) => withOpt(x, 'load', on ? { viscous: 1 } : undefined), 'ldOn')} />
        {j.load && <div className="egrid">
          <Num label="viscous" min={0} value={j.load.viscous} onChange={(viscous) => up((x) => ({ ...x, load: { ...x.load, viscous } }), 'lv')} />
          <Num label="coulomb" min={0} value={j.load.coulomb} onChange={(coulomb) => up((x) => ({ ...x, load: { ...x.load, coulomb } }), 'lc')} />
        </div>}
      </Group>}
      <Num label="Break force" unit="N" min={0} value={j.breakForce} onChange={(breakForce) => up((x) => ({ ...x, breakForce }), 'bf')} hint="Leave empty for unbreakable." />
    </>
  );
}

/** Entity outline list: keyboard-accessible alternative to clicking on the canvas. */
export function Outline({ onPick }: { onPick?: (s: Sel) => void }) {
  const spec = useEditor((s) => s.history.present);
  const sel = useEditor((s) => s.selection);
  const pick = useEditor((s) => s.pick);
  const items = listEntities(spec);
  return (
    <ul className="outline" aria-label="Entities">
      {items.map((e) => (
        <li key={`${e.kind}:${e.id}`}>
          <button type="button" aria-pressed={sel?.kind === e.kind && sel.id === e.id} data-kind={e.kind}
            onClick={() => { if (pick) onPick?.(e); else useEditor.getState().select(e); }}>
            <span className={`outline__dot outline__dot--${e.kind}`} aria-hidden="true" />
            <span className="outline__label">{e.label}</span>
            <span className="outline__detail">{e.detail}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
