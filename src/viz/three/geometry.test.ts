import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bodyOutline } from '../geometry/outline';
import { extrudePiece, GeometryCache, pieceEdges, writeCoil } from './geometry';
import { FIXTURE_SCENE } from '../demo/fixture';
import type { VizBody } from '../types';

describe('three geometry builders', () => {
  it('extrudes every fixture piece into a valid, non-degenerate buffer', () => {
    for (const b of FIXTURE_SCENE.bodies as VizBody[]) {
      const o = bodyOutline(b);
      for (const p of o.pieces) {
        const depth = 0.04;
        const g = extrudePiece(p, depth, 0.004);
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        expect(pos.count, b.id).toBeGreaterThan(12);
        expect(pos.count % 3).toBe(0);
        for (let i = 0; i < pos.array.length; i++) expect(Number.isFinite(pos.array[i])).toBe(true);
        expect(g.getAttribute('normal')).toBeTruthy();
        const bb = g.boundingBox!;
        expect(bb.max.z - bb.min.z).toBeCloseTo(depth, 5);
        expect(bb.max.z + bb.min.z).toBeCloseTo(0, 5); // centred on z = 0
        expect(bb.max.x - bb.min.x).toBeGreaterThan(1e-3);
        expect(bb.max.y - bb.min.y).toBeGreaterThan(1e-3);
        // triangle area sum ≈ 2 faces + walls (> 0)
        let area = 0;
        const a = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
        for (let i = 0; i < pos.count; i += 3) {
          a.fromBufferAttribute(pos, i); c.fromBufferAttribute(pos, i + 1); d.fromBufferAttribute(pos, i + 2);
          area += c.sub(a).cross(d.sub(a)).length() / 2;
        }
        expect(area).toBeGreaterThan(0);
        const e = pieceEdges(p, depth);
        expect((e.getAttribute('position') as THREE.BufferAttribute).count).toBe((p.outer.length / 2 + p.holes.reduce((s, h) => s + h.length / 2, 0)) * 4);
        g.dispose(); e.dispose();
      }
    }
  });

  it('caches identical pieces', () => {
    const cache = new GeometryCache();
    const b = FIXTURE_SCENE.bodies.find((x) => x.partKind === 'wheel')! as VizBody;
    const p1 = bodyOutline(b).pieces[0], p2 = bodyOutline(b).pieces[0];
    expect(cache.get(p1, 0.03, 0.002)).toBe(cache.get(p2, 0.03, 0.002));
    expect(cache.get(p1, 0.05, 0.002)).not.toBe(cache.get(p1, 0.03, 0.002));
    expect(cache.size).toBe(2);
    cache.dispose();
    expect(cache.size).toBe(0);
  });

  it('spring coil starts and ends on the anchors', () => {
    const out = new Float32Array(100 * 3);
    writeCoil(out, 0, 0, 1, 2, 0.1, 0.05, 8);
    expect([out[0], out[1], out[2]]).toEqual([0, 0, expect.closeTo(0.1, 6)]);
    expect(out[297]).toBeCloseTo(1, 6); expect(out[298]).toBeCloseTo(2, 6);
    for (const v of out) expect(Number.isFinite(v)).toBe(true);
  });
});
