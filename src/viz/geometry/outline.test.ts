import { describe, expect, it } from 'vitest';
import type { ShapeSpec } from '../../core';
import { PART_KINDS } from '../../core';
import {
  bodyOutline, convexHull, gearProfile, pointInContour, shapePieces, signedArea, terrainStripPieces, estimateTeeth, terrainPlan,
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

describe('terrain plan (ducts / tunnels)', () => {
  // a winding floor (heightfield posed at x = -2), a ceiling 0.7 m above it (polyline), a bedrock slab and a wall
  const floorH = [0, 0, 0.5, 0.5, 0, 0, 0, 0];
  const ceil = [{ x: 0, y: 0.7 }, { x: 1, y: 1.2 }, { x: 2, y: 1.2 }, { x: 3, y: 0.7 }, { x: 4, y: 0.7 }];
  const bodies = [
    { index: 0, source: 'terrain', shapes: [{ type: 'heightfield', heights: floorH, spacing: 1 } as ShapeSpec] },
    { index: 1, source: 'terrain', shapes: [{ type: 'box', width: 10, height: 1 } as ShapeSpec] },
    { index: 2, source: 'terrain', shapes: [{ type: 'polyline', points: ceil } as ShapeSpec] },
    { index: 3, source: 'machine', shapes: [{ type: 'box', width: 1, height: 0.2 } as ShapeSpec] },
  ];
  const poses: Record<number, { x: number; y: number; angle: number }> = { 0: { x: -1, y: 0, angle: 0 }, 1: { x: 0, y: -0.6, angle: 0 }, 2: { x: 0, y: 0, angle: 0 } };

  it('detects the ceiling (another chain runs below it) and ranks walkable ground in front', () => {
    const plan = terrainPlan(bodies, (i) => poses[i] ?? null);
    expect(plan.has(3)).toBe(false); // terrain only
    expect(plan.get(2)!.ceiling).toBeGreaterThan(0.1);
    expect(plan.get(0)!.ceiling).toBeUndefined();
    expect(plan.get(0)!.rank).toBe(0);
    expect(plan.get(2)!.rank).toBeGreaterThan(plan.get(1)!.rank);
    // common floor, in each body's local frame
    expect(plan.get(1)!.floorY! + poses[1].y).toBeCloseTo(plan.get(0)!.floorY! + poses[0].y, 9);
    // deterministic
    expect(JSON.stringify([...terrainPlan(bodies, (i) => poses[i] ?? null)])).toBe(JSON.stringify([...plan]));
  });

  it('a lone ground chain is never a ceiling', () => {
    const plan = terrainPlan([bodies[2]]);
    expect(plan.get(2)!.ceiling).toBeUndefined();
  });

  it('a ceiling is drawn as a band above the chain, leaving the passage below open', () => {
    const [p] = terrainStripPieces(ceil, { ceiling: 0.3 });
    let minY = Infinity, maxY = -Infinity;
    for (let i = 1; i < p.outer.length; i += 2) { minY = Math.min(minY, p.outer[i]); maxY = Math.max(maxY, p.outer[i]); }
    expect(minY).toBeCloseTo(0.7, 6);
    expect(maxY).toBeCloseTo(1.5, 6);
    expect(Math.abs(signedArea(p.outer))).toBeCloseTo(0.3 * 4, 6); // constant-thickness band over a 4 m span
    // the passage (just below the chain) is outside the fill
    expect(pointInContour(p.outer, 2, 1.1)).toBe(false);
    expect(pointInContour(p.outer, 2, 1.3)).toBe(true);
    // a plain fill (old behaviour) would cover it
    const [fill] = terrainStripPieces(ceil, { floorY: -1 });
    expect(pointInContour(fill.outer, 2, 1.1)).toBe(true);
  });
});
