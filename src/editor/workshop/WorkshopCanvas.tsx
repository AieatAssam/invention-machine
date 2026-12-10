/**
 * Workshop drawing surface: the challenge world (terrain, objects, regions,
 * envelope, mounts) as a backdrop, the machine in its build frame (spawn
 * transform), and the place / move / rotate / resize / connect tools.
 */
import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import type { ChallengeSpec, Genome, GenomeContext, PartGene, Pose, Vec2 } from '@/core';
import { attachmentPoints, partOutline } from '@/genome';
import { CadCanvas, Handle, type CanvasCtx, type CanvasPointer, type Size, type View } from '../shared/CadCanvas';
import { add, deg, dist, snapV, sub, toLocal, toWorld } from '../shared/geom';
import { SceneLayer, shapePath } from '../shared/sim';
import type { Frame, SceneDescription } from '@/core';
import {
  assemblyOf, connect, endpointBuild, isPart, moveParts, nearestAttachment, nearestSnap, partHandles, resizePart, rotateParts, setJointEndpoint, snapTargets,
  type Endpoint, type PartHandle, type WsSel,
} from './ops';
import { useWorkshop } from './store';

const ZERO: Pose = { x: 0, y: 0, angle: 0 };

type Drag =
  | { kind: 'move'; ids: string[]; base: Genome; start: Vec2; anchor: Vec2 }
  | { kind: 'resize'; id: string; base: Genome; h: PartHandle }
  | { kind: 'rot'; ids: string[]; base: Genome; pivot: Vec2; a0: number }
  | { kind: 'jend'; id: string; side: 'a' | 'b'; base: Genome }
  | { kind: 'marquee'; a: Vec2; b: Vec2; additive: boolean };

const parseHit = (h: string | null) => {
  if (!h) return null;
  const [a, ...rest] = h.split(':');
  return { type: a, id: rest.join(':') };
};

export interface WorkshopCanvasProps {
  view: View; onView(v: View): void; onFit(): void; onSize(s: Size): void;
  onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>): void;
  sim: { scene: SceneDescription; frame: Frame | null } | null;
  onMessage(m: string): void;
}

export function WorkshopCanvas({ view, onView, onFit, onSize, onKeyDown, sim, onMessage }: WorkshopCanvasProps) {
  const g = useWorkshop((s) => s.history.present);
  const spec = useWorkshop((s) => s.spec);
  const ctx = useWorkshop((s) => s.ctx);
  const selection = useWorkshop((s) => s.selection);
  const tool = useWorkshop((s) => s.tool);
  const pending = useWorkshop((s) => s.pending);
  const snapOn = useWorkshop((s) => s.snapOn);
  const snapStep = useWorkshop((s) => s.snapStep);
  const st = useWorkshop.getState;
  const drag = useRef<Drag | null>(null);
  const [marquee, setMarquee] = useState<{ a: Vec2; b: Vec2 } | null>(null);
  const [hover, setHover] = useState<Vec2 | null>(null);
  const spawn = spec?.build.spawn ?? ZERO;
  const toB = (w: Vec2) => toLocal(spawn, w);
  const snapB = (p: Vec2, shift: boolean) => (snapOn && !shift ? snapV(p, snapStep) : p);
  const selParts = selection.filter((s) => s.kind === 'part').map((s) => s.id);

  const endpointAt = (b: Vec2, hitPart: string | null): Endpoint | null => {
    if (!ctx) return null;
    const targets = snapTargets(g, ctx);
    const near = nearestSnap(targets, b, 14 / view.scale);
    if (near) return { ref: near.ref, anchor: near.anchor };
    if (hitPart) {
      const p = g.parts.find((x) => x.id === hitPart);
      if (p) { const a = nearestAttachment(p, b); return { ref: { part: p.id }, anchor: { x: a.x, y: a.y } }; }
    }
    return null;
  };

  const onDown = (p: CanvasPointer) => {
    const s = st();
    const b = toB(p.world);
    const hit = parseHit(p.hit);
    const t = s.tool;
    if (t.t === 'part') { s.addPart(t.kind, snapB(b, p.shift)); s.setTool({ t: 'select' }); return; }
    if (t.t === 'module') {
      const host = hit?.type === 'part' ? { part: hit.id } : undefined;
      if (s.placeModule(t.kind, snapB(b, p.shift), host)) s.setTool({ t: 'select' }); else onMessage(st().message ?? 'Could not place the module.');
      return;
    }
    if (t.t === 'joint') {
      if (!s.ctx) { onMessage('Choose a challenge first.'); return; }
      const e = endpointAt(b, hit?.type === 'part' ? hit.id : null);
      if (!e) { onMessage('Click an attachment point (dot) on a part, or a mount.'); return; }
      if (!s.pending) { s.setPending(e); onMessage('Now click the second attachment point.'); return; }
      const r = connect(s.history.present, s.ctx, t.kind, s.pending, e);
      s.setPending(null);
      if (!r) { onMessage('Those two points cannot be joined (same part, or two mounts).'); return; }
      s.commit(() => r.genome);
      s.select([{ kind: 'joint', id: r.id }]);
      onMessage(r.moved.length ? `Joined with a ${t.kind} joint; moved ${r.moved.length} part(s) so the anchors coincide.` : `Joined with a ${t.kind} joint.`);
      return;
    }
    // select tool
    if (hit?.type === 'ph' && selParts.length === 1) { s.beginGesture(); drag.current = { kind: 'resize', id: selParts[0], base: s.history.present, h: hit.id as PartHandle }; return; }
    if (hit?.type === 'rot' && selParts.length) {
      const ids = s.moveAssembly ? [...assemblyOf(s.history.present, selParts)] : selParts;
      const pivot = s.history.present.parts.find((x) => x.id === selParts[0]) ?? { x: 0, y: 0 };
      s.beginGesture(); drag.current = { kind: 'rot', ids, base: s.history.present, pivot: { x: pivot.x, y: pivot.y }, a0: Math.atan2(b.y - pivot.y, b.x - pivot.x) };
      return;
    }
    if (hit?.type === 'jend') {
      const [id, side] = hit.id.split('|');
      s.beginGesture(); drag.current = { kind: 'jend', id, side: side as 'a' | 'b', base: s.history.present };
      return;
    }
    if (hit?.type === 'part') {
      const sel: WsSel = { kind: 'part', id: hit.id };
      const already = s.selection.some((x) => x.kind === 'part' && x.id === hit.id);
      if (p.shift) { s.select([sel], true); return; }
      if (!already) s.select([sel]);
      const cur = already ? s.selection.filter((x) => x.kind === 'part').map((x) => x.id) : [hit.id];
      const ids = s.moveAssembly && !p.alt ? [...assemblyOf(s.history.present, cur)] : cur;
      const part = s.history.present.parts.find((x) => x.id === hit.id)!;
      s.beginGesture();
      drag.current = { kind: 'move', ids, base: s.history.present, start: b, anchor: { x: part.x, y: part.y } };
      return;
    }
    if (hit?.type === 'joint') { s.select([{ kind: 'joint', id: hit.id }], p.shift); return; }
    drag.current = { kind: 'marquee', a: p.world, b: p.world, additive: p.shift };
    setMarquee({ a: p.world, b: p.world });
  };

  const onMove = (p: CanvasPointer) => {
    const d = drag.current;
    const s = st();
    const b = toB(p.world);
    if (!d) return;
    switch (d.kind) {
      case 'move': {
        const target = snapB(add(d.anchor, sub(b, d.start)), p.shift);
        const delta = sub(target, d.anchor);
        s.transient(() => moveParts(d.base, d.ids, delta));
        return;
      }
      case 'resize': s.transient(() => resizePart(d.base, d.id, d.h, snapB(b, p.shift))); return;
      case 'rot': {
        let da = Math.atan2(b.y - d.pivot.y, b.x - d.pivot.x) - d.a0;
        if (!p.shift) da = Math.round(da / (Math.PI / 12)) * (Math.PI / 12);
        s.transient(() => rotateParts(d.base, d.ids, d.pivot, da));
        return;
      }
      case 'jend': {
        if (!s.ctx) return;
        const e = endpointAt(b, null);
        if (e) s.transient(() => setJointEndpoint(d.base, s.ctx!, d.id, d.side, e));
        return;
      }
      case 'marquee': d.b = p.world; setMarquee({ a: d.a, b: d.b }); return;
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    const s = st();
    if (!d) return;
    if (d.kind === 'marquee') {
      setMarquee(null);
      const a = toB(d.a), bb = toB(d.b);
      const lo = { x: Math.min(a.x, bb.x), y: Math.min(a.y, bb.y) }, hi = { x: Math.max(a.x, bb.x), y: Math.max(a.y, bb.y) };
      if (dist(d.a, d.b) * view.scale < 4) { if (!d.additive) s.select([]); return; }
      const inside = s.history.present.parts.filter((q) => q.x >= lo.x && q.x <= hi.x && q.y >= lo.y && q.y <= hi.y).map((q) => ({ kind: 'part' as const, id: q.id }));
      s.select(inside, d.additive);
      return;
    }
    s.endGesture();
  };
  const onCancel = () => {
    const d = drag.current; drag.current = null; setMarquee(null);
    if (d && d.kind !== 'marquee') st().cancelGesture();
  };

  const showSnaps = tool.t === 'joint' || drag.current?.kind === 'jend';
  const hint = tool.t === 'part' ? `Click to place a ${tool.kind}.`
    : tool.t === 'module' ? `Click to place the ${tool.kind} module (click a part to attach it there).`
      : tool.t === 'joint' ? (pending ? 'Click the second attachment point (Esc cancels).' : `Joint (${tool.kind}): click an attachment point or mount, then a second one.`)
        : null;

  return (
    <CadCanvas view={view} onView={onView} onFit={onFit} onSize={onSize} onDown={onDown} onMove={onMove} onUp={onUp} onCancel={onCancel}
      onHover={(p) => setHover(p ? toB(p.world) : null)} onKeyDown={onKeyDown}
      panMode={tool.t === 'pan'} cursor={tool.t === 'select' ? 'default' : 'crosshair'} grid={snapStep}
      ariaLabel="Workshop canvas: the machine in its build frame"
      ariaDescription="Arrow keys nudge selected parts (Shift ×10). Delete removes, Ctrl+D duplicates, R rotates 15°, M mirrors, Tab cycles parts. V select, H pan, J joint tool. 0 fits the view."
      overlay={(c) => <Overlay c={c} g={g} ctx={ctx} spawn={spawn} selection={selection} pending={pending} showSnaps={showSnaps} hover={hover} marquee={marquee} hint={hint} />}>
      {spec && <Backdrop spec={spec} dim={!!sim} />}
      {sim
        ? <SceneLayer scene={sim.scene} frame={sim.frame} />
        : <g transform={`translate(${spawn.x} ${spawn.y}) rotate(${deg(spawn.angle)})`}>
          <MachineLayer g={g} selection={selection} />
        </g>}
    </CadCanvas>
  );
}


function Backdrop({ spec, dim }: { spec: ChallengeSpec; dim: boolean }) {
  const env = spec.build.envelope;
  const col = (m: string) => spec.materials[m]?.color;
  return (
    <g className={`wbackdrop${dim ? ' is-dim' : ''}`} pointerEvents="none">
      {spec.regions.map((r) => {
        const host = r.attachedTo ? spec.objects.find((o) => o.id === r.attachedTo)?.pose : undefined;
        const pose = host ? { ...toWorld(host, r.pose), angle: host.angle + r.pose.angle } : r.pose;
        return <g key={`r${r.id}`} className={`w-region rg-${r.role}`} transform={`translate(${pose.x} ${pose.y}) rotate(${deg(pose.angle)})`}>
          {r.shape.type === 'box' ? <rect x={-r.shape.width / 2} y={-r.shape.height / 2} width={r.shape.width} height={r.shape.height} vectorEffect="non-scaling-stroke" /> : <circle r={r.shape.radius} vectorEffect="non-scaling-stroke" />}
        </g>;
      })}
      <rect x={env.min.x} y={env.min.y} width={env.max.x - env.min.x} height={env.max.y - env.min.y} className="w-envelope" vectorEffect="non-scaling-stroke" />
      {spec.terrain.map((t) => {
        const pose = t.pose ?? ZERO;
        const open = t.shape.type === 'polyline' || t.shape.type === 'heightfield';
        return <g key={`t${t.id}`} className={`w-terrain${open ? ' is-open' : ''}`} transform={`translate(${pose.x} ${pose.y}) rotate(${deg(pose.angle)})`}>
          <path d={shapePath(t.shape)} vectorEffect="non-scaling-stroke" style={col(t.material) && !open ? { fill: col(t.material), fillOpacity: 0.28 } : undefined} />
        </g>;
      })}
      {spec.objects.map((o) => (
        <g key={`o${o.id}`} className={`w-object w-${o.body}`} transform={`translate(${o.pose.x} ${o.pose.y}) rotate(${deg(o.pose.angle)})`}>
          {o.shapes.map((sh, k) => <path key={k} d={shapePath(sh)} vectorEffect="non-scaling-stroke" style={(o.color ?? col(o.material)) ? { fill: o.color ?? col(o.material), fillOpacity: 0.35 } : undefined} />)}
        </g>
      ))}
    </g>
  );
}

const outlinePath = (p: PartGene) => partOutline(p, 40).map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(4)} ${q.y.toFixed(4)}`).join('') + 'Z';

function MachineLayer({ g, selection }: { g: Genome; selection: WsSel[] }) {
  const isSel = (k: WsSel['kind'], id: string) => selection.some((s) => s.kind === k && s.id === id);
  const sorted = [...g.parts].sort((a, b) => a.layer - b.layer);
  const motorised = new Set<string>();
  for (const j of g.joints) if ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor) { if (isPart(j.a)) motorised.add(j.a.part); if (isPart(j.b)) motorised.add(j.b.part); }
  return (
    <g className="wmachine">
      {sorted.map((p) => (
        <g key={p.id} data-hit={`part:${p.id}`} transform={`translate(${p.x} ${p.y}) rotate(${deg(p.angle)})`} className={`wpart wpart--${p.kind}${isSel('part', p.id) ? ' is-sel' : ''}`} data-layer={p.layer}>
          <path d={outlinePath(p)} vectorEffect="non-scaling-stroke" />
          {(p.kind === 'wheel' || p.kind === 'gear' || p.kind === 'weight') && <path d={`M0 0L${p.radius} 0`} className="wpart__spoke" vectorEffect="non-scaling-stroke" />}
        </g>
      ))}
    </g>
  );
}

function Overlay({ c, g, ctx, spawn, selection, pending, showSnaps, hover, marquee, hint }: {
  c: CanvasCtx; g: Genome; ctx: GenomeContext | null; spawn: Pose; selection: WsSel[]; pending: Endpoint | null; showSnaps: boolean; hover: Vec2 | null;
  marquee: { a: Vec2; b: Vec2 } | null; hint: string | null;
}) {
  const S = (b: Vec2) => c.toScreen(toWorld(spawn, b));
  const out: ReactElement[] = [];
  // mounts
  if (ctx) for (const m of ctx.mounts) {
    const at = endpointBuild(g, ctx, { ref: { mount: m.id }, anchor: { x: 0, y: 0 } });
    if (!at) continue;
    const s = S(at);
    out.push(<g key={`m${m.id}`} className="wmount"><path d={`M${s.x} ${s.y - 7}L${s.x + 7} ${s.y}L${s.x} ${s.y + 7}L${s.x - 7} ${s.y}Z`} /><text x={s.x + 9} y={s.y - 6} className="cad-label">{m.label ?? m.id}</text></g>);
  }
  // joints
  if (ctx) for (const j of g.joints) {
    const pa = endpointBuild(g, ctx, { ref: j.a, anchor: j.anchorA }), pb = endpointBuild(g, ctx, { ref: j.b, anchor: j.anchorB });
    if (!pa || !pb) continue;
    const a = S(pa), b = S(pb);
    const sel = selection.some((s) => s.kind === 'joint' && s.id === j.id);
    const motor = (j.kind === 'revolute' || j.kind === 'prismatic') && !!j.motor;
    out.push(
      <g key={`j${j.id}`} data-hit={`joint:${j.id}`} className={`wjoint wjoint--${j.kind}${motor ? ' is-motor' : ''}${sel ? ' is-sel' : ''}`}>
        {(j.kind === 'spring' || j.kind === 'distance' || dist(a, b) > 3) && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />}
        <circle cx={a.x} cy={a.y} r={12} fill="transparent" stroke="none" />
        <circle cx={a.x} cy={a.y} r={j.kind === 'weld' ? 3 : 5} className="wjoint__pin" />
        {j.kind !== 'weld' && j.kind !== 'revolute' && <circle cx={b.x} cy={b.y} r={4} className="wjoint__pin" />}
      </g>,
    );
    if (sel) {
      out.push(<Handle key={`ja${j.id}`} hit={`jend:${j.id}|a`} at={a} shape="circle" label="Drag joint end A" />);
      if (dist(a, b) > 6) out.push(<Handle key={`jb${j.id}`} hit={`jend:${j.id}|b`} at={b} shape="circle" label="Drag joint end B" />);
    }
  }
  // attachment points (joint tool)
  if (showSnaps && ctx) {
    for (const p of g.parts) for (const a of attachmentPoints(p)) {
      const s = S(toWorld(p, a));
      out.push(<circle key={`ap${p.id}${a.name}`} cx={s.x} cy={s.y} r={3.5} className="wsnap" data-snap={`${p.id}·${a.name}`} />);
    }
    if (hover) {
      const t = nearestSnap(snapTargets(g, ctx), hover, 14 / c.view.scale);
      if (t) { const s = S(t.at); out.push(<g key="snaphl" className="wsnap-hl"><circle cx={s.x} cy={s.y} r={8} /><text x={s.x + 10} y={s.y - 8} className="cad-label">{t.name}</text></g>); }
    }
  }
  if (pending && ctx) {
    const at = endpointBuild(g, ctx, pending);
    if (at) {
      const s = S(at);
      out.push(<circle key="pend" cx={s.x} cy={s.y} r={7} className="wpending" />);
      if (hover) { const h = S(hover); out.push(<line key="pendl" x1={s.x} y1={s.y} x2={h.x} y2={h.y} className="wpending__line" />); }
    }
  }
  // selection handles (single part): resize + rotate
  const selParts = selection.filter((s) => s.kind === 'part');
  if (selParts.length === 1) {
    const p = g.parts.find((x) => x.id === selParts[0].id);
    if (p) {
      for (const h of partHandles(p)) out.push(<Handle key={`ph${h.handle}`} hit={`ph:${h.handle}`} at={S(toWorld(p, h))} label={`Resize ${h.handle}`} />);
      const ctr = S(p);
      const ext = p.kind === 'beam' ? p.length / 2 : p.kind === 'plate' ? Math.max(p.width, p.height) / 2 : 'radius' in p ? p.radius : p.kind === 'cam' ? p.baseRadius : 0.3;
      const sa = spawn.angle + p.angle;
      const tip = { x: ctr.x - Math.sin(sa) * (ext * c.view.scale + 24), y: ctr.y - Math.cos(sa) * (ext * c.view.scale + 24) };
      out.push(<line key="rl" x1={ctr.x} y1={ctr.y} x2={tip.x} y2={tip.y} className="cad-rotline" />);
      out.push(<Handle key="rot" hit="rot:" at={tip} shape="circle" label="Rotate" />);
    }
  } else if (selParts.length > 1) {
    const p = g.parts.find((x) => x.id === selParts[0].id);
    if (p) { const ctr = S(p); out.push(<Handle key="rot" hit="rot:" at={{ x: ctr.x, y: ctr.y - 40 }} shape="circle" label="Rotate selection" />); }
  }
  // part labels
  if (c.view.scale > 60) for (const p of g.parts) { const s = S(p); out.push(<text key={`pl${p.id}`} x={s.x} y={s.y + 3} className="cad-label wpart__label" textAnchor="middle">{p.id}</text>); }
  // spawn origin
  const o = c.toScreen(spawn);
  out.push(<g key="spawn" className="cad-spawn" pointerEvents="none"><line x1={o.x - 8} y1={o.y} x2={o.x + 8} y2={o.y} className="cad-spawn__x" /><line x1={o.x} y1={o.y - 8} x2={o.x} y2={o.y + 8} className="cad-spawn__y" /></g>);
  if (marquee) { const a = c.toScreen(marquee.a), b = c.toScreen(marquee.b); out.push(<rect key="mq" className="cad-preview" x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(a.x - b.x)} height={Math.abs(a.y - b.y)} />); }
  if (hint) out.push(<foreignObject key="hint" x={8} y={8} width={Math.max(10, c.size.w - 120)} height={40} pointerEvents="none"><div className="cad-hint">{hint}</div></foreignObject>);
  return <g>{out}</g>;
}
