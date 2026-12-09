/**
 * Binary STL export of extruded parts, for prototyping on a 3D printer / laser
 * cutter. Output units default to millimetres (STL itself is unitless; almost
 * every slicer assumes mm). See docs/FABRICATION.md for the assumptions.
 */
import { zipSync } from 'fflate';
import type { Genome, PartGene, Vec2 } from '../core';
import { DISCLAIMER_SHORT, DISCLAIMER_STL } from './disclaimer';
import {
  circlePoints, extrudeWatertight, partOutline, profileArea, transformPoint, type IndexedMesh,
} from './geometry';
import { utf8Encode } from './util';

export interface StlOptions {
  /** Output units per metre of model. Default 1000 (mm). */
  unitScale?: number;
  /** Uniform model scale (e.g. 0.1 for a 1:10 model). Default 1. */
  modelScale?: number;
  /** Plate thickness in OUTPUT units (mm by default). Default 6. */
  thickness?: number;
  /** Z gap between layers in output units, for the combined assembly. Default 1. */
  layerGap?: number;
  /** Cut pin holes at revolute-joint anchors. Default true. */
  pinHoles?: boolean;
  /** Pin diameter in output units. Default 3 (M3 / 3 mm dowel). */
  pinDiameter?: number;
  /** Radial clearance added to the hole radius, output units. Default 0.15. */
  clearance?: number;
  /** Minimum material left around a hole, output units. Holes that do not fit are skipped. Default 1.2. */
  minWall?: number;
  /** Circle tessellation. Default 64. */
  segments?: number;
  /** Beams with rounded ends (material around end holes). Default true. */
  roundedBeamEnds?: boolean;
}

interface ResolvedStl {
  unit: number; thickness: number; gap: number; pinHoles: boolean; holeR: number; minWall: number; segments: number; rounded: boolean;
}

function resolve(o: StlOptions): ResolvedStl {
  const p = (v: number | undefined, d: number, min = 0) => (typeof v === 'number' && Number.isFinite(v) && v > min ? v : d);
  const unit = p(o.unitScale, 1000) * p(o.modelScale, 1);
  return {
    unit,
    thickness: p(o.thickness, 6),
    gap: p(o.layerGap, 1, -1e-12),
    pinHoles: o.pinHoles !== false,
    holeR: p(o.pinDiameter, 3) / 2 + p(o.clearance, 0.15, -1e-12),
    minWall: p(o.minWall, 1.2, -1e-12),
    segments: Math.min(256, Math.max(8, Math.round(p(o.segments, 64)))),
    rounded: o.roundedBeamEnds !== false,
  };
}

export interface PartSolid {
  partId: string;
  kind: PartGene['kind'];
  layer: number;
  mesh: IndexedMesh;
  /** Profile area in output units² (outline minus holes). */
  area: number;
  thickness: number;
  holes: number;
  /** Requested holes that were skipped because they did not fit. */
  skippedHoles: number;
}

/** Revolute anchors per part, in the part's local frame (metres). */
function pinAnchors(g: Genome): Map<string, Vec2[]> {
  const m = new Map<string, Vec2[]>();
  for (const j of g.joints) {
    if (j.kind !== 'revolute') continue;
    for (const [ref, anchor] of [[j.a, j.anchorA], [j.b, j.anchorB]] as const) {
      if (ref && 'part' in ref) {
        const l = m.get(ref.part) ?? [];
        l.push(anchor);
        m.set(ref.part, l);
      }
    }
  }
  return m;
}

/** Distance from p to the boundary of a convex CCW polygon (negative if outside). */
function insideDistance(poly: Vec2[], p: Vec2): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ex = b.x - a.x, ey = b.y - a.y, l = Math.hypot(ex, ey);
    if (l === 0) continue;
    d = Math.min(d, (ex * (p.y - a.y) - ey * (p.x - a.x)) / l);
  }
  return d;
}

/**
 * Build per-part watertight solids. `placement: 'assembly'` puts each part at
 * its build pose with layers stacked in z; 'flat' leaves it in its local frame
 * lying on z = 0 (ready to print).
 */
export function genomeToSolids(genome: Genome, opts: StlOptions = {}, placement: 'assembly' | 'flat' = 'assembly'): PartSolid[] {
  const r = resolve(opts);
  const anchors = r.pinHoles ? pinAnchors(genome) : new Map<string, Vec2[]>();
  const out: PartSolid[] = [];
  for (const part of genome.parts) {
    const local = partOutline(part, { segments: r.segments, roundedBeamEnds: r.rounded });
    if (local.length < 3) continue;
    const outline = local.map((p) => ({ x: p.x * r.unit, y: p.y * r.unit }));
    const holes: Vec2[][] = [];
    const centres: Vec2[] = [];
    let skipped = 0;
    for (const a of anchors.get(part.id) ?? []) {
      const c = { x: a.x * r.unit, y: a.y * r.unit };
      if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) { skipped++; continue; }
      if (centres.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < 1e-9)) continue; // shared anchor: one hole
      const fitsOutline = insideDistance(outline, c) >= r.holeR + r.minWall;
      const fitsOthers = centres.every((q) => Math.hypot(q.x - c.x, q.y - c.y) >= 2 * r.holeR + r.minWall);
      if (!fitsOutline || !fitsOthers) { skipped++; continue; }
      centres.push(c);
      holes.push(circlePoints(c.x, c.y, r.holeR, Math.max(12, Math.round(r.segments / 2))).reverse());
    }
    const pose = placement === 'assembly' ? { x: part.x * r.unit, y: part.y * r.unit, angle: part.angle } : { x: 0, y: 0, angle: 0 };
    const tf = (loop: Vec2[]) => loop.map((p) => transformPoint(pose, p));
    const layer = Number.isFinite(part.layer) ? Math.min(3, Math.max(0, Math.round(part.layer))) : 0;
    const z0 = placement === 'assembly' ? layer * (r.thickness + r.gap) : 0;
    const mesh = extrudeWatertight(tf(outline), holes.map(tf), z0, z0 + r.thickness);
    out.push({ partId: part.id, kind: part.kind, layer, mesh, area: profileArea(outline, holes), thickness: r.thickness, holes: holes.length, skippedHoles: skipped });
  }
  return out;
}

/** Encode triangle meshes as one binary STL (80-byte header, u32 count, 50 bytes per triangle). */
export function meshesToStl(meshes: IndexedMesh[], header = DISCLAIMER_STL): Uint8Array {
  const triCount = meshes.reduce((s, m) => s + m.indices.length / 3, 0);
  const out = new Uint8Array(84 + 50 * triCount);
  const hb = utf8Encode(header.replace(/[^\x20-\x7e]/g, '?')).subarray(0, 80);
  out.fill(0x20, 0, 80);
  out.set(hb, 0);
  // A binary STL header must not begin with "solid" (ASCII STL sniffing).
  if (/^solid/i.test(header)) out.set(utf8Encode('SOLID'), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, triCount, true);
  let o = 84;
  for (const m of meshes) {
    const P = m.positions;
    for (let i = 0; i < m.indices.length; i += 3) {
      const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
      o += 12;
      for (const k of [a, b, c]) {
        dv.setFloat32(o, P[k], true); dv.setFloat32(o + 4, P[k + 1], true); dv.setFloat32(o + 8, P[k + 2], true);
        o += 12;
      }
      dv.setUint16(o, 0, true);
      o += 2;
    }
  }
  return out;
}

/** One binary STL with every part at its assembled position (layers stacked in z). */
export function genomeToStl(genome: Genome, opts: StlOptions = {}): Uint8Array {
  return meshesToStl(genomeToSolids(genome, opts, 'assembly').map((s) => s.mesh));
}

/** Sanitise an id for use as a file name inside a zip. */
export function safeFileName(s: string, fallback = 'part'): string {
  const clean = String(s).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 60);
  return clean || fallback;
}

/**
 * Zip of one flat, print-ready STL per part plus the assembly STL and a
 * README with the disclaimer and per-part hole report.
 */
export function genomeToStlZip(genome: Genome, opts: StlOptions = {}): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const solids = genomeToSolids(genome, opts, 'flat');
  const r = resolve(opts);
  const used = new Set<string>();
  const lines = [
    'Invention Machine - STL export', '', DISCLAIMER_SHORT, '',
    `Units: output units per metre = ${r.unit} (mm when unitScale=1000, modelScale=1).`,
    `Plate thickness ${r.thickness}, pin hole radius ${r.holeR.toFixed(3)} (pin + clearance), min wall ${r.minWall}.`, '',
    'part, kind, layer, holes, skippedHoles, file',
  ];
  solids.forEach((s, i) => {
    let name = `${String(i).padStart(2, '0')}_${safeFileName(s.partId)}_${s.kind}_L${s.layer}.stl`;
    while (used.has(name)) name = 'x' + name;
    used.add(name);
    files[`parts/${name}`] = meshesToStl([s.mesh]);
    lines.push(`${safeFileName(s.partId)}, ${s.kind}, ${s.layer}, ${s.holes}, ${s.skippedHoles}, parts/${name}`);
  });
  files['assembly.stl'] = genomeToStl(genome, opts);
  files['README.txt'] = utf8Encode(lines.join('\n') + '\n');
  return zipSync(files, { level: 6, mtime: new Date('2000-01-01T00:00:00Z') });
}
