/**
 * Three.js geometry builders on top of the pure outlines. All geometries are
 * cached by content key and shared between bodies, viewports-in-sequence and
 * thumbnails; `GeometryCache.dispose()` frees them.
 */
import * as THREE from 'three';
import type { OutlinePiece } from '../geometry/outline';

function toVec2(c: Float32Array): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  const n = c.length / 2;
  for (let i = 0; i < n; i++) {
    const x = c[i * 2], y = c[i * 2 + 1];
    // drop consecutive duplicates — they upset the triangulator
    if (out.length && Math.abs(out[out.length - 1].x - x) < 1e-7 && Math.abs(out[out.length - 1].y - y) < 1e-7) continue;
    out.push(new THREE.Vector2(x, y));
  }
  if (out.length > 2 && out[0].distanceTo(out[out.length - 1]) < 1e-7) out.pop();
  return out;
}

export function pieceToShape(p: OutlinePiece): THREE.Shape {
  const shape = new THREE.Shape(toVec2(p.outer));
  for (const h of p.holes) shape.holes.push(new THREE.Path(toVec2(h)));
  return shape;
}

/**
 * Extrude a piece along z, centred on z = 0, with a small edge bevel that
 * keeps the nominal outline (bevelOffset = -bevelSize). Returns a
 * non-indexed BufferGeometry with normals and a bounding sphere.
 */
export function extrudePiece(p: OutlinePiece, depth: number, bevel: number): THREE.BufferGeometry {
  const shape = pieceToShape(p);
  const b = Math.max(0, Math.min(bevel, depth * 0.3));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(1e-4, depth - 2 * b),
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b,
    bevelOffset: -b,
    bevelSegments: 1,
    curveSegments: 1,
    steps: 1,
  });
  geo.translate(0, 0, -(depth - 2 * b) / 2);
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

/**
 * Crisp edge lines: the outline (outer + holes) drawn on the front and back
 * faces. Cheaper and cleaner than EdgesGeometry on bevelled meshes.
 */
export function pieceEdges(p: OutlinePiece, depth: number, back = true): THREE.BufferGeometry {
  const loops = [p.outer, ...p.holes];
  let segs = 0;
  for (const l of loops) segs += l.length / 2;
  const faces = back ? 2 : 1;
  const pos = new Float32Array(segs * faces * 6);
  let o = 0;
  const zs = back ? [depth / 2, -depth / 2] : [depth / 2];
  for (const z of zs) {
    for (const l of loops) {
      const n = l.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        pos[o++] = l[i * 2]; pos[o++] = l[i * 2 + 1]; pos[o++] = z;
        pos[o++] = l[j * 2]; pos[o++] = l[j * 2 + 1]; pos[o++] = z;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeBoundingSphere();
  return g;
}

function keyOf(p: OutlinePiece, depth: number, bevel: number): string {
  let h = 2166136261 >>> 0;
  const mix = (v: number) => { h ^= Math.round(v * 1e5) | 0; h = Math.imul(h, 16777619) >>> 0; };
  const arr = (a: Float32Array) => { mix(a.length); for (let i = 0; i < a.length; i++) mix(a[i]); };
  arr(p.outer);
  for (const hole of p.holes) arr(hole);
  return `${h.toString(36)}:${p.outer.length}:${p.holes.length}:${depth.toFixed(5)}:${bevel.toFixed(5)}`;
}

export interface CachedPiece { mesh: THREE.BufferGeometry; edges: THREE.BufferGeometry }

export class GeometryCache {
  private map = new Map<string, CachedPiece>();
  get size(): number { return this.map.size; }

  get(p: OutlinePiece, depth: number, bevel: number): CachedPiece {
    const k = keyOf(p, depth, bevel);
    let c = this.map.get(k);
    if (!c) {
      c = { mesh: extrudePiece(p, depth, bevel), edges: pieceEdges(p, depth + 0.0002) };
      this.map.set(k, c);
    }
    return c;
  }

  dispose(): void {
    for (const c of this.map.values()) { c.mesh.dispose(); c.edges.dispose(); }
    this.map.clear();
  }
}

/** Write a helix coil between two 3D points into a pre-sized position array (allocation-free). */
export function writeCoil(
  out: Float32Array, ax: number, ay: number, bx: number, by: number, z: number,
  radius: number, turns: number, lead = 0.1,
): void {
  const n = out.length / 3;
  const dx = bx - ax, dy = by - ay;
  const L = Math.hypot(dx, dy) || 1e-6;
  const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    let px: number, py: number, pz = z;
    if (t <= lead || t >= 1 - lead) {
      px = ax + dx * t; py = ay + dy * t;
    } else {
      const u = (t - lead) / (1 - 2 * lead);
      const ph = u * turns * Math.PI * 2;
      const env = Math.min(1, Math.min(u, 1 - u) * 12); // ease into the coil
      px = ax + dx * t + nx * Math.sin(ph) * radius * env;
      py = ay + dy * t + ny * Math.sin(ph) * radius * env;
      pz = z + Math.cos(ph) * radius * env - radius * env * 0;
    }
    out[i * 3] = px; out[i * 3 + 1] = py; out[i * 3 + 2] = pz;
  }
}
