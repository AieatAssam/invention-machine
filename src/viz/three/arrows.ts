/**
 * Instanced overlay primitives: arrows (shaft + head), rings and dots.
 * Each batch is two/one InstancedMesh with a fixed capacity; per-frame
 * updates write straight into the instance matrix arrays (no allocation).
 */
import * as THREE from 'three';

const shaftGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, false).translate(0, 0.5, 0);
const headGeo = new THREE.ConeGeometry(1, 1, 14, 1, false).translate(0, -0.5, 0);
const ringGeo = new THREE.RingGeometry(0.86, 1, 48, 1);
const discGeo = new THREE.CircleGeometry(1, 20);

/** Dispose the module-level shared primitive geometries (call only at app teardown). */
export function disposeSharedPrimitives(): void {
  shaftGeo.dispose(); headGeo.dispose(); ringGeo.dispose(); discGeo.dispose();
}

function writeZRot(arr: Float32Array, o: number, c: number, s: number, sx: number, sy: number, sz: number, x: number, y: number, z: number): void {
  arr[o] = c * sx; arr[o + 1] = s * sx; arr[o + 2] = 0; arr[o + 3] = 0;
  arr[o + 4] = -s * sy; arr[o + 5] = c * sy; arr[o + 6] = 0; arr[o + 7] = 0;
  arr[o + 8] = 0; arr[o + 9] = 0; arr[o + 10] = sz; arr[o + 11] = 0;
  arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z; arr[o + 15] = 1;
}

export class ArrowBatch {
  readonly group = new THREE.Group();
  readonly shafts: THREE.InstancedMesh;
  readonly heads: THREE.InstancedMesh;
  private n = 0;
  private colorTmp = new THREE.Color();

  constructor(readonly capacity: number, color: string, opacity = 1, perInstanceColor = false) {
    const mat = new THREE.MeshBasicMaterial({ color: perInstanceColor ? 0xffffff : color, transparent: opacity < 1, opacity, toneMapped: false, depthTest: false });
    this.shafts = new THREE.InstancedMesh(shaftGeo, mat, capacity);
    this.heads = new THREE.InstancedMesh(headGeo, mat, capacity);
    for (const m of [this.shafts, this.heads]) {
      m.count = 0; m.frustumCulled = false; m.renderOrder = 900;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (perInstanceColor) {
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
        m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      }
      this.group.add(m);
    }
  }

  begin(): void { this.n = 0; }

  /** Arrow from (x,y,z) along (dx,dy) in the xy-plane. `width` = shaft radius. */
  add(x: number, y: number, z: number, dx: number, dy: number, width: number, color?: { r: number; g: number; b: number }): void {
    if (this.n >= this.capacity) return;
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-6) || !Number.isFinite(len)) return;
    const ux = dx / len, uy = dy / len;
    // rotate +y onto (ux, uy): c = uy, s = -ux
    const c = uy, s = -ux;
    const head = Math.min(len * 0.45, width * 5.5);
    const i = this.n++;
    writeZRot(this.shafts.instanceMatrix.array as Float32Array, i * 16, c, s, width, Math.max(len - head * 0.9, 1e-4), width, x, y, z);
    writeZRot(this.heads.instanceMatrix.array as Float32Array, i * 16, c, s, width * 2.6, head, width * 2.6, x + dx, y + dy, z);
    if (color && this.shafts.instanceColor) {
      this.colorTmp.setRGB(color.r, color.g, color.b);
      this.shafts.setColorAt(i, this.colorTmp);
      this.heads.setColorAt(i, this.colorTmp);
    }
  }

  end(): void {
    for (const m of [this.shafts, this.heads]) {
      m.count = this.n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void { (this.shafts.material as THREE.Material).dispose(); this.shafts.dispose(); this.heads.dispose(); }
}

/** Flat rings or discs in the xy-plane (force gauges, contact dots). */
export class DiscBatch {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  private colorTmp = new THREE.Color();
  constructor(readonly capacity: number, kind: 'ring' | 'disc', color: string, opacity = 1, perInstanceColor = false) {
    const mat = new THREE.MeshBasicMaterial({ color: perInstanceColor ? 0xffffff : color, transparent: opacity < 1, opacity, toneMapped: false, depthTest: false, side: THREE.DoubleSide });
    this.mesh = new THREE.InstancedMesh(kind === 'ring' ? ringGeo : discGeo, mat, capacity);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.renderOrder = 901;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (perInstanceColor) {
      this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
  }
  begin(): void { this.n = 0; }
  add(x: number, y: number, z: number, r: number, color?: { r: number; g: number; b: number }): void {
    if (this.n >= this.capacity || !(r > 0)) return;
    const i = this.n++;
    writeZRot(this.mesh.instanceMatrix.array as Float32Array, i * 16, 1, 0, r, r, r, x, y, z);
    if (color && this.mesh.instanceColor) { this.colorTmp.setRGB(color.r, color.g, color.b); this.mesh.setColorAt(i, this.colorTmp); }
  }
  end(): void {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  dispose(): void { (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); }
}
