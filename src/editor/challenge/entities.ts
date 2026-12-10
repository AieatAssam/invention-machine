/**
 * Entity model of the challenge editor: every placeable thing on the canvas
 * (terrain, objects, regions, mounts, world joints, the spawn and the build
 * envelope) addressed by {kind, id}. All functions are pure and return a NEW
 * spec (structural sharing); they never mutate their input.
 */
import type { ChallengeSpec, MountSpec, ObjectSpec, Pose, RegionSpec, ShapeSpec, TerrainSpec, Vec2, WorldJointSpec } from '@/core';
import { STANDARD_MATERIALS } from '@/challenge';
import { add, convexHull, dist, polygonCentroid, round, rotate, sub, toLocal, toWorld, uniqueId } from '../shared/geom';

export type EntityKind = 'terrain' | 'object' | 'region' | 'mount' | 'joint' | 'spawn' | 'envelope';
export interface Sel { kind: EntityKind; id: string }
export const selKey = (s: Sel) => `${s.kind}:${s.id}`;
export const sameSel = (a: Sel | null | undefined, b: Sel | null | undefined) => !!a && !!b && a.kind === b.kind && a.id === b.id;
export const SPAWN: Sel = { kind: 'spawn', id: 'spawn' };
export const ENVELOPE: Sel = { kind: 'envelope', id: 'envelope' };

export const ZERO_POSE: Pose = { x: 0, y: 0, angle: 0 };

export interface EntityInfo extends Sel { label: string; detail: string }

/** Everything selectable, in a stable order (used by the outline list and keyboard cycling). */
export function listEntities(spec: ChallengeSpec): EntityInfo[] {
  const out: EntityInfo[] = [];
  out.push({ ...SPAWN, label: 'Spawn', detail: 'machine build frame origin' });
  out.push({ ...ENVELOPE, label: 'Build envelope', detail: 'where parts may start' });
  for (const t of spec.terrain) out.push({ kind: 'terrain', id: t.id, label: t.label || t.id, detail: `terrain · ${t.shape.type}` });
  for (const o of spec.objects) out.push({ kind: 'object', id: o.id, label: o.label || o.id, detail: `${o.body} object · ${o.shapes[0]?.type ?? '—'}` });
  for (const r of spec.regions) out.push({ kind: 'region', id: r.id, label: r.label || r.id, detail: `${r.role} region` });
  for (const m of spec.mounts) out.push({ kind: 'mount', id: m.id, label: m.label || m.id, detail: `mount on ${m.on}` });
  for (const j of spec.joints) out.push({ kind: 'joint', id: j.id, label: j.id, detail: `${j.kind} joint ${j.a}–${j.b}` });
  return out;
}

export function entityExists(spec: ChallengeSpec, s: Sel): boolean {
  switch (s.kind) {
    case 'spawn': case 'envelope': return true;
    case 'terrain': return spec.terrain.some((t) => t.id === s.id);
    case 'object': return spec.objects.some((o) => o.id === s.id);
    case 'region': return spec.regions.some((r) => r.id === s.id);
    case 'mount': return spec.mounts.some((m) => m.id === s.id);
    case 'joint': return spec.joints.some((j) => j.id === s.id);
  }
}

/** All ids sharing the object/terrain namespace plus every other id (to keep ids globally unique in the editor). */
export function usedIds(spec: ChallengeSpec): Set<string> {
  return new Set([
    'ground', 'machine', 'terrain',
    ...spec.terrain.map((t) => t.id), ...spec.objects.map((o) => o.id), ...spec.regions.map((r) => r.id),
    ...spec.mounts.map((m) => m.id), ...spec.joints.map((j) => j.id),
  ]);
}

export function objectPose(spec: ChallengeSpec, id: string): Pose {
  if (id === 'ground') return ZERO_POSE;
  return spec.objects.find((o) => o.id === id)?.pose ?? ZERO_POSE;
}

/** World pose of a region (follows attachedTo). */
export function regionWorldPose(spec: ChallengeSpec, r: RegionSpec): Pose {
  if (!r.attachedTo) return r.pose;
  const op = objectPose(spec, r.attachedTo);
  const p = toWorld(op, r.pose);
  return { x: p.x, y: p.y, angle: op.angle + r.pose.angle };
}
export function mountWorld(spec: ChallengeSpec, m: MountSpec): Vec2 {
  return m.on === 'ground' ? m.position : toWorld(objectPose(spec, m.on), m.position);
}
export function jointWorld(spec: ChallengeSpec, j: WorldJointSpec): { a: Vec2; b: Vec2 } {
  return { a: toWorld(objectPose(spec, j.a), j.anchorA), b: toWorld(objectPose(spec, j.b), j.anchorB) };
}

/** World-space reference point of an entity (its pose origin / centre). */
export function entityPosition(spec: ChallengeSpec, s: Sel): Vec2 | null {
  switch (s.kind) {
    case 'spawn': return { x: spec.build.spawn.x, y: spec.build.spawn.y };
    case 'envelope': { const e = spec.build.envelope; return { x: (e.min.x + e.max.x) / 2, y: (e.min.y + e.max.y) / 2 }; }
    case 'terrain': { const t = spec.terrain.find((x) => x.id === s.id); return t ? { x: t.pose?.x ?? 0, y: t.pose?.y ?? 0 } : null; }
    case 'object': { const o = spec.objects.find((x) => x.id === s.id); return o ? { x: o.pose.x, y: o.pose.y } : null; }
    case 'region': { const r = spec.regions.find((x) => x.id === s.id); if (!r) return null; const p = regionWorldPose(spec, r); return { x: p.x, y: p.y }; }
    case 'mount': { const m = spec.mounts.find((x) => x.id === s.id); return m ? mountWorld(spec, m) : null; }
    case 'joint': { const j = spec.joints.find((x) => x.id === s.id); return j ? jointWorld(spec, j).a : null; }
  }
}

export function entityAngle(spec: ChallengeSpec, s: Sel): number | null {
  switch (s.kind) {
    case 'spawn': return spec.build.spawn.angle;
    case 'terrain': { const t = spec.terrain.find((x) => x.id === s.id); return t ? t.pose?.angle ?? 0 : null; }
    case 'object': return spec.objects.find((x) => x.id === s.id)?.pose.angle ?? null;
    case 'region': { const r = spec.regions.find((x) => x.id === s.id); return r ? regionWorldPose(spec, r).angle : null; }
    default: return null;
  }
}
export const isRotatable = (s: Sel) => s.kind === 'spawn' || s.kind === 'terrain' || s.kind === 'object' || s.kind === 'region';

// ───────────────────────────── immutable updaters ─────────────────────────────

function mapById<T extends { id: string }>(arr: T[], id: string, fn: (x: T) => T): T[] {
  let changed = false;
  const out = arr.map((x) => { if (x.id !== id) return x; const y = fn(x); if (y !== x) changed = true; return y; });
  return changed ? out : arr;
}
const rp = (p: Pose): Pose => ({ x: round(p.x), y: round(p.y), angle: round(p.angle, 5) });
const rv = (p: Vec2): Vec2 => ({ x: round(p.x), y: round(p.y) });

export function updateTerrain(spec: ChallengeSpec, id: string, fn: (t: TerrainSpec) => TerrainSpec): ChallengeSpec {
  const terrain = mapById(spec.terrain, id, fn); return terrain === spec.terrain ? spec : { ...spec, terrain };
}
export function updateObject(spec: ChallengeSpec, id: string, fn: (o: ObjectSpec) => ObjectSpec): ChallengeSpec {
  const objects = mapById(spec.objects, id, fn); return objects === spec.objects ? spec : { ...spec, objects };
}
export function updateRegion(spec: ChallengeSpec, id: string, fn: (r: RegionSpec) => RegionSpec): ChallengeSpec {
  const regions = mapById(spec.regions, id, fn); return regions === spec.regions ? spec : { ...spec, regions };
}
export function updateMount(spec: ChallengeSpec, id: string, fn: (m: MountSpec) => MountSpec): ChallengeSpec {
  const mounts = mapById(spec.mounts, id, fn); return mounts === spec.mounts ? spec : { ...spec, mounts };
}
export function updateJoint(spec: ChallengeSpec, id: string, fn: (j: WorldJointSpec) => WorldJointSpec): ChallengeSpec {
  const joints = mapById(spec.joints, id, fn); return joints === spec.joints ? spec : { ...spec, joints };
}

/** Translate an entity by a world-space delta. */
export function moveEntity(spec: ChallengeSpec, s: Sel, d: Vec2): ChallengeSpec {
  if (d.x === 0 && d.y === 0) return spec;
  switch (s.kind) {
    case 'spawn': { const sp = spec.build.spawn; return { ...spec, build: { ...spec.build, spawn: rp({ ...sp, x: sp.x + d.x, y: sp.y + d.y }) } }; }
    case 'envelope': { const e = spec.build.envelope; return { ...spec, build: { ...spec.build, envelope: { min: rv(add(e.min, d)), max: rv(add(e.max, d)) } } }; }
    case 'terrain': return updateTerrain(spec, s.id, (t) => { const p = t.pose ?? ZERO_POSE; return { ...t, pose: rp({ ...p, x: p.x + d.x, y: p.y + d.y }) }; });
    case 'object': return updateObject(spec, s.id, (o) => ({ ...o, pose: rp({ ...o.pose, x: o.pose.x + d.x, y: o.pose.y + d.y }) }));
    case 'region': return updateRegion(spec, s.id, (r) => {
      const local = r.attachedTo ? rotate(d, -objectPose(spec, r.attachedTo).angle) : d;
      return { ...r, pose: rp({ ...r.pose, x: r.pose.x + local.x, y: r.pose.y + local.y }) };
    });
    case 'mount': return updateMount(spec, s.id, (m) => {
      const local = m.on === 'ground' ? d : rotate(d, -objectPose(spec, m.on).angle);
      return { ...m, position: rv(add(m.position, local)) };
    });
    case 'joint': return updateJoint(spec, s.id, (j) => ({
      ...j,
      anchorA: rv(add(j.anchorA, rotate(d, -objectPose(spec, j.a).angle))),
      anchorB: rv(add(j.anchorB, rotate(d, -objectPose(spec, j.b).angle))),
    }));
  }
}

/** Move an entity so its reference point lands on `p` (world). */
export function placeEntity(spec: ChallengeSpec, s: Sel, p: Vec2): ChallengeSpec {
  const cur = entityPosition(spec, s);
  return cur ? moveEntity(spec, s, sub(p, cur)) : spec;
}

/** Set the absolute (world) angle of a rotatable entity. */
export function setEntityAngle(spec: ChallengeSpec, s: Sel, angle: number): ChallengeSpec {
  const a = round(angle, 5);
  switch (s.kind) {
    case 'spawn': return { ...spec, build: { ...spec.build, spawn: { ...spec.build.spawn, angle: a } } };
    case 'terrain': return updateTerrain(spec, s.id, (t) => ({ ...t, pose: { ...(t.pose ?? ZERO_POSE), angle: a } }));
    case 'object': return updateObject(spec, s.id, (o) => ({ ...o, pose: { ...o.pose, angle: a } }));
    case 'region': return updateRegion(spec, s.id, (r) => ({ ...r, pose: { ...r.pose, angle: round(a - (r.attachedTo ? objectPose(spec, r.attachedTo).angle : 0), 5) } }));
    default: return spec;
  }
}

// ───────────────────────────── resize handles ─────────────────────────────

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'r';
export const BOX_HANDLES: Handle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

export interface ResizeTarget { kind: 'box'; pose: Pose; width: number; height: number }
export interface RadiusTarget { kind: 'circle'; pose: Pose; radius: number }

/** The primary resizable geometry of an entity (world pose), if any. */
export function resizable(spec: ChallengeSpec, s: Sel): ResizeTarget | RadiusTarget | null {
  switch (s.kind) {
    case 'envelope': {
      const e = spec.build.envelope;
      return { kind: 'box', pose: { x: (e.min.x + e.max.x) / 2, y: (e.min.y + e.max.y) / 2, angle: 0 }, width: e.max.x - e.min.x, height: e.max.y - e.min.y };
    }
    case 'terrain': {
      const t = spec.terrain.find((x) => x.id === s.id);
      if (!t || t.shape.type !== 'box') return null;
      const off = t.shape.offset ?? ZERO_POSE;
      const pose = t.pose ?? ZERO_POSE;
      const c = toWorld(pose, off);
      return { kind: 'box', pose: { x: c.x, y: c.y, angle: pose.angle + off.angle }, width: t.shape.width, height: t.shape.height };
    }
    case 'object': {
      const o = spec.objects.find((x) => x.id === s.id);
      const sh = o?.shapes[0];
      if (!o || !sh || o.shapes.length !== 1) return null;
      if (sh.type === 'box' && !sh.offset) return { kind: 'box', pose: o.pose, width: sh.width, height: sh.height };
      if (sh.type === 'circle' && !sh.offset) return { kind: 'circle', pose: o.pose, radius: sh.radius };
      return null;
    }
    case 'region': {
      const r = spec.regions.find((x) => x.id === s.id);
      if (!r) return null;
      const pose = regionWorldPose(spec, r);
      return r.shape.type === 'box' ? { kind: 'box', pose, width: r.shape.width, height: r.shape.height } : { kind: 'circle', pose, radius: r.shape.radius };
    }
    default: return null;
  }
}

export const MIN_SIZE = 0.02;

/** Resize by dragging `handle` to world point `p` (the opposite side stays fixed). */
export function resizeEntity(spec: ChallengeSpec, s: Sel, handle: Handle, p: Vec2): ChallengeSpec {
  const t = resizable(spec, s);
  if (!t) return spec;
  if (t.kind === 'circle') {
    const r = Math.max(MIN_SIZE, round(dist(p, t.pose)));
    if (s.kind === 'object') return updateObject(spec, s.id, (o) => ({ ...o, shapes: [{ type: 'circle', radius: r }] }));
    if (s.kind === 'region') return updateRegion(spec, s.id, (rg) => ({ ...rg, shape: { type: 'circle', radius: r } }));
    return spec;
  }
  const local = toLocal(t.pose, p);
  let x0 = -t.width / 2, x1 = t.width / 2, y0 = -t.height / 2, y1 = t.height / 2;
  if (handle.includes('e')) x1 = Math.max(x0 + MIN_SIZE, local.x);
  if (handle.includes('w')) x0 = Math.min(x1 - MIN_SIZE, local.x);
  if (handle.includes('n')) y1 = Math.max(y0 + MIN_SIZE, local.y);
  if (handle.includes('s')) y0 = Math.min(y1 - MIN_SIZE, local.y);
  const width = round(x1 - x0), height = round(y1 - y0);
  const centre = toWorld(t.pose, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
  switch (s.kind) {
    case 'envelope': return { ...spec, build: { ...spec.build, envelope: { min: rv({ x: centre.x - width / 2, y: centre.y - height / 2 }), max: rv({ x: centre.x + width / 2, y: centre.y + height / 2 }) } } };
    case 'terrain': return updateTerrain(spec, s.id, (tr) => {
      if (tr.shape.type !== 'box') return tr;
      const pose = tr.pose ?? ZERO_POSE;
      const off = tr.shape.offset;
      // keep the offset; move the terrain pose so the box centre lands at `centre`
      const offWorld = off ? rotate(off, pose.angle) : { x: 0, y: 0 };
      return { ...tr, shape: { ...tr.shape, width, height }, pose: rp({ ...pose, x: centre.x - offWorld.x, y: centre.y - offWorld.y }) };
    });
    case 'object': return updateObject(spec, s.id, (o) => ({ ...o, shapes: [{ type: 'box', width, height }], pose: rp({ ...o.pose, x: centre.x, y: centre.y }) }));
    case 'region': return updateRegion(spec, s.id, (rg) => {
      const lp = rg.attachedTo ? toLocal(objectPose(spec, rg.attachedTo), centre) : centre;
      return { ...rg, shape: { type: 'box', width, height }, pose: rp({ ...rg.pose, x: lp.x, y: lp.y }) };
    });
    default: return spec;
  }
}

// ───────────────────────────── vertices (polygon / polyline / heightfield) ─────────────────────────────

/** Editable vertices of an entity in its local frame, and the local→world pose. */
export function editableVertices(spec: ChallengeSpec, s: Sel): { pose: Pose; points: Vec2[]; type: 'polygon' | 'polyline' | 'heightfield' } | null {
  if (s.kind === 'terrain') {
    const t = spec.terrain.find((x) => x.id === s.id);
    if (!t) return null;
    const pose = t.pose ?? ZERO_POSE;
    if (t.shape.type === 'polygon') return { pose, points: t.shape.vertices, type: 'polygon' };
    if (t.shape.type === 'polyline') return { pose, points: t.shape.points, type: 'polyline' };
    if (t.shape.type === 'heightfield') { const sp = t.shape.spacing; return { pose, points: t.shape.heights.map((h, i) => ({ x: i * sp, y: h })), type: 'heightfield' }; }
  }
  if (s.kind === 'object') {
    const o = spec.objects.find((x) => x.id === s.id);
    const sh = o?.shapes[0];
    if (o && sh?.type === 'polygon' && o.shapes.length === 1) return { pose: o.pose, points: sh.vertices, type: 'polygon' };
  }
  return null;
}

/** Move one vertex to a world point. Heightfield samples only move vertically. */
export function moveVertex(spec: ChallengeSpec, s: Sel, index: number, p: Vec2): ChallengeSpec {
  const ev = editableVertices(spec, s);
  if (!ev || index < 0 || index >= ev.points.length) return spec;
  const lp = rv(toLocal(ev.pose, p));
  if (s.kind === 'terrain') return updateTerrain(spec, s.id, (t) => {
    const sh = t.shape;
    if (sh.type === 'polygon') return { ...t, shape: { ...sh, vertices: sh.vertices.map((q, i) => (i === index ? lp : q)) } };
    if (sh.type === 'polyline') return { ...t, shape: { ...sh, points: sh.points.map((q, i) => (i === index ? lp : q)) } };
    if (sh.type === 'heightfield') return { ...t, shape: { ...sh, heights: sh.heights.map((h, i) => (i === index ? lp.y : h)) } };
    return t;
  });
  return updateObject(spec, s.id, (o) => {
    const sh = o.shapes[0];
    if (sh?.type !== 'polygon') return o;
    return { ...o, shapes: [{ ...sh, vertices: sh.vertices.map((q, i) => (i === index ? lp : q)) }] };
  });
}

/**
 * Heightfield sculpting: raise/lower samples near world x toward the pointer
 * height with a smooth (cosine) falloff of `radius` metres.
 */
export function sculptHeightfield(spec: ChallengeSpec, id: string, p: Vec2, radius: number, strength = 1): ChallengeSpec {
  return updateTerrain(spec, id, (t) => {
    if (t.shape.type !== 'heightfield') return t;
    const pose = t.pose ?? ZERO_POSE;
    const lp = toLocal(pose, p);
    const sp = t.shape.spacing;
    let changed = false;
    const heights = t.shape.heights.map((h, i) => {
      const dx = Math.abs(i * sp - lp.x);
      if (dx > radius) return h;
      const w = radius > 0 ? 0.5 * (1 + Math.cos((Math.PI * dx) / radius)) * strength : 1;
      const nh = round(h + (lp.y - h) * Math.min(1, w));
      if (nh !== h) changed = true;
      return nh;
    });
    return changed ? { ...t, shape: { ...t.shape, heights } } : t;
  });
}

/** Insert a vertex after `index` (polyline / polygon). */
export function insertVertex(spec: ChallengeSpec, s: Sel, index: number, p: Vec2): ChallengeSpec {
  const ev = editableVertices(spec, s);
  if (!ev || ev.type === 'heightfield') return spec;
  const lp = rv(toLocal(ev.pose, p));
  const pts = [...ev.points.slice(0, index + 1), lp, ...ev.points.slice(index + 1)];
  return setVertices(spec, s, pts);
}
export function removeVertex(spec: ChallengeSpec, s: Sel, index: number): ChallengeSpec {
  const ev = editableVertices(spec, s);
  if (!ev || ev.type === 'heightfield') return spec;
  const min = ev.type === 'polygon' ? 3 : 2;
  if (ev.points.length <= min) return spec;
  return setVertices(spec, s, ev.points.filter((_, i) => i !== index));
}
function setVertices(spec: ChallengeSpec, s: Sel, pts: Vec2[]): ChallengeSpec {
  if (s.kind === 'terrain') return updateTerrain(spec, s.id, (t) => {
    if (t.shape.type === 'polygon') return { ...t, shape: { ...t.shape, vertices: pts } };
    if (t.shape.type === 'polyline') return { ...t, shape: { ...t.shape, points: pts } };
    return t;
  });
  return updateObject(spec, s.id, (o) => (o.shapes[0]?.type === 'polygon' ? { ...o, shapes: [{ type: 'polygon', vertices: pts }] } : o));
}

/** Make a polygon convex & CCW about its centroid (the format requires it). */
export function convexify(points: Vec2[]): { centre: Vec2; vertices: Vec2[] } {
  const hull = convexHull(points);
  const c = polygonCentroid(hull);
  return { centre: rv(c), vertices: hull.map((q) => rv(sub(q, c))) };
}

// ───────────────────────────── creation ─────────────────────────────

export function ensureMaterial(spec: ChallengeSpec, name: string): ChallengeSpec {
  if (Object.prototype.hasOwnProperty.call(spec.materials, name)) return spec;
  const std = STANDARD_MATERIALS[name] ?? { friction: 0.6, restitution: 0.1, density: 500 };
  return { ...spec, materials: { ...spec.materials, [name]: { ...std } } };
}

export type ObjectVariant = 'crate' | 'ball' | 'static-block' | 'platform' | 'polygon';
export type RegionRole = RegionSpec['role'];

export interface Created { spec: ChallengeSpec; sel: Sel }

export function addTerrainBox(spec: ChallengeSpec, at: Vec2, width = 2, height = 0.5): Created {
  const s = ensureMaterial(spec, 'ground');
  const id = uniqueId('block', usedIds(s));
  const t: TerrainSpec = { id, shape: { type: 'box', width, height }, pose: rp({ x: at.x, y: at.y, angle: 0 }), material: 'ground' };
  return { spec: { ...s, terrain: [...s.terrain, t] }, sel: { kind: 'terrain', id } };
}

/** Terrain from world points: 'polygon' (convexified), 'polyline' (pose at the first point). */
export function addTerrainFromPoints(spec: ChallengeSpec, kind: 'polygon' | 'polyline', worldPts: Vec2[]): Created | null {
  if (kind === 'polygon') {
    if (worldPts.length < 3) return null;
    const { centre, vertices } = convexify(worldPts);
    if (vertices.length < 3) return null;
    const s = ensureMaterial(spec, 'ground');
    const id = uniqueId('rock', usedIds(s));
    const t: TerrainSpec = { id, shape: { type: 'polygon', vertices: vertices.slice(0, 12) }, pose: { x: centre.x, y: centre.y, angle: 0 }, material: 'ground' };
    return { spec: { ...s, terrain: [...s.terrain, t] }, sel: { kind: 'terrain', id } };
  }
  if (worldPts.length < 2) return null;
  const s = ensureMaterial(spec, 'ground');
  const id = uniqueId('ground', usedIds(s));
  const o = worldPts[0];
  const t: TerrainSpec = { id, shape: { type: 'polyline', points: worldPts.slice(0, 400).map((q) => rv(sub(q, o))) }, pose: rp({ x: o.x, y: o.y, angle: 0 }), material: 'ground' };
  return { spec: { ...s, terrain: [...s.terrain, t] }, sel: { kind: 'terrain', id } };
}

export function addHeightfield(spec: ChallengeSpec, at: Vec2, samples = 41, spacing = 0.25): Created {
  const s = ensureMaterial(spec, 'ground');
  const id = uniqueId('hills', usedIds(s));
  const t: TerrainSpec = { id, shape: { type: 'heightfield', heights: Array.from({ length: samples }, () => 0), spacing }, pose: rp({ x: at.x, y: at.y, angle: 0 }), material: 'ground' };
  return { spec: { ...s, terrain: [...s.terrain, t] }, sel: { kind: 'terrain', id } };
}

export function addObject(spec: ChallengeSpec, at: Vec2, variant: ObjectVariant = 'crate'): Created {
  const mat = variant === 'ball' ? 'rubber' : variant === 'platform' || variant === 'static-block' ? 'steel' : 'wood';
  const s = ensureMaterial(spec, mat);
  const prefix = variant === 'ball' ? 'ball' : variant === 'platform' ? 'platform' : variant === 'static-block' ? 'post' : variant === 'polygon' ? 'wedge' : 'crate';
  const id = uniqueId(prefix, usedIds(s));
  const pose = rp({ x: at.x, y: at.y, angle: 0 });
  let o: ObjectSpec;
  switch (variant) {
    case 'ball': o = { id, body: 'dynamic', shapes: [{ type: 'circle', radius: 0.2 }], pose, material: mat, mass: 1, tags: [] }; break;
    case 'static-block': o = { id, body: 'static', shapes: [{ type: 'box', width: 0.3, height: 1.2 }], pose, material: mat }; break;
    case 'platform': o = { id, body: 'kinematic', shapes: [{ type: 'box', width: 1.6, height: 0.2 }], pose, material: mat, motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 1, frequency: 0.25 } }; break;
    case 'polygon': o = { id, body: 'dynamic', shapes: [{ type: 'polygon', vertices: [{ x: -0.3, y: -0.2 }, { x: 0.3, y: -0.2 }, { x: 0, y: 0.3 }] }], pose, material: mat, tags: [] }; break;
    default: o = { id, body: 'dynamic', shapes: [{ type: 'box', width: 0.5, height: 0.5 }], pose, material: mat, mass: 5, tags: ['cargo'] };
  }
  return { spec: { ...s, objects: [...s.objects, o] }, sel: { kind: 'object', id } };
}

export function addRegion(spec: ChallengeSpec, at: Vec2, role: RegionRole = 'target', circle = false): Created {
  const id = uniqueId(role === 'forbidden' ? 'nogo' : role === 'checkpoint' ? 'checkpoint' : role === 'start' ? 'start' : role === 'info' ? 'zone' : 'goal', usedIds(spec));
  const r: RegionSpec = { id, role, shape: circle ? { type: 'circle', radius: 1 } : { type: 'box', width: 2, height: 2 }, pose: rp({ x: at.x, y: at.y, angle: 0 }) };
  return { spec: { ...spec, regions: [...spec.regions, r] }, sel: { kind: 'region', id } };
}

/** The topmost object whose (rough) footprint contains p, if any. */
export function objectAt(spec: ChallengeSpec, p: Vec2): ObjectSpec | null {
  for (let i = spec.objects.length - 1; i >= 0; i--) {
    const o = spec.objects[i];
    const lp = toLocal(o.pose, p);
    for (const sh of o.shapes) {
      if (sh.type === 'circle') { const c = sh.offset ?? { x: 0, y: 0 }; if (dist(lp, c) <= sh.radius) return o; }
      else if (sh.type === 'box') { const q = toLocal(sh.offset, lp); if (Math.abs(q.x) <= sh.width / 2 && Math.abs(q.y) <= sh.height / 2) return o; }
      else if (sh.type === 'polygon') { if (pointInPoly(lp, sh.vertices)) return o; }
    }
  }
  return null;
}
function pointInPoly(p: Vec2, vs: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const a = vs[i], b = vs[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function addMount(spec: ChallengeSpec, at: Vec2): Created {
  const id = uniqueId('mount', usedIds(spec));
  const host = objectAt(spec, at);
  const m: MountSpec = host
    ? { id, on: host.id, position: rv(toLocal(host.pose, at)) }
    : { id, on: 'ground', position: rv(at) };
  return { spec: { ...spec, mounts: [...spec.mounts, m] }, sel: { kind: 'mount', id } };
}

/** A revolute joint at `at` between the object under the point and the ground. Null when no object is there. */
export function addWorldJoint(spec: ChallengeSpec, at: Vec2, kind: WorldJointSpec['kind'] = 'revolute'): Created | null {
  const host = objectAt(spec, at);
  if (!host) return null;
  const id = uniqueId(kind === 'prismatic' ? 'slider' : 'hinge', usedIds(spec));
  const j: WorldJointSpec = { id, kind, a: host.id, b: 'ground', anchorA: rv(toLocal(host.pose, at)), anchorB: rv(at) };
  if (kind === 'prismatic') { j.axis = { x: 1, y: 0 }; j.limits = [-1, 1]; }
  return { spec: { ...spec, joints: [...spec.joints, j] }, sel: { kind: 'joint', id } };
}

// ───────────────────────────── duplicate / delete / rename ─────────────────────────────

export function duplicateEntity(spec: ChallengeSpec, s: Sel, offset: Vec2 = { x: 0.5, y: 0 }): Created | null {
  const ids = usedIds(spec);
  const base = (id: string) => id.replace(/\d+$/, '') || id;
  switch (s.kind) {
    case 'terrain': {
      const t = spec.terrain.find((x) => x.id === s.id); if (!t) return null;
      const id = uniqueId(base(t.id), ids); const p = t.pose ?? ZERO_POSE;
      const c: TerrainSpec = { ...structuredClone(t), id, pose: rp({ ...p, x: p.x + offset.x, y: p.y + offset.y }) };
      return { spec: { ...spec, terrain: [...spec.terrain, c] }, sel: { kind: 'terrain', id } };
    }
    case 'object': {
      const o = spec.objects.find((x) => x.id === s.id); if (!o) return null;
      const id = uniqueId(base(o.id), ids);
      const c: ObjectSpec = { ...structuredClone(o), id, pose: rp({ ...o.pose, x: o.pose.x + offset.x, y: o.pose.y + offset.y }) };
      return { spec: { ...spec, objects: [...spec.objects, c] }, sel: { kind: 'object', id } };
    }
    case 'region': {
      const r = spec.regions.find((x) => x.id === s.id); if (!r) return null;
      const id = uniqueId(base(r.id), ids);
      const c: RegionSpec = { ...structuredClone(r), id, pose: rp({ ...r.pose, x: r.pose.x + offset.x, y: r.pose.y + offset.y }) };
      return { spec: { ...spec, regions: [...spec.regions, c] }, sel: { kind: 'region', id } };
    }
    case 'mount': {
      const m = spec.mounts.find((x) => x.id === s.id); if (!m) return null;
      const id = uniqueId(base(m.id), ids);
      const c: MountSpec = { ...structuredClone(m), id, position: rv(add(m.position, offset)) };
      return { spec: { ...spec, mounts: [...spec.mounts, c] }, sel: { kind: 'mount', id } };
    }
    case 'joint': {
      const j = spec.joints.find((x) => x.id === s.id); if (!j) return null;
      const id = uniqueId(base(j.id), ids);
      return { spec: { ...spec, joints: [...spec.joints, { ...structuredClone(j), id }] }, sel: { kind: 'joint', id } };
    }
    default: return null;
  }
}

/** Delete an entity and everything that structurally depends on it (joints, mounts, attached regions). Expression references are left for the validator to report. */
export function deleteEntity(spec: ChallengeSpec, s: Sel): ChallengeSpec {
  switch (s.kind) {
    case 'terrain': return { ...spec, terrain: spec.terrain.filter((t) => t.id !== s.id) };
    case 'object': return {
      ...spec,
      objects: spec.objects.filter((o) => o.id !== s.id),
      joints: spec.joints.filter((j) => j.a !== s.id && j.b !== s.id),
      mounts: spec.mounts.filter((m) => m.on !== s.id),
      regions: spec.regions.map((r) => (r.attachedTo === s.id ? (({ attachedTo: _drop, ...rest }) => ({ ...rest, pose: regionWorldPose(spec, r) }))(r) : r)),
    };
    case 'region': return { ...spec, regions: spec.regions.filter((r) => r.id !== s.id) };
    case 'mount': return { ...spec, mounts: spec.mounts.filter((m) => m.id !== s.id) };
    case 'joint': return { ...spec, joints: spec.joints.filter((j) => j.id !== s.id) };
    default: return spec;
  }
}

/** Walk an expression tree, transforming every node (bottom-up). */
export function mapExpr(e: unknown, fn: (node: Record<string, unknown>) => Record<string, unknown>): unknown {
  if (typeof e !== 'object' || e === null || Array.isArray(e)) return e;
  const n = e as Record<string, unknown>;
  const args = Array.isArray(n.args) ? n.args.map((a) => mapExpr(a, fn)) : undefined;
  return fn(args ? { ...n, args } : { ...n });
}

/** Rewrite every expression in the spec (objectives, metrics, success, penalties, disqualify). */
export function mapAllExpressions(spec: ChallengeSpec, fn: (node: Record<string, unknown>) => Record<string, unknown>): ChallengeSpec {
  const m = (e: unknown) => mapExpr(e, fn) as ChallengeSpec['success'];
  return {
    ...spec,
    objectives: spec.objectives.map((o) => ({ ...o, expr: m(o.expr) })),
    metrics: Object.fromEntries(Object.entries(spec.metrics).map(([k, x]) => [k, { ...x, expr: m(x.expr) }])),
    success: m(spec.success),
    penalties: spec.penalties.map((p) => ({ ...p, expr: m(p.expr) })),
    disqualify: spec.disqualify.map((d) => ({ ...d, when: m(d.when) })),
  };
}

const ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
export function isValidId(id: string): boolean { return ID_RE.test(id) && !['ground', 'machine', 'terrain'].includes(id); }

/** Rename an entity id and update every reference (joints, mounts, regions, events, variation paths and expressions). */
export function renameEntity(spec: ChallengeSpec, s: Sel, newId: string): ChallengeSpec | null {
  if (s.kind === 'spawn' || s.kind === 'envelope' || newId === s.id) return spec;
  if (!isValidId(newId) || usedIds(spec).has(newId)) return null;
  const old = s.id;
  let out: ChallengeSpec = spec;
  const swap = (x: string) => (x === old ? newId : x);
  switch (s.kind) {
    case 'terrain': out = updateTerrain(out, old, (t) => ({ ...t, id: newId })); break;
    case 'object':
      out = updateObject(out, old, (o) => ({ ...o, id: newId }));
      out = {
        ...out,
        joints: out.joints.map((j) => (j.a === old || j.b === old ? { ...j, a: swap(j.a), b: swap(j.b) } : j)),
        mounts: out.mounts.map((m) => (m.on === old ? { ...m, on: newId } : m)),
        regions: out.regions.map((r) => (r.attachedTo === old ? { ...r, attachedTo: newId } : r)),
        events: out.events.map((e) => {
          const x = e as unknown as Record<string, unknown>;
          if (x.target === old) return { ...e, target: newId } as typeof e;
          if (x.object === old) return { ...e, object: newId } as typeof e;
          return e;
        }),
        variations: { ...out.variations, params: out.variations.params.map((p) => ({ ...p, path: p.path.split(`[${old}]`).join(`[${newId}]`) })) },
      };
      out = mapAllExpressions(out, (n) => renameRefs(n, `object:${old}`, `object:${newId}`));
      break;
    case 'region':
      out = updateRegion(out, old, (r) => ({ ...r, id: newId }));
      out = mapAllExpressions(out, (n) => {
        const r = renameRefs(n, `region:${old}`, `region:${newId}`);
        return r.region === old ? { ...r, region: newId } : r;
      });
      break;
    case 'mount': out = updateMount(out, old, (m) => ({ ...m, id: newId })); out = mapAllExpressions(out, (n) => renameRefs(n, `mount:${old}`, `mount:${newId}`)); break;
    case 'joint':
      out = updateJoint(out, old, (j) => ({ ...j, id: newId }));
      out = mapAllExpressions(out, (n) => (n.joint === old ? { ...n, joint: newId } : n));
      break;
  }
  return out;
}
function renameRefs(n: Record<string, unknown>, from: string, to: string): Record<string, unknown> {
  let r = n;
  for (const k of ['ref', 'a', 'b']) if (r[k] === from) r = { ...r, [k]: to };
  return r;
}

// ───────────────────────────── geometry for rendering ─────────────────────────────

/** Outline points (local frame) of a shape, for drawing and hit testing. Polyline/heightfield are open chains. */
export function shapePoints(sh: ShapeSpec, segments = 28): { pts: Vec2[]; closed: boolean } {
  switch (sh.type) {
    case 'box': {
      const hx = sh.width / 2, hy = sh.height / 2;
      const corners = [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }];
      return { pts: corners.map((c) => toWorld(sh.offset, c)), closed: true };
    }
    case 'circle': {
      const c = sh.offset ?? { x: 0, y: 0 };
      return { pts: Array.from({ length: segments }, (_, i) => ({ x: c.x + sh.radius * Math.cos((i / segments) * 2 * Math.PI), y: c.y + sh.radius * Math.sin((i / segments) * 2 * Math.PI) })), closed: true };
    }
    case 'polygon': return { pts: sh.vertices, closed: true };
    case 'polyline': return { pts: sh.points, closed: false };
    case 'heightfield': return { pts: sh.heights.map((h, i) => ({ x: i * sh.spacing, y: h })), closed: false };
  }
}
