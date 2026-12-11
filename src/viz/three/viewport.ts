/**
 * LabViewport — the main Three.js instrument view.
 *
 * Planar physics (x right, y up) rendered as extruded solids; collision
 * layers map to depth so crossing linkages sit on visibly different planes.
 * Framework-agnostic: give it a container element (preferred — allows
 * antialias changes by swapping the canvas) or a canvas.
 *
 * Render-on-demand: nothing is drawn unless something changed (frame,
 * camera, overlay, resize). No rAF runs while idle or while the tab is
 * hidden. setFrame() is allocation-free.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Frame, Replay, SceneDescription } from '../../core';
import { bodyOutline, terrainPlan, terrainPoints, type BodyOutline, type TerrainPlanEntry } from '../geometry/outline';
import { createFrame, layerZ, localToWorld, machineCom, poseToMatrix, sampleReplay } from '../frameMath';
import { ACCENT, REGION_COLOR, heatColor, logScale, ENV } from '../palette';
import { DEFAULT_OVERLAYS, type HudData, type OverlayOptions, type PickResult, type Quality, type VizBody, type VizJoint } from '../types';
import { fillHud, newHud } from '../hud';
import { GeometryCache, pieceEdges, writeCoil } from './geometry';
import { Materials } from './materials';
import { LabelFactory } from './labels';
import { createBackplane, createShadowCatcher, niceStep } from './grid';
import { ArrowBatch, DiscBatch } from './arrows';
import { CameraRig, type ViewMode } from './cameraRig';
import { webglSupported } from '../webgl';

export interface LabViewportOptions {
  quality?: Quality;
  /** Attach mouse/touch controls (default true). */
  interactive?: boolean;
  overlays?: Partial<OverlayOptions>;
  mode?: ViewMode;
  /** Keep the drawing buffer (needed only for async readback). */
  preserveDrawingBuffer?: boolean;
  /**
   * Image-based lighting (PMREM room environment). Built lazily after the first
   * frame, in an idle callback, so it never blocks construction. 'auto' (default):
   * on for hardware GPUs and for quality 'high'; off for software GL at lower
   * qualities (where PMREM costs seconds) — a brighter hemisphere/fill rig stands in.
   */
  environment?: 'auto' | 'on' | 'off';
}

export type CameraMode = 'follow' | 'scene' | 'free';

const QUALITY: Record<Quality, { pr: number; shadows: boolean; aa: boolean; map: number }> = {
  low: { pr: 1, shadows: false, aa: false, map: 0 },
  medium: { pr: 1.5, shadows: true, aa: true, map: 1024 },
  high: { pr: 2, shadows: true, aa: true, map: 2048 },
};

interface BodyView {
  body: VizBody;
  outline: BodyOutline;
  group: THREE.Group;
  meshes: THREE.Mesh[];
  edges: THREE.LineSegments[];
  baseMats: THREE.Material[];
  heatMat: THREE.MeshStandardMaterial | null;
  z: number;
}

interface JointView {
  joint: VizJoint;
  group: THREE.Group;
  zA: number; zB: number; zFront: number;
  motorMat: THREE.MeshBasicMaterial | null;
  motorRing: THREE.Mesh | null;
  rail: THREE.Group | null;
  carriage: THREE.Object3D | null;
  line: THREE.Line | null;
  linePos: Float32Array | null;
  lineDist: Float32Array | null;
  brokenMark: THREE.LineSegments;
}

interface RegionView { region: SceneDescription['regions'][number]; group: THREE.Group; host: number }

export class LabViewport {
  /** True when a WebGL (1 or 2) context can be created. Cached. */
  static isSupported(): boolean { return webglSupported(); }

  canvas: HTMLCanvasElement;
  renderer!: THREE.WebGLRenderer;
  readonly container: HTMLElement | null;

  onSelect: ((p: PickResult | null) => void) | null = null;
  /** Energy / measurement HUD data (reused object). Fired from setFrame when overlays.energy. */
  onHud: ((h: HudData) => void) | null = null;
  onContextLost: (() => void) | null = null;
  onContextRestored: (() => void) | null = null;
  /** Called after every rendered frame (for FPS meters). */
  onRender: (() => void) | null = null;
  /** Camera mode changed ('follow' | 'scene' | 'free'), e.g. the user panned away. */
  onViewChange: ((mode: CameraMode) => void) | null = null;

  private root = new THREE.Scene();
  private world = new THREE.Group();
  private overlayGroup = new THREE.Group();
  private rig = new CameraRig();
  private geo = new GeometryCache();
  private mats: Materials;
  private labels = new LabelFactory();
  private quality: Quality;
  private overlays: OverlayOptions;
  private interactive: boolean;
  private preserve: boolean;

  private scene: SceneDescription | null = null;
  private frame: Frame | null = null;
  private scratch: Frame | null = null;
  private bodies: BodyView[] = [];
  private joints: JointView[] = [];
  private regions: RegionView[] = [];
  private gearLinks: { line: THREE.Line; pos: Float32Array; dist: Float32Array; a: number; b: number; label: THREE.Sprite | null }[] = [];
  private stress = new Float32Array(0);

  // scene metrics
  private sizeRef = 0.3;
  private pitch = 0.05;
  private partDepth = 0.03;
  private forceRef = 1;
  private velScale = 0.2;
  private contentBox: [number, number, number, number] = [-1, -1, 1, 1];

  // environment
  private backplane = createBackplane();
  private shadowCatcher = createShadowCatcher();
  private keyLight = new THREE.DirectionalLight('#ffffff', 2.2);
  private rimLight = new THREE.DirectionalLight('#9fd8ff', 0.9);
  private hemi = new THREE.HemisphereLight('#b8cde0', '#0a0c0f', 0.55);
  /** Soft front fill used when there is no environment map. */
  private fillLight = new THREE.DirectionalLight('#dce8f4', 0);
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private envMode: 'auto' | 'on' | 'off';
  private envScheduled = 0;
  private softwareGL = false;
  private tickGroup = new THREE.Group();

  // overlays
  private velArrows = new ArrowBatch(256, ACCENT.cyan, 0.95);
  private contactArrows = new ArrowBatch(64, '#dff6ff', 0.95);
  private contactDots = new DiscBatch(64, 'disc', '#dff6ff', 1);
  private forceRings = new DiscBatch(160, 'ring', '#ffffff', 0.95, true);
  private com = new THREE.Group();
  private trail: THREE.Line;
  private trailPos: Float32Array;
  private trailCol: Float32Array;
  private trailCount = 0;
  private readonly trailCap = 400;
  private selRing: THREE.Mesh;

  // joint glyph primitives
  private pinGeo = new THREE.CylinderGeometry(1, 1, 1, 24).rotateX(Math.PI / 2);
  private capGeo = new THREE.CylinderGeometry(1, 1, 1, 32).rotateX(Math.PI / 2);
  private torusGeo = new THREE.TorusGeometry(1, 0.11, 10, 48);
  private boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private sphereGeo = new THREE.SphereGeometry(1, 16, 10);
  private xGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0], 3));
  private comGeos: THREE.BufferGeometry[] = [];

  private selBody = -1;
  private selJoint = -1;
  private following = false;
  private raf = 0;
  private lastNow = 0;
  private lost = false;
  private disposed = false;
  private cleanup: (() => void)[] = [];
  private canvasCleanup: (() => void)[] = [];
  private resizeObs: ResizeObserver | null = null;
  private hud = newHud();
  private tmp = { x: 0, y: 0 };
  private tmp2 = { x: 0, y: 0 };
  private col = { r: 0, g: 0, b: 0 };
  private fittedOnce = false;
  private envLaid = false;
  private terrainFloor: number | null = null;
  private widthPx = 1;
  private heightPx = 1;
  private camMode: CameraMode = 'scene';
  /** User zoomed while following: don't auto-reframe until follow is re-armed. */
  private userZoomed = false;
  private followTick = 0;
  private projV = new THREE.Vector3();

  constructor(target: HTMLElement | HTMLCanvasElement, opts: LabViewportOptions = {}) {
    this.quality = opts.quality ?? 'medium';
    this.overlays = { ...DEFAULT_OVERLAYS, ...opts.overlays };
    this.interactive = opts.interactive !== false;
    this.preserve = !!opts.preserveDrawingBuffer;
    this.envMode = opts.environment ?? 'auto';
    if (typeof HTMLCanvasElement !== 'undefined' && target instanceof HTMLCanvasElement) {
      this.container = null;
      this.canvas = target;
    } else {
      this.container = target as HTMLElement;
      this.canvas = this.makeCanvas();
      this.container.appendChild(this.canvas);
    }
    this.mats = new Materials(0.02);
    this.createRenderer();

    // static environment
    this.root.background = new THREE.Color(ENV.background);
    this.root.add(this.hemi, this.keyLight, this.keyLight.target, this.rimLight, this.rimLight.target, this.fillLight, this.fillLight.target);
    this.applyLightRig();
    this.root.add(this.backplane, this.shadowCatcher, this.tickGroup, this.world, this.overlayGroup);
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.01;

    // overlays
    this.overlayGroup.add(this.velArrows.group, this.contactArrows.group, this.contactDots.mesh, this.forceRings.mesh, this.com);
    this.trailPos = new Float32Array(this.trailCap * 3);
    this.trailCol = new Float32Array(this.trailCap * 4);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    tg.setAttribute('color', new THREE.BufferAttribute(this.trailCol, 4).setUsage(THREE.DynamicDrawUsage));
    tg.setDrawRange(0, 0);
    this.trail = new THREE.Line(tg, this.mats.trail);
    this.trail.frustumCulled = false; this.trail.renderOrder = 950;
    this.overlayGroup.add(this.trail);
    this.buildComMarker();
    this.selRing = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 40), this.mats.selectRing);
    this.selRing.visible = false; this.selRing.renderOrder = 990;
    this.overlayGroup.add(this.selRing);

    this.rig.onChange = () => this.invalidate();
    this.rig.mode = opts.mode ?? '3d';
    if (this.rig.mode === '2d') { this.rig.cur.yaw = this.rig.goal.yaw = 0; this.rig.cur.pitch = this.rig.goal.pitch = 0; }

    if (this.interactive) this.attachControls();
    const onVis = () => { if (!document.hidden) this.invalidate(); };
    document.addEventListener('visibilitychange', onVis);
    this.cleanup.push(() => document.removeEventListener('visibilitychange', onVis));
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => this.resize());
      this.resizeObs.observe(this.container ?? this.canvas);
    }
    this.resize();
  }

  // ───────────────────────────── public API ─────────────────────────────

  setScene(scene: SceneDescription): void {
    this.clearScene();
    this.scene = scene;
    this.scratch = createFrame(scene);
    this.frame = null;
    this.stress = new Float32Array(scene.bodies.length);
    this.computeMetrics(scene);
    this.buildScene(scene);
    this.fittedOnce = false;
    this.envLaid = false;
    this.warmPrograms();
    this.invalidate();
  }

  /**
   * Compile the shader programs the new scene needs one at a time, in separate tasks, before
   * the first draw. Under software GL a single first render that compiles everything blocks the
   * main thread for seconds; per-program slices keep each task short. No-op once programs exist.
   */
  private warming = 0;
  private warmPrograms(): void {
    if (!this.renderer || this.disposed) return;
    const token = ++this.warming;
    const props = this.renderer.properties;
    const seen = new Set<string>();
    const todo: THREE.Object3D[] = [];
    this.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m || Array.isArray(m)) return;
      const key = `${m.type}|${(o as THREE.Mesh).isMesh ? 'm' : (o as THREE.LineSegments).isLineSegments ? 's' : (o as THREE.Line).isLine ? 'l' : (o as THREE.Points).isPoints ? 'p' : 'o'}|${o.receiveShadow}|${m.transparent}|${(m as THREE.MeshBasicMaterial).vertexColors}|${m.side}|${m.uuid}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (props.get(m) && (props.get(m) as { currentProgram?: unknown }).currentProgram) return;
      todo.push(o);
    });
    if (!todo.length) { this.warming = 0; return; }
    const scratch = new THREE.Scene();
    const step = () => {
      if (token !== this.warming || this.disposed || this.lost) return;
      const t0 = performance.now();
      // compile until ~40 ms of work, then yield
      while (todo.length && performance.now() - t0 < 40) {
        const o = todo.shift()!;
        const mat = (o as THREE.Mesh).material as THREE.Material;
        const proxy = (o as THREE.Mesh).isMesh ? new THREE.Mesh((o as THREE.Mesh).geometry, mat)
          : (o as THREE.LineSegments).isLineSegments ? new THREE.LineSegments((o as THREE.Line).geometry, mat)
            : (o as THREE.Line).isLine ? new THREE.Line((o as THREE.Line).geometry, mat) : null;
        if (!proxy) continue;
        proxy.receiveShadow = o.receiveShadow; proxy.castShadow = o.castShadow;
        scratch.add(proxy);
        try {
          this.renderer.compile(scratch, this.rig.camera, this.root);
          // force the synchronous link/uniform query now, inside this slice
          const prog = (props.get(mat) as { currentProgram?: { getUniforms(): unknown } }).currentProgram;
          prog?.getUniforms();
        } catch { /* a failed compile surfaces on the real render */ }
        scratch.remove(proxy);
      }
      if (todo.length) setTimeout(step, 0);
      else { this.warming = 0; this.invalidate(); }
    };
    setTimeout(step, 0);
  }

  getScene(): SceneDescription | null { return this.scene; }

  /** Apply a frame. Cheap & allocation-free; safe to call at 60 Hz. */
  setFrame(frame: Frame): void {
    const scene = this.scene;
    if (!scene || this.disposed) return;
    this.frame = frame;
    const T = frame.transforms;
    const heat = this.overlays.heat;
    if (heat === 'stress') this.computeStress(frame);

    for (let i = 0; i < this.bodies.length; i++) {
      const v = this.bodies[i];
      const x = T[i * 3], y = T[i * 3 + 1], a = T[i * 3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(a)) { v.group.visible = false; continue; }
      v.group.visible = true;
      poseToMatrix(x, y, a, v.z, v.group.matrix.elements);
      v.group.matrixWorldNeedsUpdate = true;
      if (heat !== 'none' && v.heatMat) {
        let t: number;
        if (heat === 'speed') {
          const V = frame.velocities;
          t = (Math.hypot(V[i * 3] ?? 0, V[i * 3 + 1] ?? 0) + Math.abs(V[i * 3 + 2] ?? 0) * v.outline.radius) / 4;
        } else t = logScale(this.stress[i], this.forceRef) / 2;
        heatColor(t, this.col);
        v.heatMat.color.setRGB(this.col.r, this.col.g, this.col.b, THREE.SRGBColorSpace);
      }
    }
    this.updateJoints(frame);
    this.updateRegions(frame);
    this.updateOverlays(frame);
    if (!this.envLaid) {
      this.envLaid = true;
      this.replanTerrain(frame);
      for (let i = 0; i < this.bodies.length; i++) {
        const v = this.bodies[i];
        if (v.body.source !== 'terrain') continue;
        poseToMatrix(T[i * 3] || 0, T[i * 3 + 1] || 0, T[i * 3 + 2] || 0, v.z, v.group.matrix.elements);
        v.group.matrixWorldNeedsUpdate = true;
      }
      this.layoutEnvironment();
      if (!this.fittedOnce) {
        this.fittedOnce = true;
        if (this.following) this.frameMachine(false); else this.fitScene(false, 'scene');
      }
    }
    if (this.overlays.energy && this.onHud) {
      fillHud(this.hud, scene, frame, this.forceRef, this.velScale);
      this.onHud(this.hud);
    }
    this.invalidate();
  }

  /** Show replay frame `i` (fractional part / `t` interpolates). */
  setReplayFrame(replay: Replay, i: number, t?: number): void {
    if (this.scene !== replay.scene) this.setScene(replay.scene);
    const fi = Math.floor(i);
    sampleReplay(replay, fi, this.scratch!, t ?? i - fi);
    this.setFrame(this.scratch!);
  }

  setOverlays(o: Partial<OverlayOptions>): void {
    const rebuild = o.layers !== undefined && o.layers !== this.overlays.layers;
    const heatChanged = o.heat !== undefined && o.heat !== this.overlays.heat;
    Object.assign(this.overlays, o);
    if (rebuild && this.scene) {
      const s = this.scene, f = this.frame;
      this.setScene(s);
      this.fittedOnce = true;
      if (f) this.setFrame(f);
      return;
    }
    if (heatChanged) this.applyHeatMaterials();
    this.applyVisibility();
    if (this.frame) this.setFrame(this.frame); else this.invalidate();
  }
  getOverlays(): OverlayOptions { return { ...this.overlays }; }

  setMode(mode: ViewMode): void { this.rig.setMode(mode); this.invalidate(); }
  getMode(): ViewMode { return this.rig.mode; }
  toggleMode(): ViewMode { this.setMode(this.rig.mode === '2d' ? '3d' : '2d'); return this.rig.mode; }

  /**
   * Frame the content. 'scene' = machine, objects, regions and mounts;
   * 'machine' = the machine with a little context around it.
   */
  fitScene(animate = true, which: 'scene' | 'machine' = 'scene'): void {
    if (which === 'scene') { this.following = false; this.setCamMode('scene'); }
    let b = this.computeContentBox(true);
    if (which === 'machine') {
      const m = this.computeMachineBox();
      if (m) {
        const pad = Math.max(m[2] - m[0], m[3] - m[1]) * 0.3;
        b = [m[0] - pad, m[1] - pad * 0.5, m[2] + pad, m[3] + pad];
      }
    }
    this.rig.fit(b[0], b[1], b[2], b[3], this.rig.mode === '3d' ? 1.15 : 1.08, animate);
    this.invalidate();
  }

  private computeMachineBox(): [number, number, number, number] | null {
    const T = this.frame?.transforms;
    if (!T) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const v of this.bodies) {
      if (v.body.source !== 'machine') continue;
      const x = T[v.body.index * 3], y = T[v.body.index * 3 + 1], r = v.outline.radius;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r); minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
    }
    return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
  }

  /**
   * Follow the machine: frame it with a few metres of context and keep the camera
   * on its centre of mass (zooming out smoothly if it outgrows the view).
   */
  setFollow(on: boolean): void {
    this.following = on;
    if (on) {
      this.userZoomed = false;
      this.setCamMode('follow');
      if (this.frame) { this.frameMachine(true); this.setFrame(this.frame); }
    } else if (this.camMode === 'follow') this.setCamMode('free');
  }
  getFollow(): boolean { return this.following; }
  getCameraMode(): CameraMode { return this.camMode; }

  /** Frame the machine with context: ≥ 1 m (or ~0.8 machine sizes) around it. */
  frameMachine(animate = true): void {
    const m = this.computeMachineBox();
    // no machine (challenge-only scene): show everything but stay in follow mode
    if (!m) { const b = this.computeContentBox(true); this.rig.fit(b[0], b[1], b[2], b[3], this.rig.mode === '3d' ? 1.15 : 1.08, animate); this.invalidate(); return; }
    const pad = this.machinePad(m);
    this.rig.fit(m[0] - pad, m[1] - pad * 0.5, m[2] + pad, m[3] + pad * 0.7, this.rig.mode === '3d' ? 1.1 : 1.05, animate);
    this.invalidate();
  }

  private machinePad(m: [number, number, number, number]): number {
    return Math.max(1.0, Math.max(m[2] - m[0], m[3] - m[1]) * 0.8);
  }

  /** World point (z = 0 plane) → CSS pixels relative to the canvas. False before the first frame / when behind the camera. */
  project(x: number, y: number, out: { x: number; y: number }): boolean {
    if (!this.scene || !this.frame) return false;
    const v = this.projV.set(x, y, 0).project(this.rig.camera);
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || v.z > 1) return false;
    out.x = (v.x * 0.5 + 0.5) * this.widthPx;
    out.y = (-v.y * 0.5 + 0.5) * this.heightPx;
    return true;
  }

  private setCamMode(m: CameraMode): void {
    if (m === this.camMode) return;
    this.camMode = m;
    this.onViewChange?.(m);
  }
  clearTrails(): void { this.trailCount = 0; this.trail.geometry.setDrawRange(0, 0); this.invalidate(); }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    const prevAA = QUALITY[this.quality].aa;
    this.quality = q;
    if (QUALITY[q].aa !== prevAA && this.container) {
      // antialias is a context-creation attribute: swap in a fresh canvas. Release GPU copies
      // through the old renderer first; the same geometries/materials re-upload to the new one.
      this.releaseGpu();
      this.destroyRenderer();
      this.canvas.remove();
      this.canvas = this.makeCanvas();
      this.container.appendChild(this.canvas);
      this.createRenderer();
    } else {
      this.applyQuality();
    }
    this.resize();
  }
  getQuality(): Quality { return this.quality; }

  /** Pick the joint glyph or body under a client-space point. */
  pick(clientX: number, clientY: number): PickResult | null {
    if (!this.scene || !this.frame) return null;
    const r = this.canvas.getBoundingClientRect();
    const sx = clientX - r.left, sy = clientY - r.top;
    const cam = this.rig.camera;
    // joints first, in screen space (small targets; generous on touch)
    const v = new THREE.Vector3();
    let best = -1, bestD = 14;
    for (const jv of this.joints) {
      if (!jv.group.visible && !jv.line) continue;
      const j = jv.joint;
      localToWorld(this.frame.transforms, j.bodyB, j.anchorB.x, j.anchorB.y, this.tmp);
      v.set(this.tmp.x, this.tmp.y, jv.zFront).project(cam);
      const px = (v.x * 0.5 + 0.5) * r.width, py = (-v.y * 0.5 + 0.5) * r.height;
      const d = Math.hypot(px - sx, py - sy);
      if (d < bestD) { bestD = d; best = j.index; }
    }
    if (best >= 0) return { kind: 'joint', id: this.scene.joints[best].id, index: best };
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((sx / r.width) * 2 - 1, -(sy / r.height) * 2 + 1), cam);
    const targets: THREE.Object3D[] = [];
    for (const b of this.bodies) if (b.body.source !== 'terrain' && b.group.visible) targets.push(...b.meshes);
    this.world.updateMatrixWorld();
    const hit = ray.intersectObjects(targets, false)[0];
    if (!hit) return null;
    const bi = hit.object.userData.bodyIndex as number;
    return { kind: 'body', id: this.scene.bodies[bi].id, index: bi };
  }

  /** Highlight a body or joint (null clears). Does not fire onSelect. */
  select(p: PickResult | null): void {
    if (this.selBody >= 0 && this.bodies[this.selBody]) this.setBodyEdges(this.bodies[this.selBody], false);
    this.selBody = p?.kind === 'body' ? p.index : -1;
    this.selJoint = p?.kind === 'joint' ? p.index : -1;
    if (this.selBody >= 0 && this.bodies[this.selBody]) this.setBodyEdges(this.bodies[this.selBody], true);
    if (this.frame) this.setFrame(this.frame); else this.invalidate();
  }

  resize(): void {
    if (this.disposed) return;
    const el = this.container ?? this.canvas;
    const w = Math.max(1, Math.round(el.clientWidth || this.canvas.width || 1));
    const h = Math.max(1, Math.round(el.clientHeight || this.canvas.height || 1));
    this.setSize(w, h);
  }

  /** Explicit size in CSS pixels (used by thumbnails / detached canvases). */
  setSize(w: number, h: number): void {
    this.widthPx = w; this.heightPx = h;
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, QUALITY[this.quality].pr));
    this.renderer.setSize(w, h, !!this.container);
    this.rig.aspect = w / h;
    this.rig.apply();
    this.invalidate();
  }

  /** Schedule a render on the next animation frame (coalesced). */
  invalidate(): void {
    if (this.raf || this.disposed || this.lost) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (typeof requestAnimationFrame === 'undefined') return;
    this.raf = requestAnimationFrame(this.renderFrame);
  }

  /** Render synchronously now (thumbnails, tests). */
  renderNow(): void {
    if (this.disposed || this.lost) return;
    this.rig.update(1);
    this.draw();
  }

  /** Underlying camera, renderer and scene for advanced integrations (read-only use). */
  get three(): { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.Camera } {
    return { renderer: this.renderer, scene: this.root, camera: this.rig.camera };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.clearScene();
    for (const c of this.cleanup) c();
    this.cleanup = [];
    this.resizeObs?.disconnect();
    this.geo.dispose();
    this.mats.dispose();
    this.labels.dispose();
    this.velArrows.dispose(); this.contactArrows.dispose(); this.contactDots.dispose(); this.forceRings.dispose();
    this.trail.geometry.dispose();
    this.selRing.geometry.dispose();
    for (const g of [this.pinGeo, this.capGeo, this.torusGeo, this.boxGeo, this.sphereGeo, this.xGeo, ...this.comGeos]) g.dispose();
    this.backplane.geometry.dispose(); this.backplane.material.dispose();
    this.shadowCatcher.geometry.dispose(); this.shadowCatcher.material.dispose();
    this.destroyRenderer();
    if (this.container) this.canvas.remove();
    this.scene = null; this.frame = null;
  }

  // ───────────────────────────── renderer ─────────────────────────────

  private makeCanvas(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none';
    c.tabIndex = 0;
    return c;
  }

  private createRenderer(): void {
    const q = QUALITY[this.quality];
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas, antialias: q.aa, alpha: false, powerPreference: 'high-performance',
      preserveDrawingBuffer: this.preserve, stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.softwareGL = detectSoftwareGL(this.renderer);
    this.applyQuality();
    this.applyLightRig();
    const onLost = (e: Event) => {
      e.preventDefault(); this.lost = true;
      // drop GPU-side bookkeeping while the context is gone (calls are no-ops now); everything re-uploads on restore
      this.releaseGpu(); this.envTarget?.dispose(); this.envTarget = null; this.root.environment = null;
      this.keyLight.shadow.map?.dispose(); this.keyLight.shadow.map = null;
      if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; this.onContextLost?.(); };
    const onRestored = () => { this.lost = false; this.envScheduled = 0; this.applyLightRig(); this.onContextRestored?.(); this.invalidate(); };
    this.canvas.addEventListener('webglcontextlost', onLost);
    this.canvas.addEventListener('webglcontextrestored', onRestored);
    this.canvasCleanup.push(() => {
      this.canvas.removeEventListener('webglcontextlost', onLost);
      this.canvas.removeEventListener('webglcontextrestored', onRestored);
    });
    if (this.interactive && !this.container) this.attachControls();
  }

  private releaseGpu(): void {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) {
        mat.dispose();
        for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
      }
    });
  }

  private destroyRenderer(): void {
    for (const c of this.canvasCleanup) c();
    this.canvasCleanup = [];
    this.envTarget?.dispose(); this.envTarget = null;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /** Whether image-based lighting is wanted for the current quality / GPU. */
  private wantsEnvironment(): boolean {
    if (this.envMode === 'off') return false;
    if (this.envMode === 'on') return true;
    if (this.quality === 'low') return false;
    // On software GL, adding an environment recompiles every standard material (seconds of main-thread
    // time under SwiftShader); the brighter hemisphere + fill rig looks close enough.
    return !this.softwareGL;
  }

  /** Light rig: brighter hemisphere + front fill stand in for the environment map until (unless) it exists. */
  private applyLightRig(): void {
    const ibl = !!this.root.environment;
    this.hemi.intensity = ibl ? 0.55 : 1.05;
    this.fillLight.intensity = ibl ? 0 : 0.9;
    this.mats?.setEnvIntensity(ibl ? 0.9 : 0);
  }

  /** Build the PMREM environment lazily (idle time after the first frame). Small cube on software GL. */
  private scheduleEnvironment(): void {
    if (this.envScheduled || this.root.environment || this.disposed || !this.wantsEnvironment()) return;
    const run = () => {
      if (this.disposed || this.lost || this.root.environment) return;
      this.buildEnvironment();
      this.applyLightRig();
      this.invalidate();
    };
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    this.envScheduled = ric ? ric(run, { timeout: 2500 }) : (setTimeout(run, 400) as unknown as number);
  }

  private buildEnvironment(): void {
    this.envTarget?.dispose();
    const pm = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.envTarget = pm.fromScene(room, 0.04, 0.1, 100, { size: this.softwareGL ? 64 : 256 });
    room.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    pm.dispose();
    this.root.environment = this.envTarget.texture;
    this.root.environmentIntensity = 0.4;
  }

  private applyQuality(): void {
    const q = QUALITY[this.quality];
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, q.pr));
    this.renderer.shadowMap.enabled = q.shadows;
    this.keyLight.castShadow = q.shadows;
    this.shadowCatcher.visible = q.shadows;
    if (q.shadows) {
      // software GL renders the shadow pass on the CPU: a 1024² map is ~4× cheaper than 2048²
      const size = this.softwareGL ? Math.min(q.map, 1024) : q.map;
      this.keyLight.shadow.mapSize.set(size, size);
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
    }
    this.renderer.shadowMap.needsUpdate = true;
    // materials must recompile when the shadow state flips
    this.root.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && 'needsUpdate' in m) m.needsUpdate = true; });
    this.invalidate();
  }

  private renderFrame = (now: number): void => {
    this.raf = 0;
    if (this.disposed || this.lost) return;
    // nothing to show before the first scene; the first draw waits for the sliced shader warm-up (it re-invalidates)
    if (!this.scene || this.warming) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const dt = this.lastNow ? Math.min(0.05, (now - this.lastNow) / 1000) : 1 / 60;
    this.lastNow = now;
    const moving = this.rig.update(dt);
    this.draw();
    if (moving) this.invalidate(); else this.lastNow = 0;
  };

  private draw(): void {
    const cam = this.rig.camera;
    // vignette + grid follow the camera
    const u = this.backplane.material.uniforms;
    u.uCenter.value.set(this.rig.cur.tx, this.rig.cur.ty);
    u.uRadius.value = Math.max(this.rig.cur.height * 0.9 * Math.max(1, this.rig.aspect), 0.5);
    this.labels.updateScales(cam, this.heightPx);
    if (this.keyLight.castShadow) this.placeLights();
    this.renderer.render(this.root, cam);
    this.onRender?.();
    if (this.frame && !this.envScheduled) this.scheduleEnvironment();
  }

  // ───────────────────────────── scene build ─────────────────────────────

  private computeMetrics(scene: SceneDescription): void {
    const radii: number[] = [];
    let mass = 0;
    for (const b of scene.bodies) {
      if (b.source === 'machine') { radii.push(bodyOutline(b as VizBody).radius); mass += b.mass; }
    }
    radii.sort((a, b) => a - b);
    this.sizeRef = radii.length ? Math.max(0.03, radii[Math.floor(radii.length / 2)]) : 0.3;
    this.pitch = Math.min(0.3, Math.max(0.018, this.sizeRef * 0.2));
    this.partDepth = this.pitch * 0.62;
    this.forceRef = Math.max(1, mass * 9.81 * 0.1);
    this.velScale = Math.max(0.05, this.sizeRef * 4);
  }

  private bodyZ(b: VizBody): number {
    if (b.source === 'terrain' || b.source === 'object') return 0;
    const nudge = this.zNudge[b.index] ?? 0;
    if (!this.overlays.layers) return nudge;
    return layerZ(b.layer, this.pitch) + nudge;
  }

  /** Terrain fills/ranks in use (rebuilt with world poses at the first frame) and the key of that plan. */
  private terrainPlanUsed = new Map<number, TerrainPlanEntry>();
  private terrainPlanKey = '';
  /** Per-body z nudge (m) inside its layer slab: overlapping same-plane parts never share a coplanar face. */
  private zNudge = new Float32Array(0);

  /**
   * Machine parts on the same plane (same layer, or all parts with layers flattened) that overlap — jointed
   * pairs, parts of a weld cluster, built-overlap exemptions — would have coplanar faces and z-fight. Each gets a
   * small deterministic offset by its rank on that plane (±0.06 pitch, well inside the 0.38-pitch gap between
   * layer slabs).
   */
  private computeZNudges(scene: SceneDescription): void {
    this.zNudge = new Float32Array(scene.bodies.length);
    const rank = new Map<number, number>();
    for (const b of scene.bodies) {
      if (b.source !== 'machine') continue;
      const key = this.overlays.layers ? Math.max(0, Math.min(3, Math.round(b.layer ?? 0))) : 0;
      const k = rank.get(key) ?? 0;
      rank.set(key, k + 1);
      this.zNudge[b.index] = (((k * 3) % 7) - 3) * this.pitch * 0.02;
    }
  }

  private bodyDepths() {
    const terrainDepth = this.pitch * 12;
    return { pd: this.partDepth, terrainDepth, objectDepth: this.pitch * 4.2, ghostDepth: this.pitch * 0.55 };
  }

  /** z (m) of a pass-through object: a thin plate just behind the backmost machine layer. */
  private ghostZ(): number {
    const back = this.overlays.layers ? layerZ(0, this.pitch) : 0;
    return back - this.partDepth / 2 - this.pitch * 0.15 - this.bodyDepths().ghostDepth / 2;
  }

  private buildBodyView(b: VizBody): BodyView {
    const { pd, terrainDepth, objectDepth, ghostDepth } = this.bodyDepths();
    const bevelFor = (o: BodyOutline) => Math.min(pd * 0.14, o.size * 0.06);
    const isTerrain = b.source === 'terrain';
    const ghost = b.source === 'object' && !!b.passThrough;
    const plan = isTerrain ? this.terrainPlanUsed.get(b.index) : undefined;
    const outline = bodyOutline(b, isTerrain ? plan : undefined);
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    // terrain: ground in front, deeper ranks slightly shallower (no coplanar front faces where fills overlap);
    // ceilings are cut away in front of the machine planes so the passage below them stays visible
    let tDepth = terrainDepth * (1 - 0.06 * Math.min(6, plan?.rank ?? 0));
    let z = this.bodyZ(b);
    if (isTerrain && plan?.ceiling) {
      const front = (this.overlays.layers ? layerZ(0, this.pitch) : 0) - pd / 2 - this.pitch * 0.2;
      const back = -terrainDepth / 2;
      tDepth = Math.max(this.pitch, front - back);
      z = (front + back) / 2;
    }
    if (ghost) z = this.ghostZ();
    const view: BodyView = { body: b, outline, group, meshes: [], edges: [], baseMats: [], heatMat: null, z };
    const depthBase = isTerrain ? tDepth : ghost ? ghostDepth : b.source === 'object' ? objectDepth : pd;
    for (const p of outline.pieces) {
      const depth = depthBase * (isTerrain ? 1 : p.depth);
      const cached = this.geo.get(p, depth, isTerrain ? 0 : bevelFor(outline));
      let mat: THREE.MeshStandardMaterial = this.mats.finish[p.finish];
      if (ghost) mat = this.mats.ghost(b.color ?? '#7d8790');
      else if (isTerrain && plan?.ceiling) mat = this.mats.forColor(p.finish, this.mats.shade(b.color ?? '#59636e', 0.72));
      else if (b.color && b.source !== 'machine') mat = this.mats.forColor(p.finish, b.color);
      const mesh = new THREE.Mesh(cached.mesh, mat);
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = !isTerrain && !ghost;
      mesh.receiveShadow = !ghost;
      mesh.userData.bodyIndex = b.index;
      group.add(mesh);
      view.meshes.push(mesh);
      view.baseMats.push(mat);
      if (!isTerrain) {
        const e = new THREE.LineSegments(cached.edges, ghost ? this.mats.edgeGhost : b.source === 'object' ? this.mats.edgeStrong : this.mats.edge);
        e.matrixAutoUpdate = false;
        group.add(e);
        view.edges.push(e);
      } else {
        // outline of the terrain section (front face) + the walkable top edge
        const e = new THREE.LineSegments(pieceEdges(p, depth + 0.0004, false), this.mats.edgeTerrainSoft);
        e.matrixAutoUpdate = false; e.userData.ownGeometry = true;
        group.add(e); view.edges.push(e);
        const top = plan?.ceiling ? null : terrainTopLine(b, depth / 2 + 0.0005);
        if (top) { const l = new THREE.LineSegments(top, this.mats.edgeTerrain); l.matrixAutoUpdate = false; group.add(l); view.edges.push(l); }
      }
    }
    if (b.label && this.overlays.labels) {
      const s = this.labels.make(b.label, { color: ghost ? '#8a98a6' : '#c8d4de', px: 11, uppercase: true }, 'center', 'bottom');
      s.position.set(0, outline.aabb[3] + this.sizeRef * 0.15, depthBase / 2);
      s.userData.overlay = 'labels';
      group.add(s);
    }
    return view;
  }

  /**
   * At the first frame (world poses of terrain known): re-plan the terrain fills (ceilings, common floor) and
   * rebuild the terrain views if the plan changed.
   */
  private replanTerrain(frame: Frame): void {
    const scene = this.scene;
    if (!scene) return;
    const T = frame.transforms;
    const plan = terrainPlan(scene.bodies, (i) => {
      const x = T[i * 3], y = T[i * 3 + 1], a = T[i * 3 + 2];
      return Number.isFinite(x) && Number.isFinite(y) ? { x, y, angle: Number.isFinite(a) ? a : 0 } : null;
    });
    const key = JSON.stringify([...plan.entries()]);
    if (key === this.terrainPlanKey) return;
    const changed = key !== JSON.stringify([...this.terrainPlanUsed.entries()]);
    this.terrainPlanKey = key;
    if (!changed) return;
    this.terrainPlanUsed = plan;
    let tMin = Infinity;
    for (const [i, e] of plan) if (e.floorY !== undefined) tMin = Math.min(tMin, e.floorY + (T[i * 3 + 1] || 0));
    this.terrainFloor = Number.isFinite(tMin) ? tMin : this.terrainFloor;
    for (let i = 0; i < this.bodies.length; i++) {
      const old = this.bodies[i];
      if (old.body.source !== 'terrain') continue;
      old.group.traverse((c) => { const m = c as THREE.Mesh; if (m.userData?.ownGeometry || (m as unknown as THREE.LineSegments).material === this.mats.edgeTerrain) m.geometry?.dispose(); });
      for (const c of [...old.group.children]) if ((c as THREE.Sprite).isSprite) this.labels.release(c as THREE.Sprite);
      old.group.removeFromParent();
      const v = this.buildBodyView(old.body);
      this.world.add(v.group);
      this.bodies[i] = v;
    }
    this.applyHeatMaterials();
    this.applyVisibility();
  }

  private buildScene(scene: SceneDescription): void {
    this.mats.idealDash.dashSize = this.sizeRef * 0.12; this.mats.idealDash.gapSize = this.sizeRef * 0.07;
    this.mats.ropeDash.dashSize = this.sizeRef * 0.04; this.mats.ropeDash.gapSize = this.sizeRef * 0.05;
    this.mats.hatch.value = Math.max(0.01, this.sizeRef * 0.22);
    this.mats.gearDash.dashSize = this.sizeRef * 0.06; this.mats.gearDash.gapSize = this.sizeRef * 0.06;
    if (this.geo.size > 1500) this.geo.dispose();

    this.computeZNudges(scene);
    this.terrainPlanUsed = terrainPlan(scene.bodies);
    this.terrainPlanKey = '';
    let tMin = Infinity;
    for (const e of this.terrainPlanUsed.values()) if (e.floorY !== undefined) tMin = Math.min(tMin, e.floorY);
    this.terrainFloor = Number.isFinite(tMin) ? tMin : null;
    for (const b of scene.bodies as VizBody[]) {
      const view = this.buildBodyView(b);
      this.world.add(view.group);
      this.bodies.push(view);
    }
    this.applyHeatMaterials();

    this.buildJoints(scene);
    this.buildRegions(scene);
    this.buildMounts(scene);

    this.applyVisibility();
  }

  /** Backplane, grid steps, ticks and lights — laid out once the first frame gives real positions. */
  private layoutEnvironment(): void {
    const scene = this.scene!;
    const terrainDepth = this.pitch * 12;
    const back = -terrainDepth / 2 - this.pitch * 0.4;
    const B = scene.bounds;
    const cb = this.computeContentBox(true);
    const spanX = Math.max(B.max.x - B.min.x, cb[2] - cb[0], 1), spanY = Math.max(B.max.y - B.min.y, cb[3] - cb[1], 1);
    const cx = (Math.min(B.min.x, cb[0]) + Math.max(B.max.x, cb[2])) / 2, cy = (Math.min(B.min.y, cb[1]) + Math.max(B.max.y, cb[3])) / 2;
    const size = Math.min(4000, Math.max(spanX, spanY) * 4 + 40);
    this.backplane.position.set(cx, cy, back);
    this.backplane.scale.set(size, size, 1);
    this.shadowCatcher.position.set(cx, cy, back + 0.001);
    this.shadowCatcher.scale.set(size, size, 1);
    const content = Math.max(cb[2] - cb[0], cb[3] - cb[1]);
    const major = content < 40 && content > 1.2 ? 1 : niceStep(content / 6);
    const u = this.backplane.material.uniforms;
    u.uMajorStep.value = major;
    u.uMinorStep.value = major / 10;
    u.uFloorY.value = this.terrainFloor ?? cb[1] - Math.max(cb[3] - cb[1], 1);
    this.clearTicks();
    this.buildTicks(cb, major, back);
    this.placeLights();
    this.applyVisibility();
  }

  private buildTicks(cb: [number, number, number, number], major: number, z: number): void {
    const pad = major * 2;
    const x0 = Math.ceil((cb[0] - pad) / major) * major, x1 = cb[2] + pad;
    const y0 = Math.ceil((cb[1] - pad) / major) * major, y1 = cb[3] + pad;
    const dec = major < 1 ? Math.min(3, Math.ceil(-Math.log10(major) - 1e-9)) : 0;
    const style = { color: ENV.tickText, px: 10 };
    let count = 0;
    for (let x = x0; x <= x1 && count < 60; x += major, count++) {
      const s = this.labels.make(`${fmt(x, dec)} m`, style, 'left', 'top');
      s.position.set(x + major * 0.02, cb[1] - major * 0.02, z + 0.002);
      this.tickGroup.add(s);
    }
    count = 0;
    for (let y = y0; y <= y1 && count < 60; y += major, count++) {
      if (Math.abs(y - y0) < 1e-9) continue;
      const s = this.labels.make(`${fmt(y, dec)}`, style, 'left', 'bottom');
      s.position.set(cb[0] - pad * 0.5 + major * 0.02, y + major * 0.01, z + 0.002);
      this.tickGroup.add(s);
    }
  }

  private buildJoints(scene: SceneDescription): void {
    const pd = this.partDepth;
    const pr = Math.min(0.06, Math.max(0.005, this.sizeRef * 0.05));
    const zGround = this.overlays.layers ? layerZ(0, this.pitch) - this.pitch * 0.9 : -this.pitch;
    for (const sj of scene.joints) {
      const j = sj as VizJoint;
      const bA = j.bodyA >= 0 ? this.bodies[j.bodyA] : null;
      const bB = j.bodyB >= 0 ? this.bodies[j.bodyB] : null;
      const zA = bA ? bA.z : zGround, zB = bB ? bB.z : zGround;
      const zMin = Math.min(zA, zB) - pd * 0.75, zMax = Math.max(zA, zB) + pd * 0.75;
      const group = new THREE.Group();
      const jv: JointView = {
        joint: j, group, zA, zB, zFront: zMax, motorMat: null, motorRing: null, rail: null, carriage: null,
        line: null, linePos: null, lineDist: null, brokenMark: new THREE.LineSegments(this.xGeo, this.mats.broken),
      };
      jv.brokenMark.scale.setScalar(pr * 2.2);
      jv.brokenMark.visible = false;
      jv.brokenMark.renderOrder = 980;
      this.overlayGroup.add(jv.brokenMark);

      if (j.kind === 'revolute' || j.kind === 'weld' || j.kind === 'prismatic') {
        // the pin / axle spans both parts' planes
        if (j.kind !== 'prismatic') {
          const pin = new THREE.Mesh(this.pinGeo, this.mats.pin);
          pin.scale.set(pr, pr, zMax - zMin);
          pin.position.z = (zMin + zMax) / 2;
          pin.castShadow = true;
          group.add(pin);
        }
        if (j.kind === 'revolute') {
          const cap = new THREE.Mesh(this.capGeo, this.mats.pin);
          cap.scale.set(pr * 1.7, pr * 1.7, pd * 0.25);
          cap.position.z = zMax;
          group.add(cap);
          const back = new THREE.Mesh(this.capGeo, this.mats.pin);
          back.scale.set(pr * 1.5, pr * 1.5, pd * 0.2);
          back.position.z = zMin;
          group.add(back);
          if (j.motorised) {
            const housing = new THREE.Mesh(this.capGeo, this.mats.housing);
            const hr = pr * 3.6;
            housing.scale.set(hr, hr, pd * 1.1);
            housing.position.z = zMin - pd * 0.55;
            housing.castShadow = true;
            group.add(housing);
            jv.motorMat = new THREE.MeshBasicMaterial({ color: ACCENT.amber, toneMapped: false, transparent: true, opacity: 1 });
            const ring = new THREE.Mesh(this.torusGeo, jv.motorMat);
            ring.scale.set(pr * 3.0, pr * 3.0, pr * 3.0);
            ring.position.z = zMax + pd * 0.15;
            group.add(ring);
            jv.motorRing = ring;
          }
        } else if (j.kind === 'weld') {
          const s = pr * 4.2;
          const plate = new THREE.Mesh(this.boxGeo, this.mats.weld);
          plate.scale.set(s, s, pd * 0.25);
          plate.position.z = zMax;
          group.add(plate);
          for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            const bolt = new THREE.Mesh(this.capGeo, this.mats.pin);
            bolt.scale.set(pr * 0.55, pr * 0.55, pd * 0.2);
            bolt.position.set(dx * s * 0.3, dy * s * 0.3, zMax + pd * 0.15);
            group.add(bolt);
          }
        } else {
          // prismatic rail (on body A / ground) + carriage (on body B)
          const lo = j.limits?.[0] ?? -this.sizeRef * 0.5, hi = j.limits?.[1] ?? this.sizeRef * 0.5;
          const rail = new THREE.Group();
          const bar = new THREE.Mesh(this.boxGeo, this.mats.rail);
          const len = Math.max(hi - lo, pr * 2) + pr * 4;
          bar.scale.set(len, pr * 1.3, pd * 0.5);
          bar.position.set((lo + hi) / 2, 0, zA + (zB >= zA ? 1 : -1) * pd * 0.1);
          bar.castShadow = true;
          rail.add(bar);
          for (const end of [lo - pr * 2, hi + pr * 2]) {
            const stop = new THREE.Mesh(this.boxGeo, this.mats.housing);
            stop.scale.set(pr * 1.2, pr * 3, pd * 0.8);
            stop.position.set(end, 0, bar.position.z);
            rail.add(stop);
          }
          if (j.motorised) {
            jv.motorMat = new THREE.MeshBasicMaterial({ color: ACCENT.amber, toneMapped: false, transparent: true });
            const stripe = new THREE.Mesh(this.boxGeo, jv.motorMat);
            stripe.scale.set(len * 0.98, pr * 0.35, pd * 0.52);
            stripe.position.copy(bar.position);
            rail.add(stripe);
          }
          this.overlayGroup.add(rail);
          jv.rail = rail;
          const car = new THREE.Mesh(this.boxGeo, this.mats.pin);
          car.scale.set(pr * 4, pr * 2.6, Math.abs(zB - zA) + pd * 0.9);
          car.position.z = (zA + zB) / 2;
          const carG = new THREE.Group();
          carG.add(car);
          this.overlayGroup.add(carG);
          jv.carriage = carG;
        }
      } else {
        // idealised: spring coil, rod / rope — drawn as luminous lavender lines, not solids
        const isSpring = j.kind === 'spring';
        const n = isSpring ? 160 : 2;
        const pos = new Float32Array(n * 3);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
        let dist: Float32Array | null = null;
        if (!isSpring) {
          dist = new Float32Array(2);
          g.setAttribute('lineDistance', new THREE.BufferAttribute(dist, 1).setUsage(THREE.DynamicDrawUsage));
        }
        const mat = isSpring ? this.mats.ideal : j.rope ? this.mats.ropeDash : this.mats.idealDash;
        const line = new THREE.Line(g, mat);
        line.frustumCulled = false;
        line.renderOrder = 500;
        this.overlayGroup.add(line);
        jv.line = line; jv.linePos = pos; jv.lineDist = dist;
        jv.zFront = (zA + zB) / 2;
        // ghosted end eyelets
        for (let k = 0; k < 2; k++) {
          const eye = new THREE.Mesh(this.sphereGeo, this.mats.idealGhost);
          eye.scale.setScalar(pr * 1.3);
          eye.userData.end = k;
          group.add(eye);
        }
      }
      this.overlayGroup.add(group);
      this.joints.push(jv);
    }

    // gear couplings: dashed pitch link + ratio label
    for (const g of scene.gears ?? []) {
      const pos = new Float32Array(6), dist = new Float32Array(2);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('lineDistance', new THREE.BufferAttribute(dist, 1).setUsage(THREE.DynamicDrawUsage));
      const line = new THREE.Line(geo, this.mats.gearDash);
      line.frustumCulled = false; line.renderOrder = 960;
      this.overlayGroup.add(line);
      let label: THREE.Sprite | null = null;
      if (this.overlays.labels) {
        label = this.labels.make(`${g.ratio < 0 ? '−' : ''}1:${Math.abs(g.ratio).toFixed(2)}`, { color: ACCENT.idealised, px: 10 }, 'center', 'bottom');
        label.userData.overlay = 'labels';
        this.overlayGroup.add(label);
      }
      this.gearLinks.push({ line, pos, dist, a: g.jointA, b: g.jointB, label });
    }
  }

  private buildRegions(scene: SceneDescription): void {
    const depth = this.pitch * 6;
    for (const r of scene.regions ?? []) {
      const group = new THREE.Group();
      const fill = this.mats.regionFill[r.role] ?? this.mats.regionFill.info;
      const edge = this.mats.regionEdge[r.role] ?? this.mats.regionEdge.info;
      let geo: THREE.BufferGeometry;
      if (r.shape.type === 'box') geo = new THREE.BoxGeometry(r.shape.width, r.shape.height, depth);
      else geo = new THREE.CylinderGeometry(r.shape.radius, r.shape.radius, depth, 64).rotateX(Math.PI / 2);
      const mesh = new THREE.Mesh(geo, fill);
      mesh.renderOrder = 400;
      group.add(mesh);
      const eg = new THREE.EdgesGeometry(geo, 30);
      group.add(new THREE.LineSegments(eg, edge));
      if (r.role === 'forbidden' || r.role === 'target') {
        // hatch / crosshair on the front face, the instrument way of saying "keep out" / "aim here"
        const segs: number[] = [];
        const zf = depth / 2 + 0.001;
        if (r.shape.type === 'box' && r.role === 'forbidden') {
          const w = r.shape.width, h = r.shape.height, step = Math.max(Math.min(w, h) / 6, this.sizeRef * 0.15);
          for (let s = -h; s < w; s += step) {
            // segment of x - y = s clipped to box [-w/2,w/2]×[-h/2,h/2] (in shifted coords)
            const xa = Math.max(0, s), xb = Math.min(w, s + h);
            if (xb <= xa) continue;
            segs.push(xa - w / 2, xa - s - h / 2, zf, xb - w / 2, xb - s - h / 2, zf);
          }
        } else if (r.role === 'target') {
          const ext = r.shape.type === 'box' ? Math.min(r.shape.width, r.shape.height) / 2 : r.shape.radius;
          const c = ext * 0.25;
          segs.push(-c, 0, zf, c, 0, zf, 0, -c, zf, 0, c, zf);
        }
        if (segs.length) {
          const hg = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
          const hl = new THREE.LineSegments(hg, edge);
          group.add(hl);
        }
      }
      if (this.overlays.labels && !r.attachedTo) {
        const ex = r.shape.type === 'box' ? r.shape.width / 2 : r.shape.radius * 0.7071;
        const ey = r.shape.type === 'box' ? r.shape.height / 2 : r.shape.radius * 0.7071;
        const name = r.label ?? r.id;
        const text = name.toLowerCase() === r.role ? r.role : `${r.role} · ${name}`;
        const s = this.labels.make(text, { color: REGION_COLOR[r.role] ?? REGION_COLOR.info, px: 10, uppercase: true, weight: 600 }, 'left', 'bottom');
        s.position.set(-ex, ey, depth / 2);
        s.userData.overlay = 'labels';
        group.add(s);
      }
      group.position.set(r.pose.x, r.pose.y, 0);
      group.rotation.z = r.pose.angle ?? 0;
      group.userData.overlay = 'regions';
      const host = r.attachedTo ? scene.bodies.findIndex((b) => b.id === r.attachedTo) : -1;
      this.world.add(group);
      this.regions.push({ region: r, group, host });
    }
  }

  private buildMounts(scene: SceneDescription): void {
    const s = Math.min(0.3, Math.max(0.03, this.sizeRef * 0.32));
    const pd = this.partDepth;
    const z = (this.overlays.layers ? layerZ(0, this.pitch) : 0) - this.pitch * 0.9 - pd * 0.4;
    for (const m of scene.mounts ?? []) {
      const g = new THREE.Group();
      const plate = new THREE.Mesh(this.boxGeo, this.mats.mount);
      plate.scale.set(s, s, pd * 0.6);
      plate.position.z = z;
      plate.castShadow = true; plate.receiveShadow = true;
      g.add(plate);
      for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const bolt = new THREE.Mesh(this.capGeo, this.mats.pin);
        bolt.scale.set(s * 0.08, s * 0.08, pd * 0.3);
        bolt.position.set(dx * s * 0.34, dy * s * 0.34, z + pd * 0.4);
        g.add(bolt);
      }
      const boss = new THREE.Mesh(this.capGeo, this.mats.housing);
      boss.scale.set(s * 0.22, s * 0.22, pd * 0.5);
      boss.position.z = z + pd * 0.45;
      g.add(boss);
      if (this.overlays.labels) {
        const l = this.labels.make(m.id, { color: '#9fb2c2', px: 9, uppercase: true }, 'left', 'top');
        l.position.set(s * 0.55, -s * 0.55, z);
        l.userData.overlay = 'labels';
        g.add(l);
      }
      g.position.set(m.x, m.y, 0);
      g.userData.overlay = 'mounts';
      this.world.add(g);
    }
  }

  private buildComMarker(): void {
    const q = (start: number) => new THREE.CircleGeometry(1, 12, start, Math.PI / 2);
    const g = [q(0), q(Math.PI / 2), q(Math.PI), q(Math.PI * 1.5), new THREE.RingGeometry(1, 1.18, 32)];
    this.comGeos.push(...g);
    const mats = [this.mats.comLight, this.mats.comDark, this.mats.comLight, this.mats.comDark, this.mats.comLight];
    g.forEach((geo, i) => { const m = new THREE.Mesh(geo, mats[i]); m.renderOrder = 970; this.com.add(m); });
  }

  private clearScene(): void {
    const disposeTree = (o: THREE.Object3D) => {
      o.traverse((c) => {
        const anyC = c as THREE.Mesh;
        // per-scene geometries (regions, terrain top lines, dynamic lines) are not in the shared cache
        if (anyC.userData?.ownGeometry) anyC.geometry?.dispose();
      });
    };
    for (const b of this.bodies) { b.heatMat?.dispose(); disposeTree(b.group); }
    for (const j of this.joints) {
      j.motorMat?.dispose();
      j.line?.geometry.dispose();
      j.brokenMark.removeFromParent();
      j.rail?.removeFromParent(); j.carriage?.removeFromParent(); j.line?.removeFromParent();
      j.group.removeFromParent();
    }
    for (const g of this.gearLinks) { g.line.geometry.dispose(); g.line.removeFromParent(); if (g.label) this.labels.release(g.label); }
    for (const r of this.regions) r.group.traverse((c) => { const m = c as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
    // terrain top-lines and mounts' own geometry
    this.world.traverse((c) => {
      const m = c as THREE.LineSegments;
      if (m.isLineSegments && m.material === this.mats.edgeTerrain) m.geometry.dispose();
    });
    for (const s of [...this.labels.sprites]) { if (!this.isOverlayLabel(s)) this.labels.release(s); }
    this.world.clear();
    this.clearTicks();
    this.bodies = []; this.joints = []; this.regions = []; this.gearLinks = [];
    this.selBody = this.selJoint = -1;
    this.trailCount = 0;
    this.trail.geometry.setDrawRange(0, 0);
  }

  private isOverlayLabel(_s: THREE.Sprite): boolean { return false; }

  private clearTicks(): void {
    for (const c of [...this.tickGroup.children]) this.labels.release(c as THREE.Sprite);
    this.tickGroup.clear();
  }

  // ───────────────────────────── per-frame updates ─────────────────────────────

  private updateJoints(frame: Frame): void {
    const T = frame.transforms, J = frame.jointState;
    const show = this.overlays.joints;
    for (const jv of this.joints) {
      const j = jv.joint;
      const broken = (J[j.index * 4 + 3] ?? 0) > 0.5;
      localToWorld(T, j.bodyA, j.anchorA.x, j.anchorA.y, this.tmp);
      localToWorld(T, j.bodyB, j.anchorB.x, j.anchorB.y, this.tmp2);
      const angA = j.bodyA >= 0 ? T[j.bodyA * 3 + 2] : 0;
      const angB = j.bodyB >= 0 ? T[j.bodyB * 3 + 2] : 0;
      jv.brokenMark.visible = broken;
      if (broken) jv.brokenMark.position.set(this.tmp2.x, this.tmp2.y, jv.zFront + this.partDepth);
      const vis = show && !broken;
      jv.group.visible = vis;
      if (jv.rail) jv.rail.visible = vis;
      if (jv.carriage) jv.carriage.visible = vis;
      if (jv.line) jv.line.visible = vis;
      if (!vis) continue;
      if (jv.motorMat) {
        const pw = Math.abs(J[j.index * 4 + 2] ?? 0);
        const lvl = Math.min(1, logScale(pw, 2) / 1.6);
        const k = 0.18 + 0.82 * lvl;
        jv.motorMat.color.setRGB(1.0 * k * 1.6, 0.62 * k * 1.6, 0.18 * k * 1.6, THREE.SRGBColorSpace);
      }
      if (jv.rail && jv.carriage) {
        const ax = j.axis ?? { x: 1, y: 0 };
        const ang = angA + Math.atan2(ax.y, ax.x);
        jv.rail.position.set(this.tmp.x, this.tmp.y, 0);
        jv.rail.rotation.z = ang;
        jv.carriage.position.set(this.tmp2.x, this.tmp2.y, 0);
        jv.carriage.rotation.z = ang;
        continue;
      }
      if (jv.line && jv.linePos) {
        const z = jv.zFront;
        if (j.kind === 'spring') {
          const r = Math.min(0.08, Math.max(0.008, this.sizeRef * 0.09));
          const L = Math.hypot(this.tmp2.x - this.tmp.x, this.tmp2.y - this.tmp.y);
          const turns = Math.max(4, Math.min(16, Math.round((j.restLength ?? L) / (r * 0.9))));
          writeCoil(jv.linePos, this.tmp.x, this.tmp.y, this.tmp2.x, this.tmp2.y, z, r, turns);
        } else {
          const p = jv.linePos;
          p[0] = this.tmp.x; p[1] = this.tmp.y; p[2] = z; p[3] = this.tmp2.x; p[4] = this.tmp2.y; p[5] = z;
          jv.lineDist![0] = 0; jv.lineDist![1] = Math.hypot(this.tmp2.x - this.tmp.x, this.tmp2.y - this.tmp.y);
          (jv.line.geometry.getAttribute('lineDistance') as THREE.BufferAttribute).needsUpdate = true;
        }
        (jv.line.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        const eyes = jv.group.children;
        if (eyes[0]) eyes[0].position.set(this.tmp.x, this.tmp.y, z);
        if (eyes[1]) eyes[1].position.set(this.tmp2.x, this.tmp2.y, z);
        continue;
      }
      jv.group.position.set(this.tmp2.x, this.tmp2.y, 0);
      jv.group.rotation.z = angB;
    }
    for (const g of this.gearLinks) {
      const ja = this.scene!.joints[g.a], jb = this.scene!.joints[g.b];
      if (!ja || !jb) continue;
      localToWorld(T, ja.bodyB, ja.anchorB.x, ja.anchorB.y, this.tmp);
      localToWorld(T, jb.bodyB, jb.anchorB.x, jb.anchorB.y, this.tmp2);
      const z = Math.max(this.joints[g.a]?.zFront ?? 0, this.joints[g.b]?.zFront ?? 0) + this.partDepth * 0.4;
      g.pos[0] = this.tmp.x; g.pos[1] = this.tmp.y; g.pos[2] = z; g.pos[3] = this.tmp2.x; g.pos[4] = this.tmp2.y; g.pos[5] = z;
      g.dist[0] = 0; g.dist[1] = Math.hypot(this.tmp2.x - this.tmp.x, this.tmp2.y - this.tmp.y);
      (g.line.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (g.line.geometry.getAttribute('lineDistance') as THREE.BufferAttribute).needsUpdate = true;
      g.line.visible = show;
      if (g.label) {
        g.label.visible = show && this.overlays.labels;
        g.label.position.set((this.tmp.x + this.tmp2.x) / 2, (this.tmp.y + this.tmp2.y) / 2, z);
      }
    }
  }

  private updateRegions(frame: Frame): void {
    const T = frame.transforms;
    for (const rv of this.regions) {
      if (rv.host < 0) continue;
      const r = rv.region;
      localToWorld(T, rv.host, r.pose.x, r.pose.y, this.tmp);
      rv.group.position.set(this.tmp.x, this.tmp.y, 0);
      rv.group.rotation.z = (r.pose.angle ?? 0) + T[rv.host * 3 + 2];
    }
  }

  private updateOverlays(frame: Frame): void {
    const scene = this.scene!;
    const T = frame.transforms, V = frame.velocities, J = frame.jointState, C = frame.contacts;
    const w = Math.max(0.0015, this.sizeRef * 0.012);

    // velocities
    this.velArrows.begin();
    if (this.overlays.velocities) {
      for (const b of scene.bodies) {
        if (!b.dynamic) continue;
        const i = b.index;
        const vx = V[i * 3] ?? 0, vy = V[i * 3 + 1] ?? 0;
        if (Math.hypot(vx, vy) < 1e-3) continue;
        this.velArrows.add(T[i * 3], T[i * 3 + 1], this.bodies[i].z, vx * this.velScale, vy * this.velScale, w);
      }
    }
    this.velArrows.end();

    // contacts: dot + normal-force arrow (log-scaled)
    this.contactArrows.begin(); this.contactDots.begin();
    if (this.overlays.contacts) {
      const L = this.sizeRef * 0.7;
      for (let k = 0; k + 4 < C.length; k += 5) {
        const s = logScale(C[k + 4], this.forceRef) * L;
        this.contactDots.add(C[k], C[k + 1], 0, w * 3.2);
        if (s > w * 4) this.contactArrows.add(C[k], C[k + 1], 0, C[k + 2] * s, C[k + 3] * s, w);
      }
    }
    this.contactArrows.end(); this.contactDots.end();

    // joint reaction force gauges (no direction in the frame data → concentric log rings)
    this.forceRings.begin();
    if (this.overlays.forces) {
      const r0 = Math.max(0.006, this.sizeRef * 0.05) * 2;
      for (const jv of this.joints) {
        const j = jv.joint;
        const f = Math.abs(J[j.index * 4] ?? 0);
        if (!(f > 0)) continue;
        const ls = logScale(f, this.forceRef);
        localToWorld(T, j.bodyB, j.anchorB.x, j.anchorB.y, this.tmp);
        heatColor(Math.min(1, ls / 2), this.col);
        this.forceRings.add(this.tmp.x, this.tmp.y, jv.zFront, r0 + ls * this.sizeRef * 0.18, this.col);
      }
    }
    this.forceRings.end();

    // centre of mass + trail
    const hasCom = machineCom(scene, T, this.hud.com) > 0;
    this.com.visible = this.overlays.trails && hasCom;
    if (hasCom) {
      const c = this.hud.com;
      const r = Math.max(0.01, this.sizeRef * 0.16);
      this.com.position.set(c.x, c.y, 0);
      this.com.scale.setScalar(r);
      this.pushTrail(c.x, c.y, 0);
      if (this.following) {
        this.rig.setTarget(c.x, c.y);
        if (!this.userZoomed && ++this.followTick % 8 === 0) {
          const m = this.computeMachineBox();
          if (m) {
            const pad = this.machinePad(m);
            const need = Math.max(m[3] - m[1] + pad * 1.2, (m[2] - m[0] + pad * 2) / Math.max(0.3, this.rig.aspect)) * 1.1;
            if (need > this.rig.goal.height * 1.02) { this.rig.goal.height = need; this.rig.onChange?.(); }
          }
        }
      }
    }
    this.trail.visible = this.overlays.trails;

    // selection ring for joints
    if (this.selJoint >= 0 && this.joints[this.selJoint]) {
      const j = this.joints[this.selJoint].joint;
      localToWorld(T, j.bodyB, j.anchorB.x, j.anchorB.y, this.tmp);
      const r = Math.max(0.01, this.sizeRef * 0.14);
      this.selRing.position.set(this.tmp.x, this.tmp.y, this.joints[this.selJoint].zFront);
      this.selRing.scale.setScalar(r);
      this.selRing.visible = true;
    } else this.selRing.visible = false;
  }

  private pushTrail(x: number, y: number, z: number): void {
    const P = this.trailPos;
    const n = this.trailCount;
    if (n > 0) {
      const lx = P[(n - 1) * 3], ly = P[(n - 1) * 3 + 1];
      if (Math.abs(lx - x) + Math.abs(ly - y) < this.sizeRef * 0.004) return;
    }
    if (n === this.trailCap) { P.copyWithin(0, 3); this.trailCount--; }
    const i = this.trailCount++;
    P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
    // fade: oldest transparent → newest bright cyan
    const Cc = this.trailCol, m = this.trailCount;
    for (let k = 0; k < m; k++) {
      const t = k / Math.max(1, m - 1);
      Cc[k * 4] = 0.25; Cc[k * 4 + 1] = 0.82; Cc[k * 4 + 2] = 1.0; Cc[k * 4 + 3] = 0.15 + 0.85 * t * t;
    }
    const g = this.trail.geometry;
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    g.setDrawRange(0, this.trailCount);
  }

  private computeStress(frame: Frame): void {
    const s = this.stress; s.fill(0);
    const J = frame.jointState;
    for (const jv of this.joints) {
      const j = jv.joint, f = Math.abs(J[j.index * 4] ?? 0);
      if (j.bodyA >= 0 && f > s[j.bodyA]) s[j.bodyA] = f;
      if (j.bodyB >= 0 && f > s[j.bodyB]) s[j.bodyB] = f;
    }
  }

  private applyHeatMaterials(): void {
    const on = this.overlays.heat !== 'none';
    for (const v of this.bodies) {
      if (v.body.source !== 'machine') continue;
      if (on && !v.heatMat) {
        v.heatMat = new THREE.MeshStandardMaterial({ color: '#4a6070', metalness: 0.35, roughness: 0.55, envMapIntensity: 0.5, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      }
      v.meshes.forEach((m, k) => { m.material = on && v.heatMat ? v.heatMat : v.baseMats[k]; });
      if (!on && v.heatMat) { v.heatMat.dispose(); v.heatMat = null; }
    }
    this.invalidate();
  }

  private setBodyEdges(v: BodyView, selected: boolean): void {
    for (const e of v.edges) {
      e.material = selected ? this.mats.edgeSelected : v.body.source === 'object' ? this.mats.edgeStrong : v.body.source === 'terrain' ? this.mats.edgeTerrain : this.mats.edge;
      e.renderOrder = selected ? 995 : 0;
    }
  }

  private applyVisibility(): void {
    const o = this.overlays;
    for (const r of this.regions) r.group.visible = o.regions;
    this.world.traverse((c) => {
      if (c.userData.overlay === 'mounts') c.visible = o.mounts;
      if (c.userData.overlay === 'labels') c.visible = o.labels;
    });
    this.overlayGroup.traverse((c) => { if (c.userData.overlay === 'labels') c.visible = o.labels; });
    this.backplane.material.uniforms.uMinorStep.value = this.backplane.material.uniforms.uMajorStep.value / 10;
    this.backplane.visible = true;
    const gridOn = o.grid;
    (this.backplane.material.uniforms.uMinor.value as THREE.Color).set(gridOn ? ENV.gridMinor : ENV.background);
    (this.backplane.material.uniforms.uMajor.value as THREE.Color).set(gridOn ? ENV.gridMajor : ENV.background);
    (this.backplane.material.uniforms.uAxis.value as THREE.Color).set(gridOn ? ENV.gridAxis : ENV.background);
    this.tickGroup.visible = gridOn;
    this.invalidate();
  }

  private computeContentBox(includeRegions = true): [number, number, number, number] {
    const s = this.scene;
    if (!s) return [-1, -1, 1, 1];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const T = this.frame?.transforms;
    const add = (x: number, y: number, r: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r); minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
    };
    const hasMachine = this.bodies.some((v) => v.body.source === 'machine');
    for (const v of this.bodies) {
      if (!T) continue;
      if (v.body.source === 'terrain') {
        // no machine yet (challenge preview): frame the named terrain features too (a duct, an alcove), not
        // only the target region, so the whole course is in view
        if (hasMachine || !v.body.label || !includeRegions) continue;
        const x = T[v.body.index * 3] || 0, y = T[v.body.index * 3 + 1] || 0, bb = v.outline.aabb;
        // (a tall wall adds at most 2 m of height: framing it whole would shrink the course to a sliver)
        add(x + bb[0], y + bb[1], 0); add(x + bb[2], y + Math.min(bb[3], bb[1] + 2), 0);
        continue;
      }
      add(T[v.body.index * 3], T[v.body.index * 3 + 1], v.outline.radius);
    }
    if (includeRegions) {
      for (const r of s.regions ?? []) {
        if (r.attachedTo) continue;
        const e = r.shape.type === 'box' ? Math.hypot(r.shape.width, r.shape.height) / 2 : r.shape.radius;
        add(r.pose.x, r.pose.y, e * 0.8);
      }
      for (const m of s.mounts ?? []) add(m.x, m.y, 0.05);
    }
    if (!Number.isFinite(minX)) {
      const B = s.bounds;
      const w = B.max.x - B.min.x, h = B.max.y - B.min.y;
      if (w > 0 && h > 0 && w < 100 && h < 100) return [B.min.x, B.min.y, B.max.x, B.max.y];
      return [-2, -1, 2, 2];
    }
    this.contentBox = [minX, minY, maxX, maxY];
    return this.contentBox;
  }

  /** Lights and the shadow frustum track the camera target so shadows stay crisp while following. */
  private placeLights(): void {
    const cx = this.rig.cur.tx, cy = this.rig.cur.ty;
    const span = Math.max(this.rig.cur.height * Math.max(1, this.rig.aspect) * 0.75, 0.5);
    this.keyLight.position.set(cx - span * 0.6, cy + span * 1.4, span * 1.6);
    this.keyLight.target.position.set(cx, cy, 0);
    this.rimLight.position.set(cx + span, cy + span * 0.4, -span);
    this.rimLight.target.position.set(cx, cy, 0);
    const sc = this.keyLight.shadow.camera;
    const e = span * 1.2;
    sc.left = -e; sc.right = e; sc.top = e; sc.bottom = -e; sc.near = 0.01; sc.far = span * 6;
    sc.updateProjectionMatrix();
    this.keyLight.target.updateMatrixWorld();
    this.rimLight.target.updateMatrixWorld();
    this.fillLight.position.set(cx + span * 0.2, cy + span * 0.3, span * 2);
    this.fillLight.target.position.set(cx, cy, 0);
    this.fillLight.target.updateMatrixWorld();
  }

  // ───────────────────────────── controls ─────────────────────────────

  private attachControls(): void {
    const el = (this.container ?? this.canvas) as HTMLElement;
    const pointers = new Map<number, { x: number; y: number }>();
    let downAt = { x: 0, y: 0, t: 0 }, moved = false, pinchD = 0, mid = { x: 0, y: 0 };
    let panMode = false;
    let lastTap = 0;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button > 2) return;
      el.setPointerCapture?.(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; moved = false;
      panMode = this.rig.mode === '2d' || e.button === 1 || e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchD = Math.hypot(a.x - b.x, a.y - b.y); mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
    };
    const onMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      if (Math.hypot(cur.x - downAt.x, cur.y - downAt.y) > 5) moved = true;
      pointers.set(e.pointerId, cur);
      if (pointers.size === 1) {
        if (!moved) return;
        if (panMode) this.rig.pan(cur.x - prev.x, cur.y - prev.y, this.heightPx);
        else this.rig.orbit(cur.x - prev.x, cur.y - prev.y);
        if (panMode && this.following) { this.following = false; this.setCamMode('free'); }
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (pinchD > 0 && d > 0) { this.rig.zoom(pinchD / d); this.userZoomed = true; }
        this.rig.pan(m.x - mid.x, m.y - mid.y, this.heightPx);
        pinchD = d; mid = m; moved = true;
      }
      this.invalidate();
    };
    const onUp = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (pointers.size === 1) { const [p] = [...pointers.values()]; downAt = { x: p.x, y: p.y, t: downAt.t }; }
      if (!moved && pointers.size === 0 && e.button !== 2) {
        const now = performance.now();
        if (now - lastTap < 300) { this.fitScene(); lastTap = 0; return; }
        lastTap = now;
        const p = this.pick(e.clientX, e.clientY);
        this.select(p);
        this.onSelect?.(p);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = this.canvas.getBoundingClientRect();
      const nx = ((e.clientX - r.left) / r.width) * 2 - 1, ny = -((e.clientY - r.top) / r.height) * 2 + 1;
      const pt = { x: 0, y: 0 };
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const f = Math.exp(Math.max(-0.5, Math.min(0.5, dy * 0.0016)));
      if (this.following) this.rig.zoom(f); else if (this.rig.ndcToPlane(nx, ny, pt)) this.rig.zoom(f, pt); else this.rig.zoom(f);
      this.userZoomed = true;
      if (this.camMode === 'scene') this.setCamMode('free');
    };
    const onCtx = (e: Event) => e.preventDefault();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'f') this.fitScene();
      else if (e.key === '2') this.setMode('2d');
      else if (e.key === '3') this.setMode('3d');
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('contextmenu', onCtx);
    el.addEventListener('keydown', onKey);
    if (this.container && !el.style.touchAction) el.style.touchAction = 'none';
    const off = () => {
      el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp); el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('wheel', onWheel); el.removeEventListener('contextmenu', onCtx);
      el.removeEventListener('keydown', onKey);
    };
    if (this.container) this.cleanup.push(off); else this.canvasCleanup.push(off);
  }
}

/** True for software WebGL (SwiftShader, llvmpipe…), where PMREM and big shadow maps cost seconds. */
function detectSoftwareGL(r: THREE.WebGLRenderer): boolean {
  try {
    const gl = r.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  } catch { return false; }
}

function fmt(v: number, dec: number): string {
  const s = v.toFixed(dec);
  return s === '-0' || /^-0\.0*$/.test(s) ? s.slice(1) : s;
}

/** Line along the walkable top of a polyline/heightfield terrain body (front face). */
function terrainTopLine(b: VizBody, z: number): THREE.BufferGeometry | null {
  const pts: number[] = [];
  for (const s of b.shapes) {
    const p = terrainPoints(s);
    for (let i = 1; i < p.length; i++) pts.push(p[i - 1].x, p[i - 1].y, z, p[i].x, p[i].y, z);
    if (s.type === 'box') {
      const o = s.offset ?? { x: 0, y: 0, angle: 0 };
      const c = Math.cos(o.angle ?? 0), sn = Math.sin(o.angle ?? 0), hw = s.width / 2, hh = s.height / 2;
      const ax = o.x + c * -hw - sn * hh, ay = o.y + sn * -hw + c * hh;
      const bx = o.x + c * hw - sn * hh, by = o.y + sn * hw + c * hh;
      pts.push(ax, ay, z, bx, by, z);
    }
  }
  if (!pts.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return g;
}
