import * as THREE from 'three';
import { ACCENT, ENV, FINISH, REGION_COLOR } from '../palette';
import type { Finish } from '../geometry/outline';

/** Shared materials for one viewport. Per-body clones (heat, colour) are tracked and freed by their owners. */
export class Materials {
  readonly finish = {} as Record<Finish, THREE.MeshStandardMaterial>;
  private byColor = new Map<string, THREE.MeshStandardMaterial>();
  readonly edge = new THREE.LineBasicMaterial({ color: ENV.edge, transparent: true, opacity: 0.3, depthWrite: false });
  readonly edgeStrong = new THREE.LineBasicMaterial({ color: ENV.edge, transparent: true, opacity: 0.55, depthWrite: false });
  readonly edgeSelected = new THREE.LineBasicMaterial({ color: ACCENT.cyan, toneMapped: false, depthTest: false, transparent: true, opacity: 1 });
  readonly edgeTerrain = new THREE.LineBasicMaterial({ color: ENV.terrainEdge, transparent: true, opacity: 0.9 });
  /** Section outline of terrain pieces (front face): makes overlapping / adjoining terrain legible. */
  readonly edgeTerrainSoft = new THREE.LineBasicMaterial({ color: ENV.terrainEdge, transparent: true, opacity: 0.45, depthWrite: false });
  /** Outline of pass-through (background) objects. */
  readonly edgeGhost = new THREE.LineBasicMaterial({ color: ENV.edge, transparent: true, opacity: 0.35, depthWrite: false });
  private ghosts = new Map<string, THREE.MeshStandardMaterial>();
  readonly pin = new THREE.MeshStandardMaterial({ color: '#c9d2da', metalness: 0.95, roughness: 0.22 });
  readonly housing = new THREE.MeshStandardMaterial({ color: '#23292f', metalness: 0.6, roughness: 0.45 });
  readonly rail = new THREE.MeshStandardMaterial({ color: '#6f7c88', metalness: 0.9, roughness: 0.3 });
  readonly weld = new THREE.MeshStandardMaterial({ color: '#3a444d', metalness: 0.8, roughness: 0.4 });
  readonly mount = new THREE.MeshStandardMaterial({ color: '#4a555f', metalness: 0.85, roughness: 0.38 });
  readonly ideal = new THREE.LineBasicMaterial({ color: ACCENT.idealised, transparent: true, opacity: 0.9, toneMapped: false });
  readonly idealGhost = new THREE.MeshBasicMaterial({ color: ACCENT.idealised, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false });
  readonly idealDash: THREE.LineDashedMaterial;
  readonly ropeDash: THREE.LineDashedMaterial;
  readonly gearDash: THREE.LineDashedMaterial;
  readonly broken = new THREE.LineBasicMaterial({ color: ACCENT.red, toneMapped: false, depthTest: false });
  readonly selectRing = new THREE.MeshBasicMaterial({ color: ACCENT.cyan, toneMapped: false, depthTest: false, transparent: true, side: THREE.DoubleSide });
  readonly trail = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, toneMapped: false, depthTest: false });
  readonly comLight = new THREE.MeshBasicMaterial({ color: ACCENT.cyan, toneMapped: false, depthTest: false, side: THREE.DoubleSide });
  readonly comDark = new THREE.MeshBasicMaterial({ color: '#0a0d10', toneMapped: false, depthTest: false, side: THREE.DoubleSide });
  readonly regionFill = {} as Record<string, THREE.MeshBasicMaterial>;
  readonly regionEdge = {} as Record<string, THREE.LineBasicMaterial>;
  /** Section-hatch spacing (m) for terrain front faces. */
  readonly hatch = { value: 0.05 };

  constructor(dashUnit: number) {
    for (const k of Object.keys(FINISH) as Finish[]) {
      const f = FINISH[k];
      this.finish[k] = new THREE.MeshStandardMaterial({
        color: f.color, metalness: f.metalness, roughness: f.roughness, envMapIntensity: 0.9,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
    }
    this.finish.terrain.envMapIntensity = 0.3;
    installHatch(this.finish.terrain, this.hatch);
    this.idealDash = new THREE.LineDashedMaterial({ color: ACCENT.idealised, dashSize: dashUnit * 1.6, gapSize: dashUnit * 0.9, transparent: true, opacity: 0.95, toneMapped: false });
    this.ropeDash = new THREE.LineDashedMaterial({ color: ACCENT.idealised, dashSize: dashUnit * 0.5, gapSize: dashUnit * 0.6, transparent: true, opacity: 0.95, toneMapped: false });
    this.gearDash = new THREE.LineDashedMaterial({ color: ACCENT.idealised, dashSize: dashUnit * 0.7, gapSize: dashUnit * 0.7, transparent: true, opacity: 0.7, toneMapped: false, depthTest: false });
    for (const [role, col] of Object.entries(REGION_COLOR)) {
      const strong = role === 'forbidden' || role === 'target';
      this.regionFill[role] = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: role === 'forbidden' ? 0.1 : strong ? 0.06 : 0.025, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
      this.regionEdge[role] = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: strong ? 0.8 : 0.4, toneMapped: false, depthWrite: false });
    }
  }

  forColor(base: Finish, color: string): THREE.MeshStandardMaterial {
    const k = `${base}|${color}`;
    let m = this.byColor.get(k);
    if (!m) { m = this.finish[base].clone(); m.color.set(color); this.byColor.set(k, m); }
    return m;
  }

  /**
   * Background scenery that machine parts pass through (sensor objects, `collidesWithMachine: false`):
   * translucent, no depth writes, so it reads as "behind the working plane", never as a solid the machine clips.
   */
  ghost(color: string): THREE.MeshStandardMaterial {
    let m = this.ghosts.get(color);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, metalness: 0, roughness: 0.9, transparent: true, opacity: 0.28, depthWrite: false });
      this.ghosts.set(color, m);
    }
    return m;
  }

  /** `color` scaled towards black by factor f (0..1), as a hex string. */
  shade(color: string, f: number): string {
    return '#' + new THREE.Color(color).multiplyScalar(f).getHexString();
  }

  setEnvIntensity(v: number): void {
    for (const m of Object.values(this.finish)) m.envMapIntensity = v;
    for (const m of this.byColor.values()) m.envMapIntensity = v;
  }

  dispose(): void {
    const all: THREE.Material[] = [
      ...Object.values(this.finish), ...this.byColor.values(), ...this.ghosts.values(), this.edge, this.edgeStrong, this.edgeSelected, this.edgeTerrain,
      this.edgeTerrainSoft, this.edgeGhost,
      this.pin, this.housing, this.rail, this.weld, this.mount, this.ideal, this.idealGhost, this.idealDash, this.ropeDash,
      this.gearDash, this.broken, this.selectRing, this.trail, this.comLight, this.comDark,
      ...Object.values(this.regionFill), ...Object.values(this.regionEdge),
    ];
    for (const m of all) m.dispose();
    this.byColor.clear();
    this.ghosts.clear();
  }
}

/**
 * Engineering section hatching on faces that point at the viewer (+z):
 * the cut face of the ground reads like a drawing, not a grey slab.
 */
function installHatch(mat: THREE.MeshStandardMaterial, spacing: { value: number }): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHatch = spacing;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHatchPos;\nvarying float vHatchFacing;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvHatchPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvHatchFacing = normalize(mat3(modelMatrix) * objectNormal).z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHatchPos;\nvarying float vHatchFacing;\nuniform float uHatch;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float u0 = (vHatchPos.x + vHatchPos.y) / uHatch;
        // keep the on-screen spacing >= ~7px by doubling the pitch as we zoom out
        float lvl = max(0.0, ceil(log2(max(fwidth(u0), 1e-5) * 7.0)));
        float u = u0 / exp2(lvl);
        float fw = max(fwidth(u), 1e-4);
        float d = abs(fract(u) - 0.5) * 2.0;
        float line = smoothstep(1.0 - 2.2 * fw, 1.0 - 0.6 * fw, d);
        float fade = 1.0;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 2.1 + vec3(0.015), line * fade * step(0.5, vHatchFacing) * 0.55);
      }`);
  };
  mat.customProgramCacheKey = () => 'terrain-hatch';
}
