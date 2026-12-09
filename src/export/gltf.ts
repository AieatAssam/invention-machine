/**
 * Binary glTF 2.0 (GLB) writer — hand-rolled so it runs in Node tests and
 * workers without WebGL/three.js.
 *
 * Coordinate mapping: planar x → glTF +X, planar y → glTF +Y (glTF is Y-up),
 * extrusion depth / collision layers → +Z (towards the default camera).
 * Units: metres.
 */
import type { Genome, JointGene, PartGene, Replay, SceneBody, ShapeSpec, Vec2 } from '../core';
import { DISCLAIMER_SHORT, GENERATOR } from './disclaimer';
import {
  circlePoints, cleanLoop, convexHull, extrudeShaded, genomeMass, partMass, partOutline, signedArea, transformPoint, type ShadedMesh,
} from './geometry';
import { clip, utf8Decode, utf8Encode } from './util';

// ───────────────────────────── low-level GLB builder ─────────────────────────────

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
export const GL_FLOAT = 5126;
export const GL_UNSIGNED_SHORT = 5123;
export const GL_UNSIGNED_INT = 5125;
const GL_ARRAY_BUFFER = 34962;
const GL_ELEMENT_ARRAY_BUFFER = 34963;

type AccessorType = 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4';
const COMPONENTS: Record<AccessorType, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface GltfJson {
  asset: { version: string; generator?: string; extras?: Record<string, unknown> };
  scene?: number;
  scenes?: { name?: string; nodes: number[] }[];
  nodes?: any[];
  meshes?: any[];
  materials?: any[];
  accessors?: any[];
  bufferViews?: any[];
  buffers?: { byteLength: number }[];
  animations?: any[];
}

class GlbBuilder {
  json: GltfJson = { asset: { version: '2.0', generator: GENERATOR }, scenes: [], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] };
  private chunks: Uint8Array[] = [];
  private byteLength = 0;
  private materialCache = new Map<string, number>();

  private addBufferView(bytes: Uint8Array, target?: number): number {
    const pad = (4 - (this.byteLength % 4)) % 4;
    if (pad) { this.chunks.push(new Uint8Array(pad)); this.byteLength += pad; }
    const view: Record<string, number> = { buffer: 0, byteOffset: this.byteLength, byteLength: bytes.byteLength };
    if (target) view.target = target;
    this.chunks.push(bytes);
    this.byteLength += bytes.byteLength;
    this.json.bufferViews!.push(view);
    return this.json.bufferViews!.length - 1;
  }

  addFloatAccessor(data: Float32Array, type: AccessorType, opts: { target?: number; minmax?: boolean } = {}): number {
    const comps = COMPONENTS[type];
    const count = data.length / comps;
    const view = this.addBufferView(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), opts.target);
    const acc: Record<string, unknown> = { bufferView: view, componentType: GL_FLOAT, count, type };
    if (opts.minmax !== false) {
      const min = new Array(comps).fill(Infinity), max = new Array(comps).fill(-Infinity);
      for (let i = 0; i < data.length; i++) { const c = i % comps; if (data[i] < min[c]) min[c] = data[i]; if (data[i] > max[c]) max[c] = data[i]; }
      if (count === 0) { min.fill(0); max.fill(0); }
      acc.min = min; acc.max = max;
    }
    this.json.accessors!.push(acc);
    return this.json.accessors!.length - 1;
  }

  addIndexAccessor(indices: readonly number[], vertexCount: number): number {
    const big = vertexCount > 65535;
    const arr = big ? Uint32Array.from(indices) : Uint16Array.from(indices);
    const view = this.addBufferView(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), GL_ELEMENT_ARRAY_BUFFER);
    let min = Infinity, max = -Infinity;
    for (const i of indices) { if (i < min) min = i; if (i > max) max = i; }
    if (!indices.length) { min = 0; max = 0; }
    this.json.accessors!.push({ bufferView: view, componentType: big ? GL_UNSIGNED_INT : GL_UNSIGNED_SHORT, count: indices.length, type: 'SCALAR', min: [min], max: [max] });
    return this.json.accessors!.length - 1;
  }

  material(name: string, rgba: [number, number, number, number], metallic = 0.2, roughness = 0.65): number {
    const key = name + '|' + rgba.join(',');
    const hit = this.materialCache.get(key);
    if (hit !== undefined) return hit;
    const m: Record<string, unknown> = {
      name, doubleSided: false,
      pbrMetallicRoughness: { baseColorFactor: rgba.map((c) => round(c, 4)), metallicFactor: metallic, roughnessFactor: roughness },
    };
    if (rgba[3] < 1) m.alphaMode = 'BLEND';
    this.json.materials!.push(m);
    const idx = this.json.materials!.length - 1;
    this.materialCache.set(key, idx);
    return idx;
  }

  /** Adds a mesh from one or more shaded sub-meshes (one primitive each). Returns mesh index, or -1 if empty. */
  mesh(name: string, prims: { mesh: ShadedMesh; material: number }[]): number {
    const primitives = [];
    for (const { mesh, material } of prims) {
      if (!mesh.indices.length) continue;
      const vc = mesh.positions.length / 3;
      const pos = this.addFloatAccessor(Float32Array.from(mesh.positions), 'VEC3', { target: GL_ARRAY_BUFFER });
      const nrm = this.addFloatAccessor(Float32Array.from(mesh.normals), 'VEC3', { target: GL_ARRAY_BUFFER, minmax: false });
      const idx = this.addIndexAccessor(mesh.indices, vc);
      primitives.push({ attributes: { POSITION: pos, NORMAL: nrm }, indices: idx, material, mode: 4 });
    }
    if (!primitives.length) return -1;
    this.json.meshes!.push({ name, primitives });
    return this.json.meshes!.length - 1;
  }

  node(n: Record<string, unknown>): number {
    this.json.nodes!.push(n);
    return this.json.nodes!.length - 1;
  }

  build(): Uint8Array {
    const bin = new Uint8Array(this.byteLength + ((4 - (this.byteLength % 4)) % 4));
    let off = 0;
    for (const c of this.chunks) { bin.set(c, off); off += c.byteLength; }
    this.json.buffers = [{ byteLength: bin.byteLength }];
    if (!this.json.meshes!.length) delete this.json.meshes;
    if (!this.json.materials!.length) delete this.json.materials;
    if (!this.json.accessors!.length) { delete this.json.accessors; delete this.json.bufferViews; }
    if (bin.byteLength === 0) delete this.json.buffers;
    const jsonBytes = utf8Encode(JSON.stringify(this.json));
    const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
    const jsonLen = jsonBytes.byteLength + jsonPad;
    const total = 12 + 8 + jsonLen + (bin.byteLength ? 8 + bin.byteLength : 0);
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, GLB_MAGIC, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(12, jsonLen, true); dv.setUint32(16, CHUNK_JSON, true);
    out.set(jsonBytes, 20);
    out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLen);
    if (bin.byteLength) {
      const b = 20 + jsonLen;
      dv.setUint32(b, bin.byteLength, true); dv.setUint32(b + 4, CHUNK_BIN, true);
      out.set(bin, b + 8);
    }
    return out;
  }
}

/** Parse a GLB container (header + chunks). Throws on malformed input — intended for tests / tooling. */
export function readGlb(bytes: Uint8Array): { json: GltfJson; bin: Uint8Array | null } {
  if (bytes.byteLength < 20) throw new Error('GLB too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) throw new Error('bad magic');
  if (dv.getUint32(4, true) !== 2) throw new Error('bad version');
  if (dv.getUint32(8, true) !== bytes.byteLength) throw new Error('length mismatch');
  const jl = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== CHUNK_JSON || jl % 4 !== 0 || 20 + jl > bytes.byteLength) throw new Error('bad JSON chunk');
  const json = JSON.parse(utf8Decode(bytes.subarray(20, 20 + jl))) as GltfJson;
  let bin: Uint8Array | null = null;
  const b = 20 + jl;
  if (b < bytes.byteLength) {
    const bl = dv.getUint32(b, true);
    if (dv.getUint32(b + 4, true) !== CHUNK_BIN || bl % 4 !== 0 || b + 8 + bl !== bytes.byteLength) throw new Error('bad BIN chunk');
    bin = bytes.subarray(b + 8, b + 8 + bl);
  }
  return { json, bin };
}

// ───────────────────────────── colours ─────────────────────────────

export const PART_COLORS: Record<PartGene['kind'], string> = {
  beam: '#8a9bb0', plate: '#b8ab8c', wheel: '#3f4148', gear: '#c9a227', cam: '#b4643c', weight: '#5c5f6e', polygon: '#7fa37f',
};
const SOURCE_COLORS = { machine: '#8a9bb0', object: '#d08c3a', terrain: '#6f7d68' } as const;
const IDEALISED_COLOR = '#9b59b6';
const PIN_COLOR = '#d9d9d9';

export function parseHexColor(c: unknown): [number, number, number] | null {
  if (typeof c !== 'string') return null;
  let m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) { const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) { const s = m[1]; return [0, 1, 2].map((i) => parseInt(s[i] + s[i], 16)) as [number, number, number]; }
  return null;
}
function srgbToLinear(c: number): number { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }
function rgba(hex: string, alpha = 1, fallback = '#888888'): [number, number, number, number] {
  const rgb = parseHexColor(hex) ?? parseHexColor(fallback)!;
  return [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2]), alpha];
}
function round(v: number, d: number): number { const p = 10 ** d; return Math.round(v * p) / p; }
function quatZ(angle: number): [number, number, number, number] {
  const h = (Number.isFinite(angle) ? angle : 0) / 2;
  return [0, 0, Math.sin(h), Math.cos(h)];
}

// ───────────────────────────── genome → GLB ─────────────────────────────

export interface GlbOptions {
  /** Extrusion depth per part (m). Default 0.02. */
  thickness?: number;
  /** Gap between collision layers along z (m). Default 0.005. */
  layerGap?: number;
  /** Circle tessellation. Default 48. */
  segments?: number;
  /** Add pins at revolute joints and bars for spring/distance joints. Default true. */
  jointMarkers?: boolean;
}

export function layerZ(layer: number, thickness: number, gap: number): number {
  const l = Number.isFinite(layer) ? Math.min(3, Math.max(0, Math.round(layer))) : 0;
  return l * (thickness + gap);
}

/** Extruded GLB of a genome in its build pose. Each part is a named node with its own mesh and PBR material. */
export function genomeToGlb(genome: Genome, opts: GlbOptions = {}): Uint8Array {
  const t = posOr(opts.thickness, 0.02), gap = nonNegOr(opts.layerGap, 0.005), seg = opts.segments ?? 48;
  const b = new GlbBuilder();
  b.json.asset.extras = {
    disclaimer: DISCLAIMER_SHORT, units: 'metres', genomeId: clip(String(genome.id), 128), name: genome.name ? clip(genome.name, 200) : undefined,
    mass: round(genomeMass(genome), 6), partCount: genome.parts.length, jointCount: genome.joints.length,
  };
  const children: number[] = [];
  const partById = new Map(genome.parts.map((p) => [p.id, p] as const));
  for (const part of genome.parts) {
    const outline = partOutline(part, { segments: seg });
    if (outline.length < 3) continue;
    const mat = b.material(`${part.kind}`, rgba(PART_COLORS[part.kind] ?? '#888888'), part.kind === 'gear' ? 0.7 : 0.25, 0.55);
    const mesh = b.mesh(clip(`part:${part.id}`, 160), [{ mesh: extrudeShaded(outline, [], 0, t), material: mat }]);
    if (mesh < 0) continue;
    children.push(b.node({
      name: clip(`part:${part.id} (${part.kind})`, 160), mesh,
      translation: [part.x, part.y, layerZ(part.layer, t, gap)], rotation: quatZ(part.angle),
      extras: { partId: clip(part.id, 128), kind: part.kind, layer: part.layer, density: part.density, mass: round(partMass(part), 6), idealised: part.kind === 'gear' },
    }));
  }
  if (opts.jointMarkers !== false) {
    const pinMat = b.material('pin', rgba(PIN_COLOR), 0.8, 0.3);
    const idealMat = b.material('idealised', rgba(IDEALISED_COLOR, 0.6), 0, 0.8);
    for (const j of genome.joints) {
      const m = jointMarkerMesh(genome, j, partById, t, gap, seg);
      if (!m) continue;
      const mesh = b.mesh(clip(`joint:${j.id}`, 160), [{ mesh: m.mesh, material: m.idealised ? idealMat : pinMat }]);
      if (mesh >= 0) children.push(b.node({ name: clip(`joint:${j.id} (${j.kind})`, 160), mesh, extras: { jointId: clip(j.id, 128), kind: j.kind, idealised: m.idealised } }));
    }
  }
  const root = b.node({ name: clip(`machine:${genome.name ?? genome.id}`, 200), children });
  b.json.scenes!.push({ name: 'machine', nodes: [root] });
  b.json.scene = 0;
  return b.build();
}

function jointMarkerMesh(g: Genome, j: JointGene, parts: Map<string, PartGene>, t: number, gap: number, seg: number): { mesh: ShadedMesh; idealised: boolean } | null {
  const endPart = (ref: JointGene['a']) => ('part' in ref ? parts.get(ref.part) : undefined);
  const pa = endPart(j.a), pb = endPart(j.b);
  const wa = pa ? transformPoint(pa, j.anchorA) : null;
  const wb = pb ? transformPoint(pb, j.anchorB) : null;
  const layers = [pa?.layer, pb?.layer].filter((l): l is number => typeof l === 'number');
  if (!layers.length) return null;
  const zLo = layerZ(Math.min(...layers), t, gap) - t * 0.25;
  const zHi = layerZ(Math.max(...layers), t, gap) + t * 1.25;
  if (j.kind === 'revolute' || j.kind === 'weld' || j.kind === 'prismatic') {
    const c = wa ?? wb!;
    const r = Math.max(0.004, Math.min(0.015, t * 0.4));
    const outline = j.kind === 'weld'
      ? [{ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y - r }, { x: c.x + r, y: c.y + r }, { x: c.x - r, y: c.y + r }]
      : circlePoints(c.x, c.y, r, Math.max(12, seg / 2));
    return { mesh: extrudeShaded(outline, [], zLo, zHi), idealised: false };
  }
  // spring / distance: thin bar between anchors (massless, idealised)
  if (!wa || !wb) return null;
  const dx = wb.x - wa.x, dy = wb.y - wa.y, len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;
  const w = Math.max(0.002, t * 0.15), nx = (-dy / len) * w, ny = (dx / len) * w;
  const outline = [{ x: wa.x - nx, y: wa.y - ny }, { x: wb.x - nx, y: wb.y - ny }, { x: wb.x + nx, y: wb.y + ny }, { x: wa.x + nx, y: wa.y + ny }];
  const zm = (zLo + zHi) / 2;
  return { mesh: extrudeShaded(outline, [], zm - w, zm + w), idealised: true };
}

// ───────────────────────────── replay → animated GLB ─────────────────────────────

export interface ReplayGlbOptions extends GlbOptions {
  /** Keep at most this many keyframes (uniformly decimated). Default 3000. */
  maxFrames?: number;
  /** Include terrain bodies. Default true. */
  includeTerrain?: boolean;
}

/** Outline loops (in the body's local frame) for a ShapeSpec. Terrain polylines become thin segment slabs. */
export function shapeOutlines(shape: ShapeSpec, segments = 32): Vec2[][] {
  if (!shape || typeof shape !== 'object') return [];
  switch (shape.type) {
    case 'box': {
      const w = shape.width, h = shape.height;
      if (!(w > 0 && h > 0)) return [];
      const off = shape.offset ?? { x: 0, y: 0, angle: 0 };
      const pose = { x: off.x ?? 0, y: off.y ?? 0, angle: off.angle ?? 0 };
      return [[{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }].map((p) => transformPoint(pose, p))];
    }
    case 'circle':
      return shape.radius > 0 ? [circlePoints(shape.offset?.x ?? 0, shape.offset?.y ?? 0, shape.radius, segments)] : [];
    case 'polygon': {
      const h = convexHull(shape.vertices ?? []);
      return h.length >= 3 && Math.abs(signedArea(h)) > 1e-12 ? [h] : [];
    }
    case 'polyline':
      return slabs(shape.points ?? []);
    case 'heightfield': {
      const hs = shape.heights ?? [];
      if (!(shape.spacing > 0)) return [];
      // closed profile down to a floor below the lowest sample
      const finite = hs.filter(Number.isFinite);
      if (finite.length < 2) return [];
      const floor = Math.min(...finite) - Math.max(0.1, shape.spacing);
      const top = hs.map((h, i) => ({ x: i * shape.spacing, y: Number.isFinite(h) ? h : floor + 0.01 }));
      const loop = cleanLoop([{ x: 0, y: floor }, { x: (hs.length - 1) * shape.spacing, y: floor }, ...top.reverse()]);
      return loop.length >= 3 ? [signedArea(loop) < 0 ? loop.reverse() : loop] : [];
    }
    default:
      return [];
  }
}

function slabs(points: Vec2[], w = 0.03): Vec2[][] {
  const out: Vec2[][] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
    if (!(l > 1e-9) || !Number.isFinite(l)) continue;
    const nx = (-dy / l) * (w / 2), ny = (dx / l) * (w / 2);
    out.push([{ x: a.x - nx, y: a.y - ny }, { x: b.x - nx, y: b.y - ny }, { x: b.x + nx, y: b.y + ny }, { x: a.x + nx, y: a.y + ny }]);
  }
  return out;
}

function bodyColor(body: SceneBody): string {
  if (parseHexColor(body.color)) return body.color!;
  if (body.source === 'machine' && body.partKind && PART_COLORS[body.partKind]) return PART_COLORS[body.partKind];
  return SOURCE_COLORS[body.source] ?? '#888888';
}

/**
 * Replay → GLB with one baked animation ("replay"): a translation and a
 * rotation channel per moving body, LINEAR interpolation, time in seconds.
 */
export function replayToGlb(replay: Replay, opts: ReplayGlbOptions = {}): Uint8Array {
  const t = posOr(opts.thickness, 0.02), gap = nonNegOr(opts.layerGap, 0.005), seg = opts.segments ?? 32;
  const bodies = Array.isArray(replay.scene?.bodies) ? replay.scene.bodies : [];
  const nb = bodies.length;
  const frameCountRaw = Math.max(0, Math.floor(replay.frameCount || 0));
  const fc = Math.min(frameCountRaw, nb > 0 ? Math.floor((replay.transforms?.length ?? 0) / (nb * 3)) : 0);
  const maxFrames = Math.max(2, Math.floor(opts.maxFrames ?? 3000));
  const stride = fc > maxFrames ? Math.ceil(fc / maxFrames) : 1;
  const frames: number[] = [];
  for (let f = 0; f < fc; f += stride) frames.push(f);
  if (fc > 0 && frames[frames.length - 1] !== fc - 1) frames.push(fc - 1);
  const dt = Number.isFinite(replay.frameDt) && replay.frameDt > 0 ? replay.frameDt : 1 / 30;

  const b = new GlbBuilder();
  b.json.asset.extras = {
    disclaimer: DISCLAIMER_SHORT, units: 'metres', challengeId: clip(String(replay.scene?.challengeId ?? ''), 128),
    genomeId: replay.scene?.genomeId == null ? null : clip(String(replay.scene.genomeId), 128),
    seed: replay.seed, variationIndex: replay.variationIndex, frameDt: dt, frameCount: fc, keyframes: frames.length,
  };
  const stackTop = layerZ(3, t, gap) + t;
  const tr = replay.transforms;
  const sample = (f: number, i: number, c: number): number => {
    // hold last finite value backwards in time (NaN-safe)
    for (let k = f; k >= 0; k--) { const v = tr[(k * nb + i) * 3 + c]; if (Number.isFinite(v)) return v; }
    return 0;
  };
  const children: number[] = [];
  const animated: { node: number; index: number; z: number }[] = [];
  for (let i = 0; i < nb; i++) {
    const body = bodies[i];
    if (!body || (body.source === 'terrain' && opts.includeTerrain === false)) continue;
    const loops = (Array.isArray(body.shapes) ? body.shapes : []).flatMap((s) => shapeOutlines(s, seg));
    let z0: number, z1: number, z = 0;
    if (body.source === 'machine') { z = layerZ(body.layer, t, gap); z0 = 0; z1 = t; }
    else { z0 = -gap; z1 = stackTop + gap; }
    const merged = mergeShaded(loops.map((l) => extrudeShaded(l, [], z0, z1)));
    const color = bodyColor(body);
    const alpha = body.source === 'terrain' ? 1 : 1;
    const mat = b.material(`${body.source}:${color}`, rgba(color, alpha), body.source === 'machine' ? 0.25 : 0.05, 0.7);
    const mesh = b.mesh(clip(`${body.source}:${body.id}`, 160), [{ mesh: merged, material: mat }]);
    const node: Record<string, unknown> = {
      name: clip(`${body.source}:${body.id}`, 160),
      translation: [fc ? sample(0, i, 0) : 0, fc ? sample(0, i, 1) : 0, z],
      rotation: quatZ(fc ? sample(0, i, 2) : 0),
      extras: { bodyIndex: i, source: body.source, partKind: body.partKind, layer: body.layer, mass: body.mass },
    };
    if (mesh >= 0) node.mesh = mesh;
    const ni = b.node(node);
    children.push(ni);
    if (frames.length >= 2 && body.dynamic !== false && moves(tr, nb, i, fc)) animated.push({ node: ni, index: i, z });
  }
  const root = b.node({ name: 'replay', children });
  b.json.scenes!.push({ name: 'replay', nodes: [root] });
  b.json.scene = 0;

  if (animated.length) {
    const times = Float32Array.from(frames, (f) => f * dt);
    const input = b.addFloatAccessor(times, 'SCALAR');
    const samplers: unknown[] = [], channels: unknown[] = [];
    for (const a of animated) {
      const T = new Float32Array(frames.length * 3), R = new Float32Array(frames.length * 4);
      let prev: [number, number, number, number] | null = null;
      frames.forEach((f, k) => {
        T[k * 3] = sample(f, a.index, 0); T[k * 3 + 1] = sample(f, a.index, 1); T[k * 3 + 2] = a.z;
        const q = quatZ(sample(f, a.index, 2));
        if (prev && prev[2] * q[2] + prev[3] * q[3] < 0) { q[2] = -q[2]; q[3] = -q[3]; } // shortest-path continuity
        R.set(q, k * 4); prev = q;
      });
      const to = b.addFloatAccessor(T, 'VEC3', { minmax: false });
      const ro = b.addFloatAccessor(R, 'VEC4', { minmax: false });
      samplers.push({ input, output: to, interpolation: 'LINEAR' }, { input, output: ro, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 2, target: { node: a.node, path: 'translation' } }, { sampler: samplers.length - 1, target: { node: a.node, path: 'rotation' } });
    }
    b.json.animations = [{ name: 'replay', samplers, channels }];
  }
  return b.build();
}

function moves(tr: Float32Array, nb: number, i: number, fc: number): boolean {
  for (let c = 0; c < 3; c++) {
    const v0 = tr[i * 3 + c];
    for (let f = 1; f < fc; f++) if (tr[(f * nb + i) * 3 + c] !== v0) return true;
  }
  return false;
}

function mergeShaded(meshes: ShadedMesh[]): ShadedMesh {
  const out: ShadedMesh = { positions: [], normals: [], indices: [] };
  for (const m of meshes) {
    const base = out.positions.length / 3;
    for (const v of m.positions) out.positions.push(v);
    for (const v of m.normals) out.normals.push(v);
    for (const i of m.indices) out.indices.push(i + base);
  }
  return out;
}

function posOr(v: number | undefined, d: number): number { return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d; }
function nonNegOr(v: number | undefined, d: number): number { return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d; }
