import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  circlePoints, circleUnionArea, convexHull, extrudeShaded, extrudeWatertight, manifoldReport, meshVolume, partArea, partOutline,
  profileArea, signedArea, triangulate,
} from './geometry';
import type { Vec2 } from '../core';
import { sampleGenome } from './testFixtures';

function triArea(outer: Vec2[], holes: Vec2[][], tris: number[]): number {
  const pts = [...outer, ...holes.flat()];
  let a = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const p = pts[tris[i]], q = pts[tris[i + 1]], r = pts[tris[i + 2]];
    const c = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    expect(c).toBeGreaterThanOrEqual(-1e-12); // CCW
    a += c / 2;
  }
  return a;
}

describe('geometry', () => {
  it('outlines are CCW with sensible areas', () => {
    for (const p of sampleGenome().parts) {
      const o = partOutline(p, { segments: 128 });
      expect(o.length).toBeGreaterThanOrEqual(3);
      expect(signedArea(o)).toBeGreaterThan(0);
      if (p.kind !== 'cam') expect(Math.abs(signedArea(o) - partArea(p)) / partArea(p)).toBeLessThan(0.01);
      else expect(signedArea(o)).toBeGreaterThanOrEqual(partArea(p) * 0.99); // hull ⊇ union of discs
    }
  });

  it('rounded beams are stadiums', () => {
    const o = partOutline({ id: 'b', kind: 'beam', x: 0, y: 0, angle: 0, density: 100, friction: 0, restitution: 0, layer: 0, length: 1, thickness: 0.1 }, { roundedBeamEnds: true, segments: 256 });
    expect(signedArea(o)).toBeCloseTo(1 * 0.1 + Math.PI * 0.05 * 0.05, 4);
  });

  it('circle union area', () => {
    expect(circleUnionArea(1, 1, 3)).toBeCloseTo(2 * Math.PI);
    expect(circleUnionArea(2, 1, 0.5)).toBeCloseTo(4 * Math.PI);
    const mid = circleUnionArea(1, 1, 1);
    expect(mid).toBeGreaterThan(Math.PI);
    expect(mid).toBeLessThan(2 * Math.PI);
  });

  it('triangulates a square with two holes', () => {
    const outer = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 0, y: 2 }];
    const holes = [circlePoints(1, 1, 0.5, 16).reverse(), circlePoints(3, 1, 0.5, 16).reverse()];
    const tris = triangulate(outer, holes);
    expect(triArea(outer, holes, tris)).toBeCloseTo(profileArea(outer, holes), 9);
    const m = extrudeWatertight(outer, holes, 0, 1);
    expect(manifoldReport(m.indices).ok).toBe(true);
    expect(meshVolume(m)).toBeCloseTo(profileArea(outer, holes), 9);
  });

  it('property: convex outline with random disjoint holes triangulates exactly and extrudes watertight', async () => {
    await fc.assert(fc.property(
      fc.array(fc.record({ x: fc.double({ min: -1, max: 1, noNaN: true }), y: fc.double({ min: -1, max: 1, noNaN: true }) }), { minLength: 3, maxLength: 20 }),
      fc.array(fc.record({ u: fc.double({ min: -1, max: 1, noNaN: true }), v: fc.double({ min: -1, max: 1, noNaN: true }), r: fc.double({ min: 0.01, max: 0.3, noNaN: true }) }), { maxLength: 5 }),
      fc.integer({ min: 6, max: 24 }),
      (pts, rawHoles, seg) => {
        const outer = convexHull(pts);
        fc.pre(outer.length >= 3 && signedArea(outer) > 1e-3);
        const cx = outer.reduce((s, p) => s + p.x, 0) / outer.length, cy = outer.reduce((s, p) => s + p.y, 0) / outer.length;
        const holes: Vec2[][] = [];
        const centres: { x: number; y: number; r: number }[] = [];
        for (const h of rawHoles) {
          const c = { x: cx + h.u * 0.5, y: cy + h.v * 0.5, r: h.r };
          let inside = Infinity;
          for (let i = 0; i < outer.length; i++) {
            const a = outer[i], b = outer[(i + 1) % outer.length];
            const l = Math.hypot(b.x - a.x, b.y - a.y);
            inside = Math.min(inside, ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / l);
          }
          if (inside < c.r * 1.2 + 1e-3) continue;
          if (centres.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < q.r + c.r + 1e-3)) continue;
          centres.push(c);
          holes.push(circlePoints(c.x, c.y, c.r, seg).reverse());
        }
        const tris = triangulate(outer, holes);
        expect(Math.abs(triArea(outer, holes, tris) - profileArea(outer, holes))).toBeLessThan(1e-9);
        const m = extrudeWatertight(outer, holes, -0.5, 0.25);
        expect(manifoldReport(m.indices).ok).toBe(true);
        expect(meshVolume(m)).toBeCloseTo(profileArea(outer, holes) * 0.75, 9);
        const s = extrudeShaded(outer, holes, 0, 1);
        expect(s.normals.length).toBe(s.positions.length);
        for (const i of s.indices) expect(i).toBeLessThan(s.positions.length / 3);
      },
    ), { numRuns: 300 });
  });

  it('triangulates non-convex simple polygons (terrain profiles)', () => {
    const top = [0, 0.5, 0.1, 0.8, 0.2, 0.9, 0.05].map((h, i) => ({ x: i * 0.5, y: h }));
    const loop = [{ x: 0, y: -1 }, { x: 3, y: -1 }, ...top.reverse()];
    const tris = triangulate(loop, []);
    expect(triArea(loop, [], tris)).toBeCloseTo(signedArea(loop), 9);
  });
});
