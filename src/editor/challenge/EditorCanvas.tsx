/** The challenge editor's drawing surface: renders the spec and implements the drawing / editing tools. */
import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import type { ChallengeSpec, Frame, SceneDescription, Vec2 } from '@/core';
import { CadCanvas, Handle, type CanvasCtx, type CanvasPointer, type Size, type View } from '../shared/CadCanvas';
import { add, deg, dist, rad, snapV, sub, toWorld } from '../shared/geom';
import { SceneLayer, shapePath } from '../shared/sim';
import {
  BOX_HANDLES, ENVELOPE, SPAWN, addHeightfield, addMount, addObject, addRegion, addTerrainBox, addTerrainFromPoints, addWorldJoint, editableVertices,
  entityAngle, entityPosition, isRotatable, jointWorld, mountWorld, moveVertex, placeEntity, regionWorldPose, resizable, resizeEntity, sameSel,
  sculptHeightfield, setEntityAngle, type Handle as HandleName, type Sel,
} from './entities';
import { useEditor } from './store';

const ROLE_CLASS: Record<string, string> = { start: 'rg-start', target: 'rg-target', forbidden: 'rg-forbidden', checkpoint: 'rg-checkpoint', info: 'rg-info' };

export const parseHit = (hit: string | null): { type: 'ent'; sel: Sel } | { type: 'resize'; h: HandleName } | { type: 'rot' } | { type: 'vtx'; i: number } | null => {
  if (!hit) return null;
  const [a, b, ...rest] = hit.split(':');
  if (a === 'ent') return { type: 'ent', sel: { kind: b as Sel['kind'], id: rest.join(':') } };
  if (a === 'resize') return { type: 'resize', h: b as HandleName };
  if (a === 'rot') return { type: 'rot' };
  if (a === 'vtx') return { type: 'vtx', i: Number(b) };
  return null;
};

type Drag =
  | { kind: 'move'; sel: Sel; base: ChallengeSpec; start: Vec2; origin: Vec2 }
  | { kind: 'resize'; sel: Sel; base: ChallengeSpec; h: HandleName }
  | { kind: 'rot'; sel: Sel; base: ChallengeSpec; centre: Vec2 }
  | { kind: 'vtx'; sel: Sel; base: ChallengeSpec; i: number }
  | { kind: 'rect'; start: Vec2; cur: Vec2; tool: 'box' | 'region' }
  | { kind: 'sculpt'; id: string };

export interface EditorCanvasProps {
  view: View;
  onView(v: View): void;
  onFit(): void;
  onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>): void;
  sim?: { scene: SceneDescription; frame: Frame | null } | null;
  onMessage(m: string): void;
  sculptRadius: number;
  onSize?(s: Size): void;
}

export function EditorCanvas({ view, onView, onFit, onKeyDown, sim, onMessage, sculptRadius, onSize }: EditorCanvasProps) {
  const spec = useEditor((s) => s.history.present);
  const selection = useEditor((s) => s.selection);
  const tool = useEditor((s) => s.tool);
  const drawing = useEditor((s) => s.drawing);
  const pick = useEditor((s) => s.pick);
  const snapOn = useEditor((s) => s.snapOn);
  const snapStep = useEditor((s) => s.snapStep);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<{ a: Vec2; b: Vec2; tool: string } | null>(null);
  const hoverPt = useRef<Vec2 | null>(null);
  const st = useEditor.getState;

  const snapP = (p: Vec2, shift = false) => (snapOn && !shift ? snapV(p, snapStep) : p);

  const resolvePick = (sel: Sel): boolean => {
    const pk = st().pick;
    if (!pk) return false;
    let value: string | null = null;
    if (sel.kind === 'object') {
      if (pk.kinds.includes('body') || pk.kinds.includes('object')) value = `object:${sel.id}`;
      else if (pk.kinds.includes('tag')) value = spec.objects.find((o) => o.id === sel.id)?.tags?.[0] ?? null;
    } else if ((sel.kind === 'spawn' || sel.kind === 'envelope') && pk.kinds.includes('body')) value = 'machine';
    else if (sel.kind === 'region' && pk.kinds.includes('region')) value = sel.id;
    else if (sel.kind === 'joint' && pk.kinds.includes('joint')) value = sel.id;
    if (value === null) { onMessage(`That is not a valid choice for “${pk.label}”. Click ${pk.kinds.join(' / ')}.`); return true; }
    pk.resolve(value);
    st().setPick(null);
    onMessage(`${pk.label}: ${value}`);
    return true;
  };

  const finishDrawing = () => {
    const s = st();
    const kind = s.tool.t === 'polygon' ? 'polygon' : 'polyline';
    const r = addTerrainFromPoints(s.history.present, kind, s.drawing);
    if (!r) { onMessage(kind === 'polygon' ? 'A polygon needs at least 3 points (not all on a line).' : 'A polyline needs at least 2 points.'); return; }
    s.commit(() => r.spec);
    s.setDrawing([]);
    s.select(r.sel);
    s.setTool({ t: 'select' });
    onMessage(`Added ${kind} terrain ${r.sel.id}.`);
  };

  const onDown = (p: CanvasPointer) => {
    const s = st();
    const hit = parseHit(p.hit);
    const w = p.world;
    if (s.pick && hit?.type === 'ent') { resolvePick(hit.sel); return; }
    const t = s.tool;
    switch (t.t) {
      case 'box': case 'region': { const a = snapP(w, p.shift); drag.current = { kind: 'rect', start: a, cur: a, tool: t.t }; setPreview({ a, b: a, tool: t.t }); return; }
      case 'polygon': case 'polyline': {
        const q = snapP(w, p.shift);
        if (p.detail >= 2 && s.drawing.length >= (t.t === 'polygon' ? 3 : 2)) { finishDrawing(); return; }
        const last = s.drawing[s.drawing.length - 1];
        if (!last || dist(last, q) > 1e-6) s.setDrawing([...s.drawing, q]);
        return;
      }
      case 'heightfield': {
        const r = addHeightfield(s.history.present, snapP(w, p.shift));
        s.commit(() => r.spec); s.select(r.sel); s.setTool({ t: 'sculpt' });
        onMessage(`Added heightfield ${r.sel.id}. Drag over it to sculpt; Escape when done.`);
        return;
      }
      case 'sculpt': {
        const sel = s.selection;
        const hf = sel?.kind === 'terrain' ? s.history.present.terrain.find((x) => x.id === sel.id && x.shape.type === 'heightfield') : undefined;
        if (!hf) { onMessage('Select a heightfield terrain to sculpt (or add one with the heightfield tool).'); return; }
        s.beginGesture();
        drag.current = { kind: 'sculpt', id: hf.id };
        s.transient((x) => sculptHeightfield(x, hf.id, w, sculptRadius));
        return;
      }
      case 'object': { const r = addObject(s.history.present, snapP(w, p.shift), t.variant); s.commit(() => r.spec); s.select(r.sel); s.setTool({ t: 'select' }); onMessage(`Added ${r.sel.id}.`); return; }
      case 'mount': { const r = addMount(s.history.present, snapP(w, p.shift)); s.commit(() => r.spec); s.select(r.sel); s.setTool({ t: 'select' }); onMessage(`Added mount ${r.sel.id}.`); return; }
      case 'joint': {
        const r = addWorldJoint(s.history.present, snapP(w, p.shift));
        if (!r) { onMessage('Click on an object to hinge it to the ground (world joints connect challenge objects).'); return; }
        s.commit(() => r.spec); s.select(r.sel); s.setTool({ t: 'select' }); onMessage(`Added joint ${r.sel.id}.`); return;
      }
      case 'pan': return;
      case 'select': break;
    }
    const base = s.history.present;
    if (hit?.type === 'resize' && s.selection) { s.beginGesture(); drag.current = { kind: 'resize', sel: s.selection, base, h: hit.h }; return; }
    if (hit?.type === 'rot' && s.selection) { const c = entityPosition(base, s.selection); if (c) { s.beginGesture(); drag.current = { kind: 'rot', sel: s.selection, base, centre: c }; } return; }
    if (hit?.type === 'vtx' && s.selection) { s.beginGesture(); drag.current = { kind: 'vtx', sel: s.selection, base, i: hit.i }; return; }
    if (hit?.type === 'ent') {
      s.select(hit.sel);
      const origin = entityPosition(base, hit.sel);
      if (origin) { s.beginGesture(); drag.current = { kind: 'move', sel: hit.sel, base, start: w, origin }; }
      return;
    }
    s.select(null);
  };

  const onMove = (p: CanvasPointer) => {
    const d = drag.current;
    if (!d) return;
    const s = st();
    const w = p.world;
    switch (d.kind) {
      case 'move': { const target = snapP(add(d.origin, sub(w, d.start)), p.shift); s.transient(() => placeEntity(d.base, d.sel, target)); return; }
      case 'resize': s.transient(() => resizeEntity(d.base, d.sel, d.h, snapP(w, p.shift))); return;
      case 'rot': {
        let a = Math.atan2(w.y - d.centre.y, w.x - d.centre.x) - Math.PI / 2;
        if (!p.shift) a = rad(Math.round(deg(a) / 15) * 15);
        s.transient(() => setEntityAngle(d.base, d.sel, a));
        return;
      }
      case 'vtx': s.transient(() => moveVertex(d.base, d.sel, d.i, snapP(w, p.shift))); return;
      case 'rect': d.cur = snapP(w, p.shift); setPreview({ a: d.start, b: d.cur, tool: d.tool }); return;
      case 'sculpt': s.transient((x) => sculptHeightfield(x, d.id, w, sculptRadius)); return;
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const s = st();
    if (d.kind === 'rect') {
      setPreview(null);
      const wdt = Math.abs(d.cur.x - d.start.x), hgt = Math.abs(d.cur.y - d.start.y);
      const c = { x: (d.start.x + d.cur.x) / 2, y: (d.start.y + d.cur.y) / 2 };
      const small = wdt < 0.05 || hgt < 0.05;
      if (d.tool === 'box') {
        const r = small ? addTerrainBox(s.history.present, d.start) : addTerrainBox(s.history.present, c, Number(wdt.toFixed(4)), Number(hgt.toFixed(4)));
        s.commit(() => r.spec); s.select(r.sel); onMessage(`Added terrain ${r.sel.id}.`);
      } else if (s.tool.t === 'region') {
        let r = addRegion(s.history.present, small ? d.start : c, s.tool.role);
        if (!small) r = { ...r, spec: resizeEntity(resizeEntity(r.spec, r.sel, 'ne', { x: c.x + wdt / 2, y: c.y + hgt / 2 }), r.sel, 'sw', { x: c.x - wdt / 2, y: c.y - hgt / 2 }) };
        s.commit(() => r.spec); s.select(r.sel); onMessage(`Added ${s.tool.role} region ${r.sel.id}.`);
      }
      s.setTool({ t: 'select' });
      return;
    }
    s.endGesture();
  };

  const onCancel = () => {
    const d = drag.current;
    drag.current = null; setPreview(null);
    if (d && d.kind !== 'rect') st().cancelGesture();
  };

  const cursor = pick ? 'crosshair' : tool.t === 'select' ? 'default' : 'crosshair';
  const toolHint = pick ? `Pick ${pick.label}: click ${pick.kinds.join(' / ')} on the canvas (Esc to cancel).`
    : tool.t === 'polygon' || tool.t === 'polyline' ? `Click to add points${drawing.length ? ` (${drawing.length})` : ''}; double-click or Enter to finish; Backspace removes the last point.`
      : tool.t === 'box' || tool.t === 'region' ? 'Drag to draw (or click for a default size).'
        : tool.t === 'sculpt' ? 'Drag over the selected heightfield to raise or lower it.'
          : null;

  return (
    <CadCanvas view={view} onView={onView} onFit={onFit} onSize={onSize} onDown={onDown} onMove={onMove} onUp={onUp} onCancel={onCancel}
      onHover={(p) => { hoverPt.current = p?.world ?? null; }}
      onKeyDown={(e) => { if (e.key === 'Enter' && (tool.t === 'polygon' || tool.t === 'polyline')) { e.preventDefault(); finishDrawing(); return; } onKeyDown(e); }}
      panMode={tool.t === 'pan'} cursor={cursor} grid={snapStep}
      ariaLabel="Challenge world canvas"
      ariaDescription="Arrow keys nudge the selection (Shift ×10). [ and ] cycle through entities. Delete removes, Ctrl+D duplicates, R rotates. V select, H pan, B box, P polygon, L polyline terrain, O object, G region, M mount, J joint. + and − zoom, 0 fits."
      overlay={(c) => <Overlay ctx={c} spec={spec} selection={selection} drawing={drawing} preview={preview} hint={toolHint} tool={tool.t} />}>
      <WorldLayer spec={spec} selection={selection} dim={!!sim} />
      {sim && <SceneLayer scene={sim.scene} frame={sim.frame} />}
    </CadCanvas>
  );
}

function WorldLayer({ spec, selection, dim }: { spec: ChallengeSpec; selection: Sel | null; dim: boolean }) {
  const b = spec.world.bounds;
  const env = spec.build.envelope;
  const matColor = (m: string) => spec.materials[m]?.color;
  const isSel = (s: Sel) => sameSel(selection, s);
  return (
    <g className={dim ? 'world is-dim' : 'world'}>
      <rect x={b.min.x} y={b.min.y} width={b.max.x - b.min.x} height={b.max.y - b.min.y} className="w-bounds" vectorEffect="non-scaling-stroke" />
      {spec.regions.map((r) => {
        const pose = regionWorldPose(spec, r);
        const sel = { kind: 'region' as const, id: r.id };
        return (
          <g key={`r-${r.id}`} data-hit={`ent:region:${r.id}`} transform={`translate(${pose.x} ${pose.y}) rotate(${deg(pose.angle)})`} className={`w-region ${ROLE_CLASS[r.role] ?? ''}${isSel(sel) ? ' is-sel' : ''}`}>
            {r.shape.type === 'box'
              ? <rect x={-r.shape.width / 2} y={-r.shape.height / 2} width={r.shape.width} height={r.shape.height} vectorEffect="non-scaling-stroke" />
              : <circle r={r.shape.radius} vectorEffect="non-scaling-stroke" />}
          </g>
        );
      })}
      <rect data-hit="ent:envelope:envelope" x={env.min.x} y={env.min.y} width={env.max.x - env.min.x} height={env.max.y - env.min.y} className={`w-envelope${isSel(ENVELOPE) ? ' is-sel' : ''}`} vectorEffect="non-scaling-stroke" />
      {spec.terrain.map((t) => {
        const pose = t.pose ?? { x: 0, y: 0, angle: 0 };
        const open = t.shape.type === 'polyline' || t.shape.type === 'heightfield';
        const col = matColor(t.material);
        return (
          <g key={`t-${t.id}`} data-hit={`ent:terrain:${t.id}`} transform={`translate(${pose.x} ${pose.y}) rotate(${deg(pose.angle)})`} className={`w-terrain${open ? ' is-open' : ''}${isSel({ kind: 'terrain', id: t.id }) ? ' is-sel' : ''}`}>
            {open && <path d={shapePath(t.shape)} className="w-hitline" vectorEffect="non-scaling-stroke" />}
            <path d={shapePath(t.shape)} vectorEffect="non-scaling-stroke" style={col && !open ? { fill: col, fillOpacity: 0.28 } : undefined} />
          </g>
        );
      })}
      {spec.objects.map((o) => (
        <g key={`o-${o.id}`} data-hit={`ent:object:${o.id}`} transform={`translate(${o.pose.x} ${o.pose.y}) rotate(${deg(o.pose.angle)})`} className={`w-object w-${o.body}${isSel({ kind: 'object', id: o.id }) ? ' is-sel' : ''}${o.sensor ? ' is-sensor' : ''}`}>
          {o.shapes.map((sh, k) => <path key={k} d={shapePath(sh)} vectorEffect="non-scaling-stroke" style={(o.color ?? matColor(o.material)) ? { fill: o.color ?? matColor(o.material), fillOpacity: 0.35 } : undefined} />)}
          <path d="M0 0L0.12 0" className="w-axis" vectorEffect="non-scaling-stroke" />
        </g>
      ))}
      {spec.joints.map((j) => {
        const { a, b: bb } = jointWorld(spec, j);
        return (
          <g key={`j-${j.id}`} data-hit={`ent:joint:${j.id}`} className={`w-joint${j.drive ? ' is-driven' : ''}${isSel({ kind: 'joint', id: j.id }) ? ' is-sel' : ''}`}>
            <path d={`M${a.x} ${a.y}L${bb.x} ${bb.y}`} vectorEffect="non-scaling-stroke" />
          </g>
        );
      })}
    </g>
  );
}

function Overlay({ ctx, spec, selection, drawing, preview, hint, tool }: { ctx: CanvasCtx; spec: ChallengeSpec; selection: Sel | null; drawing: Vec2[]; preview: { a: Vec2; b: Vec2; tool: string } | null; hint: string | null; tool: string }) {
  const S = ctx.toScreen;
  const sp = S(spec.build.spawn);
  const spAx = S(toWorld(spec.build.spawn, { x: 0.5, y: 0 }));
  const spAy = S(toWorld(spec.build.spawn, { x: 0, y: 0.5 }));
  const handles: ReactElement[] = [];
  if (selection) {
    const rz = resizable(spec, selection);
    if (rz?.kind === 'box') {
      for (const h of BOX_HANDLES) {
        const lx = h.includes('e') ? rz.width / 2 : h.includes('w') ? -rz.width / 2 : 0;
        const ly = h.includes('n') ? rz.height / 2 : h.includes('s') ? -rz.height / 2 : 0;
        handles.push(<Handle key={h} hit={`resize:${h}`} at={S(toWorld(rz.pose, { x: lx, y: ly }))} label={`Resize ${h}`} />);
      }
    } else if (rz?.kind === 'circle') handles.push(<Handle key="r" hit="resize:r" shape="circle" at={S(toWorld(rz.pose, { x: rz.radius, y: 0 }))} label="Resize radius" />);
    const ev = editableVertices(spec, selection);
    if (ev && ev.points.length <= 120) ev.points.forEach((q, i) => handles.push(<Handle key={`v${i}`} hit={`vtx:${i}`} shape="diamond" at={S(toWorld(ev.pose, q))} label={`Vertex ${i}`} />));
    if (isRotatable(selection)) {
      const c = entityPosition(spec, selection);
      const ang = entityAngle(spec, selection) ?? 0;
      if (c) {
        const sc = S(c);
        const rr = rz?.kind === 'box' ? Math.max(rz.width, rz.height) / 2 : rz?.kind === 'circle' ? rz.radius : 0.4;
        const tip = { x: sc.x - Math.sin(ang) * (rr * ctx.view.scale + 26), y: sc.y - Math.cos(ang) * (rr * ctx.view.scale + 26) };
        handles.push(<line key="rotl" x1={sc.x} y1={sc.y} x2={tip.x} y2={tip.y} className="cad-rotline" />);
        handles.push(<Handle key="rot" hit="rot" shape="circle" at={tip} label="Rotate" />);
      }
    }
  }
  const labels: ReactElement[] = [];
  if (ctx.view.scale > 14) {
    for (const r of spec.regions) { const p = S(regionWorldPose(spec, r)); labels.push(<text key={`lr${r.id}`} x={p.x} y={p.y} className={`cad-label cad-label--${r.role}`} textAnchor="middle">{r.label ?? r.id}</text>); }
    for (const o of spec.objects) { const p = S({ x: o.pose.x, y: o.pose.y }); labels.push(<text key={`lo${o.id}`} x={p.x} y={p.y - 6} className="cad-label" textAnchor="middle">{o.label ?? o.id}</text>); }
  }
  const env = spec.build.envelope;
  const envTl = S({ x: env.min.x, y: env.max.y });
  return (
    <g>
      {labels}
      <text x={envTl.x + 4} y={envTl.y + 12} className="cad-label cad-label--env">build envelope</text>
      <g data-hit="ent:spawn:spawn" className={`cad-spawn${sameSel(selection, SPAWN) ? ' is-sel' : ''}`}>
        <circle cx={sp.x} cy={sp.y} r={12} fill="transparent" />
        <line x1={sp.x} y1={sp.y} x2={spAx.x} y2={spAx.y} className="cad-spawn__x" />
        <line x1={sp.x} y1={sp.y} x2={spAy.x} y2={spAy.y} className="cad-spawn__y" />
        <circle cx={sp.x} cy={sp.y} r={4} />
      </g>
      {spec.mounts.map((m) => {
        const p = S(mountWorld(spec, m));
        return (
          <g key={`m${m.id}`} data-hit={`ent:mount:${m.id}`} className={`cad-mount${sameSel(selection, { kind: 'mount', id: m.id }) ? ' is-sel' : ''}`}>
            <rect x={p.x - 11} y={p.y - 11} width={22} height={22} fill="transparent" />
            <path d={`M${p.x} ${p.y - 6}L${p.x + 6} ${p.y}L${p.x} ${p.y + 6}L${p.x - 6} ${p.y}Z`} />
          </g>
        );
      })}
      {spec.joints.map((j) => {
        const p = S(jointWorld(spec, j).a);
        return (
          <g key={`jj${j.id}`} data-hit={`ent:joint:${j.id}`} className={`cad-joint${sameSel(selection, { kind: 'joint', id: j.id }) ? ' is-sel' : ''}${j.drive ? ' is-driven' : ''}`}>
            <circle cx={p.x} cy={p.y} r={11} fill="transparent" />
            <circle cx={p.x} cy={p.y} r={5} />
          </g>
        );
      })}
      {handles}
      {drawing.length > 0 && (
        <g className="cad-drawing">
          <path d={drawing.map((q, i) => { const s = S(q); return `${i ? 'L' : 'M'}${s.x} ${s.y}`; }).join('') + (tool === 'polygon' && drawing.length > 2 ? 'Z' : '')} />
          {drawing.map((q, i) => { const s = S(q); return <circle key={i} cx={s.x} cy={s.y} r={3.5} />; })}
        </g>
      )}
      {preview && (() => { const a = S(preview.a), b = S(preview.b); return <rect className="cad-preview" x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(a.x - b.x)} height={Math.abs(a.y - b.y)} />; })()}
      {hint && <foreignObject x={8} y={8} width={Math.max(10, ctx.size.w - 120)} height={40} pointerEvents="none"><div className="cad-hint">{hint}</div></foreignObject>}
    </g>
  );
}
