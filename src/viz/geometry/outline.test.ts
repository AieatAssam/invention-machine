import { describe, expect, it } from 'vitest';
import type { ShapeSpec } from '../../core';
import { PART_KINDS } from '../../core';
import {
  bodyOutline, convexHull, gearProfile, pointInContour, shapePieces, signedArea, terrainStripPieces, estimateTeeth,
} from './outline';
import { FIXTURE_SCENE } from '../demo/fixture';
import type { VizBody } from '../types';

function finite(c: Float32Array) { for (const v of c) if (!Number.isFinite(v)) return false; return true; }

describe('outline builders', () => {
  const shapes: ShapeSpec[] = [
    { type: 'box', width: 0.4, height: 0.2, offset: { x: 0.1, y: 0, angle: 0.3 } },
    { type: 'circle', radius: 0.25, offset: { x: -0.1, y: 0.2 } },
    { type: 'polygon', vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 0.8 }] },
    { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0.2 }, { x: 2, y: -0.1 }] },
    { type: 'heightfield', heights: [0, 0.1, 0.3, 0.2], spacing: 0.5 },
  ];
  for (const s of shapes) {
    it(`shape ${s.type} → closed, finite, non-degenerate contour`, () => {
      const pieces = shapePieces(s, 'object');
      expect(pieces.length).toBeGreaterThan(0);
      for (const p of pieces) {
        expect(p.outer.length / 2).toBeGreaterThanOrEqual(3);
        expect(finite(p.outer)).toBe(true);
        expect(Math.abs(signedArea(p.outer))).toBeGreaterThan(1e-4);
      }
    });
  }

  it('every part kind in the fixture produces pieces with holes inside the outer contour', () => {
    const kinds = new Set<string>();
    for (const b of FIXTURE_SCENE.bodies as VizBody[]) {
      const o = bodyOutline(b);
      expect(o.pieces.length, b.id).toBeGreaterThan(0);
      expect(o.radius).toBeGreaterThan(0);
      for (const p of o.pieces) {
        expect(finite(p.outer)).toBe(true);
        expect(Math.abs(signedArea(p.outer))).toBeGreaterThan(1e-6);
        for (const h of p.holes) {
          expect(finite(h)).toBe(true);
          // a hole's centroid lies within the outer contour
          let cx = 0, cy = 0;
          for (let i = 0; i < h.length; i += 2) { cx += h[i]; cy += h[i + 1]; }
          cx /= h.length / 2; cy /= h.length / 2;
          expect(pointInContour(p.outer, cx, cy), `${b.id} hole`).toBe(true);
          expect(Math.abs(signedArea(h))).toBeLessThan(Math.abs(signedArea(p.outer)));
        }
      }
      if (b.partKind) kinds.add(b.partKind);
    }
    expect([...kinds].sort()).toEqual([...PART_KINDS].sort());
  });

  it('gear profile has teeth: radial extent spans root..tip and point count scales with teeth', () => {
    const r = 0.2, n = 24;
    const g = gearProfile(r, n);
    let min = Infinity, max = 0;
    for (let i = 0; i < g.length; i += 2) { const d = Math.hypot(g[i], g[i + 1]); min = Math.min(min, d); max = Math.max(max, d); }
    const m = (2 * r) / n;
    expect(max).toBeCloseTo(r + m, 4);
    expect(min).toBeLessThan(r);
    expect(g.length / 2).toBe(n * 14);
    expect(signedArea(g)).toBeGreaterThan(0);
    expect(estimateTeeth(0.3)).toBeGreaterThanOrEqual(8);
  });

  it('convex hull of two circles contains both', () => {
    const pts = [0, 0, 1, 0, 0.5, 2, 0.5, 0.5, -1, 0.2];
    const h = convexHull(pts);
    expect(h.length / 2).toBe(4);
    expect(signedArea(h)).toBeGreaterThan(0);
  });

  it('non-monotonic terrain becomes per-segment slabs', () => {
    const pieces = terrainStripPieces([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0.5, y: 1.2 }]);
    expect(pieces.length).toBe(3);
    for (const p of pieces) expect(Math.abs(signedArea(p.outer))).toBeGreaterThan(0);
  });
});
