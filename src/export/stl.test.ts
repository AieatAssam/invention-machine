import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { unzipSync, strFromU8 } from 'fflate';
import { genomeToSolids, genomeToStl, genomeToStlZip, meshesToStl, safeFileName } from './stl';
import { manifoldReport, meshVolume, partOutline, signedArea } from './geometry';
import { genomeArb, sampleGenome } from './testFixtures';
import type { Genome } from '../core';

interface ParsedStl { header: string; count: number; tris: { n: number[]; v: number[][] }[] }
function parseStl(bytes: Uint8Array): ParsedStl {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = dv.getUint32(80, true);
  expect(bytes.byteLength).toBe(84 + 50 * count);
  const tris = [];
  for (let i = 0; i < count; i++) {
    const o = 84 + i * 50;
    const f = (k: number) => dv.getFloat32(o + k * 4, true);
    tris.push({ n: [f(0), f(1), f(2)], v: [[f(3), f(4), f(5)], [f(6), f(7), f(8)], [f(9), f(10), f(11)]] });
  }
  return { header: new TextDecoder().decode(bytes.subarray(0, 80)), count, tris };
}

/** Weld by exact float32 position, then check manifoldness, normal consistency and volume. */
function checkSolid(stl: ParsedStl) {
  const ids = new Map<string, number>();
  const idx: number[] = [];
  let vol = 0;
  for (const t of stl.tris) {
    for (const v of t.v) {
      const k = v.join(',');
      if (!ids.has(k)) ids.set(k, ids.size);
      idx.push(ids.get(k)!);
    }
    const [a, b, c] = t.v;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(...cr);
    expect(len).toBeGreaterThan(0); // no degenerate triangles
    // stored normal agrees with the winding (right-hand rule)
    expect((cr[0] * t.n[0] + cr[1] * t.n[1] + cr[2] * t.n[2]) / len).toBeGreaterThan(0.999);
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  const m = manifoldReport(idx);
  return { manifold: m.ok, badEdges: m.badEdges, volume: vol };
}

describe('STL export', () => {
  it('binary header carries the disclaimer and does not start with "solid"', () => {
    const s = parseStl(genomeToStl(sampleGenome()));
    expect(s.header).toContain('SIMULATED');
    expect(s.header.startsWith('solid')).toBe(false);
    expect(s.count).toBeGreaterThan(100);
    expect(parseStl(meshesToStl([], 'solid evil')).header.startsWith('solid')).toBe(false);
  });

  it('each part is a watertight solid with outward normals and volume = area × depth', () => {
    const g = sampleGenome();
    const solids = genomeToSolids(g, { thickness: 5 }, 'flat');
    expect(solids).toHaveLength(g.parts.length);
    for (const s of solids) {
      expect(manifoldReport(s.mesh.indices).ok).toBe(true);
      const checked = checkSolid(parseStl(meshesToStl([s.mesh])));
      expect(checked.manifold, s.partId).toBe(true);
      expect(checked.volume).toBeGreaterThan(0);
      expect(meshVolume(s.mesh)).toBeCloseTo(s.area * 5, 3);
      expect(Math.abs(checked.volume - s.area * 5) / (s.area * 5)).toBeLessThan(1e-4); // float32 rounding
      // triangle count: 2 caps of (V + 2H - 2) triangles... + 2 per boundary edge
      const loopVerts = s.mesh.positions.length / 6;
      expect(s.mesh.indices.length / 3).toBe(2 * (loopVerts + 2 * s.holes - 2) + 2 * loopVerts);
    }
  });

  it('cuts pin holes at revolute anchors with clearance, skipping holes that do not fit', () => {
    const g = sampleGenome();
    const solids = genomeToSolids(g, { thickness: 6, pinDiameter: 3, clearance: 0.2, segments: 128 }, 'flat');
    const chassis = solids.find((s) => s.partId === 'chassis')!;
    expect(chassis.holes).toBe(3); // crank, g1, g2 pivots
    expect(chassis.skippedHoles).toBe(1); // the wheel axle anchor lies outside the plate outline
    const outline = partOutline(g.parts[0], { segments: 128 }).map((p) => ({ x: p.x * 1000, y: p.y * 1000 }));
    const holeArea = signedArea(outline) - chassis.area;
    const r = 1.5 + 0.2;
    expect(holeArea / 3).toBeCloseTo(Math.PI * r * r, 0); // polygonal approximation of the hole
    const crank = solids.find((s) => s.partId === 'crank')!;
    expect(crank.holes).toBe(2); // rounded beam ends make room for both pivots
    const none = genomeToSolids(g, { pinHoles: false }, 'flat');
    expect(none.every((s) => s.holes === 0)).toBe(true);
    // A huge pin cannot fit in the 60 mm crank: skipped, not cut through the edge.
    const big = genomeToSolids(g, { pinDiameter: 80 }, 'flat').find((s) => s.partId === 'crank')!;
    expect(big.holes).toBe(0);
    expect(big.skippedHoles).toBe(2);
  });

  it('assembly STL stacks layers in z and every part shell is closed', () => {
    const g = sampleGenome();
    const solids = genomeToSolids(g, { thickness: 4, layerGap: 1 }, 'assembly');
    for (const s of solids) {
      let zmin = Infinity;
      for (let i = 2; i < s.mesh.positions.length; i += 3) zmin = Math.min(zmin, s.mesh.positions[i]);
      expect(zmin).toBeCloseTo(s.layer * 5, 6);
    }
    const total = solids.reduce((t, s) => t + s.mesh.indices.length / 3, 0);
    expect(parseStl(genomeToStl(g, { thickness: 4, layerGap: 1 })).count).toBe(total);
  });

  it('zip contains one STL per part, the assembly and a README', () => {
    const g = sampleGenome();
    g.parts[0].id = '../../etc/passwd';
    g.joints.forEach((j) => { if ('part' in j.a && j.a.part === 'chassis') j.a = { part: g.parts[0].id }; });
    const files = unzipSync(genomeToStlZip(g));
    const names = Object.keys(files);
    expect(names.filter((n) => n.startsWith('parts/') && n.endsWith('.stl'))).toHaveLength(g.parts.length);
    expect(names).toContain('assembly.stl');
    expect(names.every((n) => !n.includes('..'))).toBe(true);
    expect(strFromU8(files['README.txt'])).toContain('NOT a validated');
    for (const n of names.filter((x) => x.startsWith('parts/'))) expect(checkSolid(parseStl(files[n])).manifold).toBe(true);
    expect(safeFileName('a/b\\c:d')).toBe('a_b_c_d');
  });

  it('property: random genomes → every part solid is manifold with volume = area × depth', async () => {
    await fc.assert(fc.property(genomeArb, fc.double({ min: 0.5, max: 20, noNaN: true }), fc.boolean(), (g: Genome, t, holes) => {
      const solids = genomeToSolids(g, { thickness: t, pinHoles: holes, segments: 24 }, 'flat');
      expect(solids).toHaveLength(g.parts.length);
      for (const s of solids) {
        expect(manifoldReport(s.mesh.indices).ok).toBe(true);
        const v = meshVolume(s.mesh);
        expect(Math.abs(v - s.area * t)).toBeLessThan(1e-6 * Math.max(1, s.area * t));
        expect(s.area).toBeGreaterThan(0);
      }
      const stl = parseStl(genomeToStl(g, { thickness: t, segments: 24 }));
      expect(stl.count).toBeGreaterThan(0);
    }), { numRuns: 80 });
  });
});
