/**
 * createSimulation: builds a Rapier2D world from a (resolved) ChallengeSpec and
 * an optional Genome, and exposes it through the Simulation / WorldProbe
 * contracts. See info.ts (PHYSICS_INFO) for the physical model and limits.
 */
import type {
  ChallengeSpec, EventSpec, MaterialSpec, MotionSpec, ObjectSpec, RegionSpec, ShapeSpec,
  Genome, JointGene, JointKind, PartGene, Pose, Vec2,
  EntityRef, Frame, IntegrityFlag, Kinematics, MachineMeasure, PhysicalSummary, SceneBody,
  SceneDescription, SceneJoint, Simulation, WorldProbe,
} from '../core';
import { BEHAVIOR_DIMS, GENOME_LIMITS, Rng } from '../core';
import type * as RAPIER_NS from '@dimforge/rapier2d-compat';
import { rapier } from './rapier';
import {
  accumulateAabb, clamp, composePose, finite, partGeometry, shapeArea, shapeOutline, wrapAngle, type PartGeometry,
} from './shapes';
import { compileControllers, evalControllers, type CompiledController } from './control';
import * as K from './constants';

type R = ReturnType<typeof rapier>;
type RigidBody = RAPIER_NS.RigidBody;
type ImpulseJoint = RAPIER_NS.ImpulseJoint;
type World = RAPIER_NS.World;

export interface SimulationOptions { seed: number; variationIndex?: number }

const DEFAULT_MATERIAL: MaterialSpec = { friction: 0.6, restitution: 0.1, density: 100 };
const TERRAIN = -1;   // contact owner code for terrain colliders
const ANCHOR = -2;    // the collider-less fixed body used for ground joints / ground mounts
const num = (v: unknown, d = 0): number => (finite(v) ? v : d);

interface MotionState { spec: MotionSpec; pose0: Pose; t0: number; pathLen: number; cum: number[] }

interface BodyRec {
  id: string;
  source: 'machine' | 'object';
  rb: RigidBody | null;
  colliders: number[];
  type: 'dynamic' | 'kinematic' | 'static';
  alive: boolean;
  polys: number[][]; circles: number[]; br: number; minDim: number;
  /** Nominal mass (kg) — also for static objects. */
  nominalMass: number;
  tags: string[];
  sensor: boolean;
  tracked: boolean;
  motion: MotionState | null;
  fragile: { maxAcceleration: number; maxImpulse: number } | null;
  broken: boolean;
  part?: PartGene;
  partIndex: number;
  spec?: ObjectSpec;
  /** Initial pose (for uprightness and scene). */
  pose0: Pose;
  /** Per-step contact list (body index / TERRAIN / ANCHOR) and normal forces. */
  touchOthers: number[]; touchForces: number[]; touchStamp: number;
}

interface MotorRec { mode: 0 | 1; tauMax: number; wMax: number; ctrl: number; disabled: boolean; tau: number; qStart: number; power: number; integ: number; tauPrev: number; qdPrev: number; inv: number }

interface JointRec {
  id: string; source: 'machine' | 'world'; kind: JointKind;
  a: number; b: number; // body index, or ANCHOR
  ax: number; ay: number; bx: number; by: number;
  axisX: number; axisY: number; delta: number;
  handle: ImpulseJoint | null; broken: boolean; breakForce: number;
  limited: boolean; lo: number; hi: number;
  q: number; qd: number; raw: number;
  stiffness: number; damping: number; rest: number; length: number; rope: boolean;
  motor: MotorRec | null;
  drive: { speed: number; maxTorque: number; on: number; off: number } | null;
  load: { viscous: number; coulomb: number } | null;
  driveTau: number; qStartDrive: number; driveState: { integ: number; inv: number };
  reaction: number; reactionPrev: number; violSteps: number;
  sceneIndex: number;
  /** Edge in the reaction graph (rigid constraint with unknown force). */
  edge: boolean;
}

interface GearRec { ja: number; jb: number; ratio: number; phi0: number }

type SensorRec =
  | { kind: 'contact'; body: number }
  | { kind: 'distance'; body: number; ox: number; oy: number; dir: number; range: number; ray: RAPIER_NS.Ray }
  | { kind: 'jointAngle'; joint: number }
  | { kind: 'tilt'; body: number }
  | { kind: 'speed'; body: number }
  | { kind: 'none' };

interface ResolvedRef { bodies: number[]; mask: Uint8Array; terrain: boolean; sensorFirst: boolean }

class InvalidGenome extends Error {}

// ─────────────────────────────────────────────────────────────────────────────

export class PhysicsSimulation implements Simulation {
  readonly scene: SceneDescription;
  readonly probe: WorldProbe;
  /** Why the genome was rejected (when integrity contains 'invalid-genome'). */
  invalidReason: string | null = null;

  private R: R;
  private world: World;
  private spec: ChallengeSpec;
  private genome: Genome | null;
  private rng: Rng;
  private dt: number;
  private disposed = false;
  private _done = false;
  private _integrity: IntegrityFlag[] = [];

  private stepIndex = 0;
  private settleSteps: number;
  private totalSteps: number;

  private anchorBody!: RigidBody;
  private bodies: BodyRec[] = [];
  private nParts = 0;
  private colliderOwner = new Map<number, number>();
  private trackedColliderOrder = new Map<number, number>();
  private trackedColliders: number[] = [];
  private terrainColliders: number[] = [];
  private terrainAabbs: number[][] = [];
  private objectIndex = new Map<string, number>();
  private partIndex = new Map<string, number>();
  private tagIndex = new Map<string, string[]>();
  private regionIndex = new Map<string, RegionSpec>();
  private mountIndex = new Map<string, { on: number; x: number; y: number }>();
  private joints: JointRec[] = [];
  private worldJointIndex = new Map<string, number>();
  private machineJointIndex = new Map<string, number>();
  private machineJointsById: number[] = [];
  private motorsById: number[] = [];
  private gears: GearRec[] = [];
  private sensors: SensorRec[] = [];
  private sensorIds: string[] = [];
  private controllers: CompiledController[] = [];
  private controllerIds: string[] = [];
  private motorCtrlIds: string[] = [];
  private sensorValues = new Float64Array(0);
  private ctrlValues = new Float64Array(0);
  private ctrlLatch = new Uint8Array(0);

  // state (SoA, indexed by body)
  private px!: Float64Array; private py!: Float64Array; private pa!: Float64Array;
  private cx!: Float64Array; private cy!: Float64Array;
  private vx!: Float64Array; private vy!: Float64Array; private w!: Float64Array;
  private pcx!: Float64Array; private pcy!: Float64Array;
  private pvx!: Float64Array; private pvy!: Float64Array; private pw!: Float64Array;
  private m!: Float64Array; private im!: Float64Array; private I!: Float64Array; private iI!: Float64Array;
  private lcx!: Float64Array; private lcy!: Float64Array;
  private c0x!: Float64Array; private c0y!: Float64Array;
  private ix!: Float64Array; private iy!: Float64Array; private ia!: Float64Array; // pending impulses
  private ax!: Float64Array; private ay!: Float64Array; // applied impulses (copy, for residuals)
  private cfx!: Float64Array; private cfy!: Float64Array; // contact force on tracked bodies
  private sfx!: Float64Array; private sfy!: Float64Array; // known spring forces
  private rx!: Float64Array; private ry!: Float64Array; // residual (joint) force
  private forced!: Uint8Array;
  private deg!: Int32Array; private accHist!: Float64Array; private skipCheck!: Uint8Array;
  private penSteps!: Int32Array;

  // world state
  private gx: number; private gy: number;
  private windX = 0; private windY = 0;
  private airDrag: number;
  private forceEvents: { bodies: number[]; fx: number; fy: number; until: number }[] = [];
  private events: EventSpec[];
  private nextEvent = 0;

  // machine bookkeeping
  private machineMass = 0;
  private mainBody = -1;
  private materialArea = 0;
  private springCount = 0;
  private complexity = 0;
  private maxPower = Infinity;
  private energyBudget = Infinity;
  private preloadEnergy = 0;
  private powerScale = 1;
  private cutOut = false;
  private brokenJoints = 0;

  // measures
  private energyUsed = 0; private workDone = 0; private power = 0; private peakPower = 0;
  private maxSpeed = 0; private maxAccel = 0; private peakJointForce = 0; private maxPenetration = 0;
  private groundContacts = 0;
  private comX = 0; private comY = 0; private comVx = 0; private comVy = 0;
  private prevComVx = 0; private prevComVy = 0;
  private startCom: Vec2 = { x: 0, y: 0 };
  private comAtScoreStart: Vec2 | null = null;
  private objEnergy0 = 0;

  // behaviour accumulators
  private bSteps = 0; private bHeight = 0; private bPath = 0; private bSpin = 0; private bContact = 0;

  // energy monitor
  private eAllowed = 0; private eInputs = 0; private eScaleBase = 0; private eSteps = 0;
  private jointViolSteps = 0;

  // scratch
  private tmpOthers: number[] = [];
  private vecA = { x: 0, y: 0 };
  private vecB = { x: 0, y: 0 };
  private normalTmp = { x: 0, y: 0 };
  private readVec = { x: 0, y: 0 };
  private pairMemo = new Map<string, number>();
  private refCache = new Map<string, ResolvedRef>();
  private sceneBodyCount = 0;
  private terrainPoses: Pose[] = [];
  private cb = { fx: 0, fy: 0, imp: 0, minDist: Infinity, active: false };
  private readonly manifoldCb: (m: RAPIER_NS.TempContactManifold, flipped: boolean) => void;
  private readonly pushOther: (h: number) => void;

  constructor(spec: ChallengeSpec, genome: Genome | null, opts: SimulationOptions) {
    this.R = rapier();
    const R = this.R;
    this.spec = spec;
    this.genome = genome;
    const vi = Math.max(0, Math.floor(num(opts?.variationIndex, 0)));
    this.rng = new Rng(((num(opts?.seed, 0) >>> 0) ^ Math.imul(vi + 1, 0x9e3779b1)) >>> 0);
    const ts = num(spec.simulation?.timestep, 1 / 120);
    this.dt = ts > 0 && ts <= 0.05 ? ts : 1 / 120;
    this.settleSteps = Math.max(0, Math.round(num(spec.simulation?.settleTime, 0) / this.dt));
    this.totalSteps = this.settleSteps + Math.max(1, Math.round(clamp(num(spec.simulation?.duration, 10), 0, 600) / this.dt));
    this.gx = num(spec.world?.gravity?.x, 0); this.gy = num(spec.world?.gravity?.y, -9.81);
    this.windX = num(spec.world?.wind?.x, 0); this.windY = num(spec.world?.wind?.y, 0);
    this.airDrag = Math.max(0, num(spec.world?.airDrag, 0));
    this.events = (spec.events ?? []).filter((e) => e && finite(e.at)).slice().sort((a, b) => a.at - b.at);

    this.manifoldCb = (mf, flipped) => this.onManifold(mf, flipped);
    this.pushOther = (h) => { this.tmpOthers.push(h); };

    this.world = new R.World({ x: this.gx, y: this.gy });
    this.world.timestep = this.dt;
    this.world.numSolverIterations = K.SOLVER_ITERATIONS;
    this.anchorBody = this.world.createRigidBody(R.RigidBodyDesc.fixed());

    try {
      this.build(spec, genome);
    } catch (e) {
      // Only an unusable ChallengeSpec can get here (genome problems are caught below).
      try { this.world.free(); } catch { /* ignore */ }
      this.disposed = true;
      throw e;
    }
    this.scene = this.buildScene();
    this.probe = new Probe(this);
    if (this.pendingInvalid) { this.invalidReason = this.pendingInvalid; this.flag('invalid-genome'); }
  }

  private pendingInvalid: string | null = null;

  private build(spec: ChallengeSpec, genome: Genome | null): void {
    // ── challenge ──
    this.buildTerrain();
    const objCount = this.buildObjectsPre();
    const parts = genome && Array.isArray(genome.parts) ? genome.parts : [];
    this.nParts = Math.min(parts.length, GENOME_LIMITS.maxParts * 4);
    // Machine parts come first in the body arrays; allocate state now.
    this.allocState(this.nParts + objCount);
    // Bodies array: reserve machine slots, then objects.
    const objectRecs = this.bodies; this.bodies = [];
    let invalid: string | null = null;
    try {
      if (genome) this.preValidate(genome);
      for (let i = 0; i < this.nParts; i++) this.bodies.push(this.makePart(parts[i], i));
    } catch (e) {
      invalid = e instanceof InvalidGenome ? e.message : `build error: ${(e as Error)?.message ?? e}`;
      // Pad with inert records so indices stay valid.
      for (let i = this.bodies.length; i < this.nParts; i++) this.bodies.push(this.inertRecord(`part-${i}`));
    }
    for (const o of objectRecs) this.bodies.push(o);
    this.buildObjectsPost();
    for (let i = 0; i < this.nParts; i++) this.loadMassProps(i);
    this.readState(true);
    this.buildMountsAndRegions();
    this.buildWorldJoints();
    if (!invalid && genome) {
      try { this.buildMachine(genome); } catch (e) { invalid = e instanceof InvalidGenome ? e.message : `build error: ${(e as Error)?.message ?? e}`; }
    }
    if (!invalid && genome) {
      try { const r = this.checkInitialPlacement(); if (r) invalid = r; } catch (e) { invalid = `placement check failed: ${(e as Error)?.message ?? e}`; }
    }
    this.readState(true);
    this.updateJointCoords(true);
    for (const g of this.gears) g.phi0 = this.joints[g.jb].q - g.ratio * this.joints[g.ja].q;
    this.computeMachineCom();
    this.startCom = { x: this.comX, y: this.comY };
    // energy baseline
    const e0 = this.totalEnergy();
    this.eAllowed = e0;
    let mg = 0; for (let b = 0; b < this.bodies.length; b++) if (this.isDyn(b)) mg += this.m[b];
    this.eScaleBase = Math.abs(e0) + mg * Math.hypot(this.gx, this.gy) * K.ENERGY_HEIGHT_SCALE;
    this.objEnergy0 = this.objectsEnergy();
    if (this.settleSteps === 0) this.comAtScoreStart = { x: this.comX, y: this.comY };
    this.pendingInvalid = invalid;
  }

  // ───────────────────────────── public API ─────────────────────────────

  get time(): number { return (this.stepIndex - this.settleSteps) * this.dt; }
  get done(): boolean { return this._done; }
  get integrity(): IntegrityFlag[] { return this._integrity; }
  get timestep(): number { return this.dt; }

  step(): boolean {
    if (this._done || this.disposed) return false;
    const dt = this.dt;
    const t = this.time; // scored time at the start of this step
    const scored = t >= -1e-12;
    for (let b = 0; b < this.bodies.length; b++) { this.ix[b] = 0; this.iy[b] = 0; this.ia[b] = 0; this.skipCheck[b] = 0; }

    if (scored) this.processEvents(t);
    this.driveKinematics(t + dt);
    this.applyEnvironment(t);
    if (scored) {
      this.evalSensors();
      evalControllers(this.controllers, t, dt, this.sensorValues, this.ctrlValues, this.ctrlLatch);
      this.applyMotors();
    }
    this.applyWorldJointEfforts(t, scored);
    this.applyGears();
    this.flushImpulses();

    this.world.step();
    this.stepIndex++;

    this.readState(false);
    this.updateJointCoords(false);
    this.accountMotors(scored);
    this.contactPass();
    this.computeReactions(scored);
    this.computeMachineCom();
    this.updateFragile();
    this.updateMeasures(scored);
    this.checkIntegrity();
    if (this.stepIndex === this.settleSteps) this.comAtScoreStart = { x: this.comX, y: this.comY };
    if (this.stepIndex >= this.totalSteps) this._done = true;
    return !this._integrity.length;
  }

  frame(): Frame {
    const nb = this.scene.bodies.length;
    const transforms = new Float32Array(nb * 3), velocities = new Float32Array(nb * 3);
    for (let b = 0; b < this.bodies.length; b++) {
      transforms[b * 3] = this.px[b]; transforms[b * 3 + 1] = this.py[b]; transforms[b * 3 + 2] = this.pa[b];
      velocities[b * 3] = this.vx[b]; velocities[b * 3 + 1] = this.vy[b]; velocities[b * 3 + 2] = this.w[b];
    }
    for (let k = 0; k < this.terrainPoses.length; k++) {
      const i = (this.bodies.length + k) * 3, p = this.terrainPoses[k];
      transforms[i] = p.x; transforms[i + 1] = p.y; transforms[i + 2] = p.angle;
    }
    const jointState = new Float32Array(this.joints.length * 4);
    this.joints.forEach((j, i) => {
      jointState[i * 4] = j.reaction;
      jointState[i * 4 + 1] = j.motor ? j.motor.tau : j.driveTau;
      jointState[i * 4 + 2] = j.motor ? j.motor.power : 0;
      jointState[i * 4 + 3] = j.broken ? 1 : 0;
    });
    const contacts = this.collectContactPoints(64);
    const ke = this.machineKinetic(), pe = this.machinePotential(), el = this.machineElastic();
    const energy = Float32Array.of(ke, pe, el, this.energyUsed, this.power);
    const signals = new Float32Array(this.sensorValues.length + this.ctrlValues.length);
    signals.set(this.sensorValues, 0); signals.set(this.ctrlValues, this.sensorValues.length);
    return { time: this.time, transforms, velocities, jointState, contacts, energy, signals };
  }

  physicalSummary(): PhysicalSummary {
    const start = this.comAtScoreStart ?? this.startCom;
    const dObj = this.objectsEnergy() - this.objEnergy0;
    return {
      mass: this.machineMass,
      partCount: this.nParts,
      jointCount: this.joints.filter((j) => j.source === 'machine').length,
      motorCount: this.motorsById.length,
      complexity: this.complexity,
      energyUsed: this.energyUsed,
      workDone: this.workDone,
      peakPower: this.peakPower,
      displacement: { x: this.nParts ? this.comX - start.x : 0, y: this.nParts ? this.comY - start.y : 0 },
      maxSpeed: this.maxSpeed,
      maxPenetration: this.maxPenetration,
      peakJointForce: this.peakJointForce,
      efficiency: this.energyUsed > 1e-9 ? clamp(Math.max(0, dObj) / this.energyUsed, 0, 1) : 0,
      brokenJoints: this.brokenJoints,
    };
  }

  behavior(): number[] {
    const out = new Array<number>(BEHAVIOR_DIMS).fill(0);
    if (!this.nParts) return out;
    const b = this.spec.world.bounds;
    const W = Math.max(1e-6, b.max.x - b.min.x), H = Math.max(1e-6, b.max.y - b.min.y);
    const n = Math.max(1, this.bSteps);
    const g = Math.max(1e-6, Math.hypot(this.gx, this.gy) || 9.81);
    const eSpec = this.energyUsed / Math.max(1e-6, this.machineMass * g);
    const spin = this.bSpin / n;
    const maxMass = num(this.spec.build?.limits?.maxMass, 0);
    const vals = [
      (this.comX - b.min.x) / W,
      (this.comY - b.min.y) / H,
      this.bSteps ? (this.bHeight / n - b.min.y) / H : (this.comY - b.min.y) / H,
      this.bPath / (this.bPath + 0.25 * W),
      spin / (spin + Math.PI),
      this.bContact / n,
      eSpec / (eSpec + 1),
      maxMass > 0 ? this.machineMass / maxMass : this.machineMass / (this.machineMass + 10),
    ];
    for (let i = 0; i < BEHAVIOR_DIMS; i++) out[i] = finite(vals[i]) ? clamp(vals[i], 0, 1) : 0;
    return out;
  }

  signals(): Record<string, number> {
    const out: Record<string, number> = {};
    this.sensorIds.forEach((id, i) => { out[id] = this.sensorValues[i]; });
    this.controllerIds.forEach((id, i) => { out[id] = this.ctrlValues[i]; });
    return out;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this._done = true;
    try { this.world.free(); } catch { /* already freed */ }
  }

  // ───────────────────────────── build: challenge ─────────────────────────────

  private material(name: string | undefined): MaterialSpec {
    const m = name ? this.spec.materials?.[name] : undefined;
    if (!m) return DEFAULT_MATERIAL;
    return {
      friction: clamp(num(m.friction, DEFAULT_MATERIAL.friction), 0, 4),
      restitution: clamp(num(m.restitution, DEFAULT_MATERIAL.restitution), 0, 0.95),
      density: clamp(num(m.density, DEFAULT_MATERIAL.density), 1e-3, 1e5),
      color: m.color,
    };
  }

  /** Collider descriptors for a ShapeSpec in a body frame. */
  private shapeDescs(s: ShapeSpec, pose: Pose | null): RAPIER_NS.ColliderDesc[] {
    const R = this.R;
    const out: RAPIER_NS.ColliderDesc[] = [];
    const place = (d: RAPIER_NS.ColliderDesc | null, local: Pose) => {
      if (!d) return;
      const p = pose ? composePose(pose, local) : local;
      d.setTranslation(p.x, p.y); d.setRotation(p.angle);
      out.push(d);
    };
    switch (s.type) {
      case 'box': {
        const w = num(s.width), h = num(s.height);
        if (w > 0 && h > 0) place(R.ColliderDesc.cuboid(w / 2, h / 2), { x: num(s.offset?.x), y: num(s.offset?.y), angle: num(s.offset?.angle) });
        break;
      }
      case 'circle': {
        const r = num(s.radius);
        if (r > 0) place(R.ColliderDesc.ball(r), { x: num(s.offset?.x), y: num(s.offset?.y), angle: 0 });
        break;
      }
      case 'polygon': {
        const pts = new Float32Array((s.vertices ?? []).flatMap((v) => [num(v?.x), num(v?.y)]));
        if (pts.length >= 6) place(R.ColliderDesc.convexHull(pts), { x: 0, y: 0, angle: 0 });
        break;
      }
      case 'polyline': {
        const pts = new Float32Array((s.points ?? []).flatMap((v) => [num(v?.x), num(v?.y)]));
        if (pts.length >= 4) place(R.ColliderDesc.polyline(pts), { x: 0, y: 0, angle: 0 });
        break;
      }
      case 'heightfield': {
        const hs = (s.heights ?? []).map((h) => num(h));
        const sp = num(s.spacing);
        if (hs.length >= 2 && sp > 0) {
          const width = (hs.length - 1) * sp;
          place(R.ColliderDesc.heightfield(new Float32Array(hs), { x: width, y: 1 }), { x: width / 2, y: 0, angle: 0 });
        }
        break;
      }
    }
    return out;
  }

  private buildTerrain(): void {
    for (const t of this.spec.terrain ?? []) {
      const pose: Pose = { x: num(t.pose?.x), y: num(t.pose?.y), angle: num(t.pose?.angle) };
      const mat = this.material(t.material);
      const o = shapeOutline([t.shape]);
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      accumulateAabb(o.polys, o.circles, pose.x, pose.y, pose.angle, box);
      for (const d of this.shapeDescs(t.shape, pose)) {
        d.setFriction(mat.friction).setRestitution(mat.restitution).setDensity(0)
          .setCollisionGroups(K.groups(K.ENV_BIT, 0xffff));
        const c = this.world.createCollider(d, this.anchorBody);
        this.colliderOwner.set(c.handle, TERRAIN);
        this.terrainColliders.push(c.handle);
        this.terrainAabbs.push(box);
      }
      this.terrainPoses.push(pose);
    }
  }

  /** Creates object bodies (returns count). Records are stored temporarily in this.bodies. */
  private buildObjectsPre(): number {
    const R = this.R;
    const objs = this.spec.objects ?? [];
    for (const o of objs) {
      const pose: Pose = { x: num(o.pose?.x), y: num(o.pose?.y), angle: num(o.pose?.angle) };
      const mat = this.material(o.material);
      const shapes = Array.isArray(o.shapes) ? o.shapes : [];
      const type = o.body === 'kinematic' ? 'kinematic' : o.body === 'static' ? 'static' : 'dynamic';
      let area = 0; for (const s of shapes) area += shapeArea(s);
      const massOverride = finite(o.mass) && o.mass > 0 && area > 0 ? o.mass : null;
      const density = massOverride !== null ? massOverride / area : mat.density;
      let motion: MotionState | null = null;
      let p0 = pose;
      if (type === 'kinematic' && o.motion) {
        motion = this.makeMotion(o.motion, pose, 0);
        p0 = this.motionPose(motion, 0);
      }
      const desc = type === 'dynamic' ? R.RigidBodyDesc.dynamic() : type === 'kinematic' ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.fixed();
      desc.setTranslation(p0.x, p0.y).setRotation(p0.angle).setCanSleep(false);
      const outline = shapeOutline(shapes);
      if (type === 'dynamic') {
        if (o.velocity) desc.setLinvel(num(o.velocity.x), num(o.velocity.y)).setAngvel(num(o.velocity.angular));
        if (outline.minDim < K.CCD_MIN_DIM) desc.setCcdEnabled(true);
      }
      const rb = this.world.createRigidBody(desc);
      const sensor = !!o.sensor;
      const noMachine = o.collidesWithMachine === false;
      const rec: BodyRec = {
        id: String(o.id), source: 'object', rb, colliders: [], type, alive: true,
        polys: outline.polys, circles: outline.circles, br: outline.boundingRadius, minDim: outline.minDim,
        nominalMass: density * area, tags: Array.isArray(o.tags) ? o.tags.map(String) : [], sensor, tracked: false,
        motion, fragile: o.fragile ? { maxAcceleration: num(o.fragile.maxAcceleration, Infinity) || Infinity, maxImpulse: num(o.fragile.maxImpulse, Infinity) || Infinity } : null,
        broken: false, partIndex: -1, spec: o, pose0: pose, touchOthers: [], touchForces: [], touchStamp: -1,
      };
      for (const s of shapes) {
        for (const d of this.shapeDescs(s, null)) {
          d.setFriction(mat.friction).setRestitution(mat.restitution).setDensity(density).setSensor(sensor)
            .setCollisionGroups(noMachine ? K.groups(K.NOMACHINE_BIT, K.ENV_BIT | K.NOMACHINE_BIT) : K.groups(K.ENV_BIT, 0xffff));
          if (sensor) d.setActiveCollisionTypes(R.ActiveCollisionTypes.ALL);
          const c = this.world.createCollider(d, rb);
          rec.colliders.push(c.handle);
        }
      }
      if (rec.fragile || type === 'kinematic') rec.tracked = true;
      this.bodies.push(rec);
    }
    return objs.length;
  }

  private buildObjectsPost(): void {
    for (let b = this.nParts; b < this.bodies.length; b++) {
      const rec = this.bodies[b];
      this.objectIndex.set(rec.id, b);
      for (const h of rec.colliders) this.colliderOwner.set(h, b);
      for (const t of rec.tags) { const l = this.tagIndex.get(t) ?? []; l.push(rec.id); this.tagIndex.set(t, l); }
      this.loadMassProps(b);
    }
  }

  private buildMountsAndRegions(): void {
    for (const r of this.spec.regions ?? []) this.regionIndex.set(String(r.id), r);
    for (const mt of this.spec.mounts ?? []) {
      const on = mt.on === 'ground' ? ANCHOR : this.objectIndex.get(mt.on) ?? ANCHOR;
      this.mountIndex.set(String(mt.id), { on, x: num(mt.position?.x), y: num(mt.position?.y) });
    }
  }

  private makeMotion(spec: MotionSpec, pose0: Pose, t0: number): MotionState {
    const st: MotionState = { spec, pose0, t0, pathLen: 0, cum: [0] };
    if (spec.type === 'path' && Array.isArray(spec.points) && spec.points.length) {
      const pts = spec.points;
      const n = spec.loop ? pts.length + 1 : pts.length;
      for (let i = 1; i < n; i++) {
        const p = pts[(i - 1) % pts.length], q = pts[i % pts.length];
        st.pathLen += Math.hypot(num(q.x) - num(p.x), num(q.y) - num(p.y));
        st.cum.push(st.pathLen);
      }
    }
    return st;
  }

  private motionPose(ms: MotionState, t: number): Pose {
    const s = ms.spec, p0 = ms.pose0;
    const tt = t - ms.t0;
    switch (s.type) {
      case 'oscillate': {
        const ax = num(s.axis?.x), ay = num(s.axis?.y), n = Math.hypot(ax, ay) || 1;
        const d = num(s.amplitude) * Math.sin(2 * Math.PI * num(s.frequency) * tt + num(s.phase));
        return { x: p0.x + (ax / n) * d, y: p0.y + (ay / n) * d, angle: p0.angle };
      }
      case 'linear': {
        const vx = num(s.velocity?.x), vy = num(s.velocity?.y), sp = Math.hypot(vx, vy);
        let dist = sp * tt;
        const wrap = num(s.wrapDistance);
        if (wrap > 0 && sp > 0) dist = ((dist % wrap) + wrap) % wrap;
        return sp > 0 ? { x: p0.x + (vx / sp) * dist, y: p0.y + (vy / sp) * dist, angle: p0.angle } : p0;
      }
      case 'rotate': return { x: p0.x, y: p0.y, angle: p0.angle + num(s.angularVelocity) * tt };
      case 'path': {
        const pts = s.points ?? [];
        if (!pts.length) return p0;
        if (pts.length === 1 || ms.pathLen <= 0) return { x: p0.x + num(pts[0].x), y: p0.y + num(pts[0].y), angle: p0.angle };
        let d = Math.max(0, num(s.speed) * tt);
        if (s.loop) d %= ms.pathLen; else d = Math.min(d, ms.pathLen);
        let i = 1; while (i < ms.cum.length - 1 && ms.cum[i] < d) i++;
        const seg = ms.cum[i] - ms.cum[i - 1], f = seg > 0 ? (d - ms.cum[i - 1]) / seg : 0;
        const p = pts[(i - 1) % pts.length], q = pts[i % pts.length];
        return { x: p0.x + num(p.x) + (num(q.x) - num(p.x)) * f, y: p0.y + num(p.y) + (num(q.y) - num(p.y)) * f, angle: p0.angle };
      }
    }
    return p0;
  }

  private bodyRb(b: number): RigidBody { return b === ANCHOR ? this.anchorBody : (this.bodies[b].rb as RigidBody); }

  private buildWorldJoints(): void {
    for (const js of this.spec.joints ?? []) {
      const a = js.a === 'ground' ? ANCHOR : this.objectIndex.get(js.a);
      const b = js.b === 'ground' ? ANCHOR : this.objectIndex.get(js.b);
      if (a === undefined || b === undefined || a === b) continue;
      const rec = this.newJointRec(String(js.id), 'world', js.kind, a, b, js.anchorA, js.anchorB);
      if (js.kind === 'prismatic') { const ax = num(js.axis?.x, 1), ay = num(js.axis?.y, 0), n = Math.hypot(ax, ay) || 1; rec.axisX = ax / n; rec.axisY = ay / n; }
      if (Array.isArray(js.limits) && finite(js.limits[0]) && finite(js.limits[1]) && js.limits[0] <= js.limits[1]) { rec.limited = true; rec.lo = js.limits[0]; rec.hi = js.limits[1]; }
      rec.stiffness = Math.max(0, num(js.stiffness)); rec.damping = Math.max(0, num(js.damping)); rec.rest = num(js.rest);
      rec.length = Math.max(0, num(js.length)); rec.rope = !!js.rope;
      if (js.drive && finite(js.drive.speed) && finite(js.drive.maxTorque)) rec.drive = { speed: js.drive.speed, maxTorque: Math.abs(js.drive.maxTorque), on: Math.max(0, num(js.drive.onTime)), off: Math.max(0, num(js.drive.offTime)) };
      if (js.load) rec.load = { viscous: Math.max(0, num(js.load.viscous)), coulomb: Math.max(0, num(js.load.coulomb)) };
      rec.breakForce = finite(js.breakForce) && js.breakForce > 0 ? js.breakForce : Infinity;
      if (js.kind === 'spring') rec.length = finite(js.rest) && js.rest >= 0 ? js.rest : rec.length > 0 ? rec.length : -1; // -1: built length
      this.createRapierJoint(rec, true);
      this.worldJointIndex.set(rec.id, this.joints.length);
      this.joints.push(rec);
      for (const e of [a, b]) if (e >= 0) this.bodies[e].tracked = true;
    }
  }

  private newJointRec(id: string, source: 'machine' | 'world', kind: JointKind, a: number, b: number, anchorA: Vec2 | undefined, anchorB: Vec2 | undefined): JointRec {
    return {
      id, source, kind, a, b,
      ax: num(anchorA?.x), ay: num(anchorA?.y), bx: num(anchorB?.x), by: num(anchorB?.y),
      axisX: 1, axisY: 0, delta: 0, handle: null, broken: false, breakForce: Infinity,
      limited: false, lo: 0, hi: 0, q: 0, qd: 0, raw: 0,
      stiffness: 0, damping: 0, rest: 0, length: 0, rope: false,
      motor: null, drive: null, load: null, driveTau: 0, qStartDrive: 0, driveState: { integ: 0, inv: 0 },
      reaction: 0, reactionPrev: 0, violSteps: 0, sceneIndex: 0, edge: kind !== 'spring',
    };
  }

  /** World position of a local anchor (b = ANCHOR → anchor is already world). */
  private anchorWorld(b: number, lx: number, ly: number, out: { x: number; y: number }): void {
    if (b === ANCHOR) { out.x = lx; out.y = ly; return; }
    const c = Math.cos(this.pa[b]), s = Math.sin(this.pa[b]);
    out.x = this.px[b] + c * lx - s * ly; out.y = this.py[b] + s * lx + c * ly;
  }

  private toLocal(b: number, wx: number, wy: number): Vec2 {
    if (b === ANCHOR) return { x: wx, y: wy };
    const c = Math.cos(this.pa[b]), s = Math.sin(this.pa[b]);
    const dx = wx - this.px[b], dy = wy - this.py[b];
    return { x: c * dx + s * dy, y: -s * dx + c * dy };
  }

  private angleOf(b: number): number { return b === ANCHOR ? 0 : this.pa[b]; }

  /**
   * Create the Rapier joint for a record. Joint coordinates are measured from
   * the built configuration: revolute angle 0 and prismatic slide 0 as built.
   */
  private createRapierJoint(j: JointRec, contactsOff: boolean): void {
    const R = this.R;
    const A = this.vecA, B = this.vecB;
    this.anchorWorld(j.a, j.ax, j.ay, A);
    this.anchorWorld(j.b, j.bx, j.by, B);
    const rigidPoint = j.kind === 'revolute' || j.kind === 'weld' || j.kind === 'prismatic';
    if (rigidPoint && Math.hypot(A.x - B.x, A.y - B.y) > 1e-6) {
      // Make the anchors coincide: a static side is authoritative, else body A.
      if (j.b !== ANCHOR && this.bodies[j.b].type === 'dynamic') { const l = this.toLocal(j.b, A.x, A.y); j.bx = l.x; j.by = l.y; }
      else { const l = this.toLocal(j.a, B.x, B.y); j.ax = l.x; j.ay = l.y; }
    }
    j.delta = this.angleOf(j.b) - this.angleOf(j.a);
    const a1 = { x: j.ax, y: j.ay }, a2 = { x: j.bx, y: j.by };
    let jd: RAPIER_NS.JointData;
    const built = Math.hypot(A.x - B.x, A.y - B.y);
    switch (j.kind) {
      case 'revolute': jd = R.JointData.revolute(a1, a2); break;
      case 'prismatic': jd = R.JointData.prismatic(a1, a2, { x: j.axisX, y: j.axisY }); break;
      case 'weld': jd = R.JointData.fixed(a1, j.delta, a2, 0); break;
      case 'spring': {
        if (j.length < 0) j.length = built;
        jd = R.JointData.spring(j.length, j.stiffness, j.damping, a1, a2);
        break;
      }
      case 'distance': default: {
        let L = j.length;
        if (!(L > 0)) L = built;
        if (j.rope) { if (built > L) L = built; }
        else if (Math.abs(L - built) > 0.02 * built + 1e-3) L = built;
        j.length = Math.max(L, 1e-4);
        jd = R.JointData.rope(j.length, a1, a2);
        break;
      }
    }
    const h = this.world.createImpulseJoint(jd, this.bodyRb(j.a), this.bodyRb(j.b), true);
    const raw = this.world.impulseJoints.raw;
    if (j.kind === 'revolute') {
      if (Math.abs(j.delta) > 0) { const rr = R.RotationOps.intoRaw(j.delta); raw.jointSetFrameX1(h.handle, rr); rr.free(); }
    } else if (j.kind === 'prismatic') {
      const base = Math.atan2(j.axisY, j.axisX);
      const r1 = R.RotationOps.intoRaw(base); raw.jointSetFrameX1(h.handle, r1); r1.free();
      const r2 = R.RotationOps.intoRaw(base - j.delta); raw.jointSetFrameX2(h.handle, r2); r2.free();
    } else if (j.kind === 'distance' && !j.rope) {
      raw.jointSetLimits(h.handle, R.JointAxis.LinX as unknown as Parameters<typeof raw.jointSetLimits>[1], j.length, j.length);
    }
    if (j.kind === 'revolute' || j.kind === 'prismatic') {
      const u = h as RAPIER_NS.UnitImpulseJoint;
      if (j.limited) {
        // Built configuration must be admissible: widen limits to include 0.
        if (j.lo > 0) j.lo = 0; if (j.hi < 0) j.hi = 0;
        u.setLimits(j.lo, j.hi);
      }
      if (j.stiffness > 0 || j.damping > 0) {
        u.configureMotorModel(R.MotorModel.ForceBased);
        u.configureMotorPosition(j.rest, j.stiffness, j.damping);
        u.setMotorMaxForce(K.SPRING_MAX_FORCE);
      }
    }
    if (contactsOff) h.setContactsEnabled(false);
    j.handle = h;
  }

  // ───────────────────────────── build: machine ─────────────────────────────

  private inertRecord(id: string): BodyRec {
    return {
      id, source: 'machine', rb: null, colliders: [], type: 'static', alive: false, polys: [], circles: [], br: 0, minDim: 1,
      nominalMass: 0, tags: [], sensor: false, tracked: false, motion: null, fragile: null, broken: false, partIndex: -1,
      pose0: { x: 0, y: 0, angle: 0 }, touchOthers: [], touchForces: [], touchStamp: -1,
    };
  }

  private preValidate(g: Genome): void {
    const lim = this.spec.build?.limits;
    const bld = this.spec.build;
    if (!Array.isArray(g.parts) || !Array.isArray(g.joints)) throw new InvalidGenome('genome lacks parts/joints arrays');
    const maxParts = Math.min(GENOME_LIMITS.maxParts, num(lim?.maxParts, Infinity));
    const maxJoints = Math.min(GENOME_LIMITS.maxJoints, num(lim?.maxJoints, Infinity));
    if (g.parts.length > maxParts) throw new InvalidGenome(`too many parts (${g.parts.length} > ${maxParts})`);
    if (g.joints.length > maxJoints) throw new InvalidGenome(`too many joints (${g.joints.length} > ${maxJoints})`);
    if ((g.gears?.length ?? 0) > GENOME_LIMITS.maxGears) throw new InvalidGenome('too many gears');
    if ((g.sensors?.length ?? 0) > GENOME_LIMITS.maxSensors) throw new InvalidGenome('too many sensors');
    if ((g.controllers?.length ?? 0) > GENOME_LIMITS.maxControllers) throw new InvalidGenome('too many controllers');
    const ids = new Set<string>();
    for (const p of g.parts) {
      if (!p || typeof p.id !== 'string') throw new InvalidGenome('part without id');
      if (ids.has(p.id)) throw new InvalidGenome(`duplicate part id ${p.id}`);
      ids.add(p.id);
      if (bld?.allowedParts && !bld.allowedParts.includes(p.kind)) throw new InvalidGenome(`part kind ${p.kind} not allowed`);
    }
    const jids = new Set<string>();
    let motors = 0, springs = 0;
    for (const j of g.joints) {
      if (!j || typeof j.id !== 'string') throw new InvalidGenome('joint without id');
      if (jids.has(j.id)) throw new InvalidGenome(`duplicate joint id ${j.id}`);
      jids.add(j.id);
      if (bld?.allowedJoints && !bld.allowedJoints.includes(j.kind)) throw new InvalidGenome(`joint kind ${j.kind} not allowed`);
      if ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor) motors++;
      if (j.kind === 'spring' || ((j.kind === 'revolute' || j.kind === 'prismatic') && num(j.stiffness) > 0)) springs++;
    }
    if (motors > 0 && bld && bld.allowMotors === false) throw new InvalidGenome('motors are not allowed');
    if (motors > num(lim?.maxMotors, Infinity)) throw new InvalidGenome(`too many motors (${motors})`);
    if (springs > num(lim?.maxSprings, Infinity)) throw new InvalidGenome(`too many springs (${springs})`);
    if ((g.gears?.length ?? 0) > 0 && bld && bld.allowGears === false) throw new InvalidGenome('gears are not allowed');
    if (bld?.allowedControllers) for (const c of g.controllers ?? []) if (c && !bld.allowedControllers.includes(c.kind)) throw new InvalidGenome(`controller kind ${c.kind} not allowed`);
  }

  private makePart(p: PartGene, index: number): BodyRec {
    const R = this.R;
    if (!p || typeof p !== 'object') throw new InvalidGenome(`part ${index} is not an object`);
    if (!finite(p.x) || !finite(p.y) || !finite(p.angle)) throw new InvalidGenome(`part ${p.id} pose is not finite`);
    const geo: PartGeometry | null = partGeometry(p);
    if (!geo) throw new InvalidGenome(`part ${p.id} has invalid geometry`);
    const density = clamp(num(p.density, 100), GENOME_LIMITS.minDensity, GENOME_LIMITS.maxDensity);
    const friction = clamp(num(p.friction, 0.6), 0, GENOME_LIMITS.maxFriction);
    const restitution = clamp(num(p.restitution, 0), 0, GENOME_LIMITS.maxRestitution);
    const layer = clamp(Math.floor(num(p.layer, 0)), 0, GENOME_LIMITS.maxLayers - 1);
    const spawn: Pose = { x: num(this.spec.build?.spawn?.x), y: num(this.spec.build?.spawn?.y), angle: num(this.spec.build?.spawn?.angle) };
    const wp = composePose(spawn, { x: p.x, y: p.y, angle: p.angle });
    const desc = R.RigidBodyDesc.dynamic().setTranslation(wp.x, wp.y).setRotation(wp.angle).setCanSleep(false);
    if (geo.minDim < K.CCD_MIN_DIM) desc.setCcdEnabled(true);
    const rb = this.world.createRigidBody(desc);
    const rec: BodyRec = {
      id: p.id, source: 'machine', rb, colliders: [], type: 'dynamic', alive: true,
      polys: geo.polys, circles: geo.circles, br: geo.boundingRadius, minDim: geo.minDim,
      nominalMass: density * geo.mass.area, tags: [], sensor: false, tracked: true, motion: null, fragile: null, broken: false,
      part: p, partIndex: index, pose0: wp, touchOthers: [], touchForces: [], touchStamp: -1,
    };
    const grp = K.groups(K.layerBit(layer), K.ENV_BIT | K.layerBit(layer));
    geo.shapes.forEach((s, k) => {
      for (const d of this.shapeDescs(s, null)) {
        d.setFriction(friction).setRestitution(restitution).setCollisionGroups(grp);
        if (geo.explicitMass) {
          if (k === 0) d.setMassProperties(density * geo.mass.area, { x: geo.mass.cx, y: geo.mass.cy }, density * geo.mass.j);
          else d.setMassProperties(0, { x: 0, y: 0 }, 0);
        } else d.setDensity(density);
        const c = this.world.createCollider(d, rb);
        rec.colliders.push(c.handle);
      }
    });
    this.materialArea += geo.mass.area;
    return rec;
  }

  private resolveEnd(ref: JointGene['a'] | undefined, anchor: Vec2 | undefined, kind: JointKind, usage: Map<string, number>): { body: number; ax: number; ay: number } {
    if (ref && typeof ref === 'object' && 'part' in ref) {
      const b = this.partIndex.get(ref.part);
      if (b === undefined) throw new InvalidGenome(`joint references unknown part ${ref.part}`);
      return { body: b, ax: num(anchor?.x), ay: num(anchor?.y) };
    }
    if (ref && typeof ref === 'object' && 'mount' in ref) {
      const mt = this.mountIndex.get(ref.mount);
      const ms = (this.spec.mounts ?? []).find((m) => m.id === ref.mount);
      if (!mt || !ms) throw new InvalidGenome(`joint references unknown mount ${ref.mount}`);
      if (ms.allowedJoints && !ms.allowedJoints.includes(kind)) throw new InvalidGenome(`mount ${ref.mount} does not accept ${kind} joints`);
      const used = (usage.get(ref.mount) ?? 0) + 1; usage.set(ref.mount, used);
      if (used > num(ms.capacity, 2)) throw new InvalidGenome(`mount ${ref.mount} capacity exceeded`);
      if (mt.on !== ANCHOR && !this.bodies[mt.on].alive) throw new InvalidGenome(`mount ${ref.mount} object missing`);
      return { body: mt.on, ax: mt.x + num(anchor?.x), ay: mt.y + num(anchor?.y) };
    }
    throw new InvalidGenome('joint endpoint is neither part nor mount');
  }

  private buildMachine(g: Genome): void {
    const lim = this.spec.build?.limits;
    for (let i = 0; i < this.nParts; i++) {
      this.partIndex.set(this.bodies[i].id, i);
      for (const h of this.bodies[i].colliders) this.colliderOwner.set(h, i);
      this.machineMass += this.m[i];
    }
    if (num(lim?.maxMass, Infinity) * 1.01 + 1e-9 < this.machineMass) throw new InvalidGenome(`mass ${this.machineMass.toFixed(3)} kg exceeds limit ${lim?.maxMass}`);
    if (num(lim?.maxMaterialArea, Infinity) * 1.01 + 1e-9 < this.materialArea) throw new InvalidGenome('material area exceeds limit');
    let best = -1; for (let i = 0; i < this.nParts; i++) if (best < 0 || this.m[i] > this.m[best]) best = i;
    this.mainBody = best;
    this.readState(true);

    const maxK = Math.min(GENOME_LIMITS.maxSpringStiffness, num(lim?.maxSpringStiffness, Infinity));
    const maxC = GENOME_LIMITS.maxSpringDamping;
    const allowPreload = !!lim?.allowPreload;
    const tauLimit = Math.min(GENOME_LIMITS.maxMotorTorque, Math.max(0, num(lim?.maxMotorTorque, GENOME_LIMITS.maxMotorTorque)));
    const speedLimit = Math.min(GENOME_LIMITS.maxMotorSpeed, Math.max(0, num(lim?.maxMotorSpeed, GENOME_LIMITS.maxMotorSpeed)));
    this.maxPower = finite(lim?.maxPower) && lim!.maxPower! > 0 ? lim!.maxPower! : Infinity;
    this.energyBudget = finite(lim?.energyBudget) && lim!.energyBudget! >= 0 ? lim!.energyBudget! : Infinity;
    const usage = new Map<string, number>();

    // sensors first (controllers reference them)
    const sensorIdx = new Map<string, number>();
    (g.sensors ?? []).slice(0, GENOME_LIMITS.maxSensors).forEach((s, i) => { if (s && typeof s.id === 'string' && !sensorIdx.has(s.id)) sensorIdx.set(s.id, i); });
    const { compiled, index: ctrlIdx } = compileControllers(Array.isArray(g.controllers) ? g.controllers : [], sensorIdx);
    this.controllers = compiled;
    this.controllerIds = (g.controllers ?? []).slice(0, compiled.length).map((c, i) => (c && typeof c.id === 'string' ? c.id : `c${i}`));
    this.ctrlValues = new Float64Array(compiled.length);
    this.ctrlLatch = new Uint8Array(compiled.length);

    const motorised: number[] = [];
    for (const jg of g.joints) {
      const kind = jg.kind;
      if (!['revolute', 'prismatic', 'weld', 'spring', 'distance'].includes(kind)) throw new InvalidGenome(`unknown joint kind ${String(kind)}`);
      const ea = this.resolveEnd(jg.a, jg.anchorA, kind, usage);
      const eb = this.resolveEnd(jg.b, jg.anchorB, kind, usage);
      if (ea.body === eb.body) throw new InvalidGenome(`joint ${jg.id} connects a body to itself`);
      if (ea.body < 0 && eb.body < 0) throw new InvalidGenome(`joint ${jg.id} connects two mounts`);
      const rec = this.newJointRec(jg.id, 'machine', kind, ea.body, eb.body, { x: ea.ax, y: ea.ay }, { x: eb.ax, y: eb.ay });
      if (!finite(rec.ax) || !finite(rec.ay) || !finite(rec.bx) || !finite(rec.by)) throw new InvalidGenome(`joint ${jg.id} anchors not finite`);
      rec.breakForce = finite(jg.breakForce) && jg.breakForce > 0 ? jg.breakForce : Infinity;
      if (jg.kind === 'revolute' || jg.kind === 'prismatic') {
        if (jg.kind === 'prismatic') {
          const ax = num(jg.axis?.x, 1), ay = num(jg.axis?.y, 0), n = Math.hypot(ax, ay);
          if (!(n > 1e-9)) throw new InvalidGenome(`prismatic ${jg.id} axis is zero`);
          rec.axisX = ax / n; rec.axisY = ay / n;
        }
        const lims = jg.limits;
        if (Array.isArray(lims) && finite(lims[0]) && finite(lims[1])) {
          rec.limited = true; rec.lo = Math.min(lims[0], lims[1]); rec.hi = Math.max(lims[0], lims[1]);
        } else if (jg.kind === 'prismatic') { rec.limited = true; rec.lo = -1; rec.hi = 1; }
        rec.stiffness = clamp(num(jg.stiffness), 0, maxK);
        rec.damping = clamp(num(jg.damping), 0, maxC);
        rec.rest = allowPreload ? num(jg.kind === 'revolute' ? jg.restAngle : jg.restPosition) : 0;
        if (jg.motor && typeof jg.motor === 'object') {
          const mg = jg.motor;
          rec.motor = {
            mode: mg.mode === 'position' ? 1 : 0,
            tauMax: Math.min(tauLimit, Math.max(0, num(mg.maxTorque))),
            wMax: Math.min(speedLimit, Math.max(0, num(mg.maxSpeed))),
            ctrl: typeof mg.controller === 'string' && ctrlIdx.has(mg.controller) ? ctrlIdx.get(mg.controller)! : -1,
            disabled: false, tau: 0, qStart: 0, power: 0, integ: 0, tauPrev: 0, qdPrev: 0, inv: 0,
          };
          motorised.push(this.joints.length);
        }
      } else if (jg.kind === 'spring') {
        rec.stiffness = clamp(num(jg.stiffness), 0, maxK);
        rec.damping = clamp(num(jg.damping), 0, maxC);
        rec.length = allowPreload && finite(jg.restLength) && jg.restLength >= 0 ? jg.restLength : -1;
        this.springCount++;
      } else if (jg.kind === 'distance') {
        rec.length = Math.max(0, num(jg.length)); rec.rope = !!jg.rope;
      }
      if ((jg.kind === 'revolute' || jg.kind === 'prismatic') && rec.stiffness > 0) this.springCount++;
      this.createRapierJoint(rec, true);
      if (rec.a >= 0) this.bodies[rec.a].tracked = true;
      if (rec.b >= 0) this.bodies[rec.b].tracked = true;
      this.machineJointIndex.set(rec.id, this.joints.length);
      this.joints.push(rec);
    }
    const byId = (x: number, y: number) => (this.joints[x].id < this.joints[y].id ? -1 : this.joints[x].id > this.joints[y].id ? 1 : 0);
    this.motorsById = motorised.slice().sort(byId);
    this.machineJointsById = [...this.machineJointIndex.values()].sort(byId);
    if (allowPreload) this.preloadEnergy = this.machineElasticFromCoords(true);

    // gears
    for (const gc of g.gears ?? []) {
      if (!gc) continue;
      const ja = this.machineJointIndex.get(gc.jointA), jb = this.machineJointIndex.get(gc.jointB);
      if (ja === undefined || jb === undefined) throw new InvalidGenome(`gear ${gc.id} references unknown joints`);
      if (this.joints[ja].kind !== 'revolute' || this.joints[jb].kind !== 'revolute') throw new InvalidGenome(`gear ${gc.id} must couple revolute joints`);
      if (!finite(gc.ratio) || gc.ratio === 0) throw new InvalidGenome(`gear ${gc.id} ratio invalid`);
      const mag = clamp(Math.abs(gc.ratio), 1 / GENOME_LIMITS.maxGearRatio, GENOME_LIMITS.maxGearRatio);
      this.gears.push({ ja, jb, ratio: Math.sign(gc.ratio) * mag, phi0: 0 });
    }

    // sensors
    const allowSensors = this.spec.build?.allowSensors !== false;
    const sensorGenes = (g.sensors ?? []).slice(0, GENOME_LIMITS.maxSensors);
    this.sensorIds = sensorGenes.map((s, i) => (s && typeof s.id === 'string' ? s.id : `s${i}`));
    this.sensors = sensorGenes.map((s): SensorRec => {
      if (!allowSensors || !s) return { kind: 'none' };
      const part = 'part' in s ? this.partIndex.get(s.part) : undefined;
      switch (s.kind) {
        case 'contact': return part === undefined ? { kind: 'none' } : { kind: 'contact', body: part };
        case 'distance': return part === undefined ? { kind: 'none' } : {
          kind: 'distance', body: part, ox: num(s.origin?.x), oy: num(s.origin?.y), dir: num(s.direction), range: clamp(num(s.range, 1), 0.01, 50),
          ray: new this.R.Ray({ x: 0, y: 0 }, { x: 1, y: 0 }),
        };
        case 'jointAngle': { const j = this.machineJointIndex.get(s.joint); return j === undefined ? { kind: 'none' } : { kind: 'jointAngle', joint: j }; }
        case 'tilt': return part === undefined ? { kind: 'none' } : { kind: 'tilt', body: part };
        case 'speed': return part === undefined ? { kind: 'none' } : { kind: 'speed', body: part };
        default: return { kind: 'none' };
      }
    });
    this.sensorValues = new Float64Array(this.sensors.length);
    this.complexity = this.nParts + g.joints.length + motorised.length + this.sensors.length + this.controllers.length + this.gears.length;
  }

  /** Initial placement checks: build envelope and deep overlap with terrain / objects. */
  private checkInitialPlacement(): string | null {
    const env = this.spec.build?.envelope;
    const box = [0, 0, 0, 0];
    for (let i = 0; i < this.nParts; i++) {
      const r = this.bodies[i];
      box[0] = Infinity; box[1] = Infinity; box[2] = -Infinity; box[3] = -Infinity;
      accumulateAabb(r.polys, r.circles, this.px[i], this.py[i], this.pa[i], box);
      if (env && (box[0] < num(env.min?.x, -Infinity) - K.ENVELOPE_TOL || box[1] < num(env.min?.y, -Infinity) - K.ENVELOPE_TOL ||
        box[2] > num(env.max?.x, Infinity) + K.ENVELOPE_TOL || box[3] > num(env.max?.y, Infinity) + K.ENVELOPE_TOL)) {
        return `part ${r.id} starts outside the build envelope`;
      }
      const limit = Math.max(K.INITIAL_OVERLAP_MIN, K.INITIAL_OVERLAP_FRAC * r.minDim);
      const check = (h: number, ob: number[]): string | null => {
        if (box[2] < ob[0] || box[0] > ob[2] || box[3] < ob[1] || box[1] > ob[3]) return null;
        const other = this.world.getCollider(h);
        if (!other || other.isSensor()) return null;
        for (const mh of r.colliders) {
          const mc = this.world.getCollider(mh);
          const sc = mc.contactCollider(other, 0);
          if (sc && sc.distance < -limit) return `part ${r.id} starts ${(-sc.distance).toFixed(3)} m inside the scenery`;
        }
        return null;
      };
      for (let t = 0; t < this.terrainColliders.length; t++) {
        const res = check(this.terrainColliders[t], this.terrainAabbs[t]);
        if (res) return res;
      }
      for (let b = this.nParts; b < this.bodies.length; b++) {
        const o = this.bodies[b];
        if (!o.alive || o.sensor || o.spec?.collidesWithMachine === false) continue;
        const ob = [Infinity, Infinity, -Infinity, -Infinity];
        accumulateAabb(o.polys, o.circles, this.px[b], this.py[b], this.pa[b], ob);
        for (const h of o.colliders) { const res = check(h, ob); if (res) return res; }
      }
    }
    return null;
  }

  // ───────────────────────────── state ─────────────────────────────

  private allocState(n: number): void {
    const f = () => new Float64Array(n);
    this.px = f(); this.py = f(); this.pa = f(); this.cx = f(); this.cy = f();
    this.vx = f(); this.vy = f(); this.w = f(); this.pcx = f(); this.pcy = f(); this.pvx = f(); this.pvy = f(); this.pw = f();
    this.m = f(); this.im = f(); this.I = f(); this.iI = f(); this.lcx = f(); this.lcy = f(); this.c0x = f(); this.c0y = f();
    this.ix = f(); this.iy = f(); this.ia = f(); this.ax = f(); this.ay = f(); this.cfx = f(); this.cfy = f();
    this.sfx = f(); this.sfy = f(); this.rx = f(); this.ry = f(); this.accHist = new Float64Array(n * 3);
    this.deg = new Int32Array(n); this.skipCheck = new Uint8Array(n); this.forced = new Uint8Array(n); this.penSteps = new Int32Array(n);
  }

  private loadMassProps(b: number): void {
    const r = this.bodies[b];
    if (!r.rb || r.type !== 'dynamic') { this.m[b] = r.nominalMass; this.im[b] = 0; this.I[b] = 0; this.iI[b] = 0; this.lcx[b] = 0; this.lcy[b] = 0; return; }
    const m = r.rb.mass(), I = r.rb.principalInertia();
    this.m[b] = m; this.im[b] = m > 0 ? 1 / m : 0; this.I[b] = I; this.iI[b] = I > 0 ? 1 / I : 0;
    const lc = r.rb.localCom(); this.lcx[b] = lc.x; this.lcy[b] = lc.y;
  }

  private isDyn(b: number): boolean { return b >= 0 && this.bodies[b].alive && this.bodies[b].type === 'dynamic'; }

  private readState(initial: boolean): void {
    for (let b = 0; b < this.bodies.length; b++) {
      const r = this.bodies[b];
      if (!r.alive || !r.rb) continue;
      if (!initial && r.type === 'static') continue;
      this.pcx[b] = this.cx[b]; this.pcy[b] = this.cy[b]; this.pvx[b] = this.vx[b]; this.pvy[b] = this.vy[b]; this.pw[b] = this.w[b];
      const rb = r.rb;
      const t = rb.translation(this.readVec);
      const a = rb.rotation();
      this.px[b] = t.x; this.py[b] = t.y; this.pa[b] = a;
      const c = Math.cos(a), s = Math.sin(a);
      this.cx[b] = t.x + c * this.lcx[b] - s * this.lcy[b];
      this.cy[b] = t.y + s * this.lcx[b] + c * this.lcy[b];
      if (r.type !== 'static') {
        const v = rb.linvel(this.readVec);
        this.vx[b] = v.x; this.vy[b] = v.y; this.w[b] = rb.angvel();
      }
      if (initial) {
        this.pcx[b] = this.cx[b]; this.pcy[b] = this.cy[b]; this.pvx[b] = this.vx[b]; this.pvy[b] = this.vy[b]; this.pw[b] = this.w[b];
        this.c0x[b] = this.cx[b]; this.c0y[b] = this.cy[b];
      }
    }
  }

  /** Velocity of a body point (world). */
  private pointVel(b: number, wx: number, wy: number, out: { x: number; y: number }): void {
    if (b === ANCHOR) { out.x = 0; out.y = 0; return; }
    const w = this.w[b];
    out.x = this.vx[b] - w * (wy - this.cy[b]);
    out.y = this.vy[b] + w * (wx - this.cx[b]);
  }

  private updateJointCoords(initial: boolean): void {
    const A = this.vecA, B = this.vecB;
    for (const j of this.joints) {
      if (j.broken) continue;
      switch (j.kind) {
        case 'revolute': {
          const raw = wrapAngle(this.angleOf(j.b) - this.angleOf(j.a) - j.delta);
          if (initial) { j.q = raw; } else j.q += wrapAngle(raw - j.raw);
          j.raw = raw;
          j.qd = (j.b >= 0 ? this.w[j.b] : 0) - (j.a >= 0 ? this.w[j.a] : 0);
          break;
        }
        case 'prismatic': {
          this.anchorWorld(j.a, j.ax, j.ay, A); this.anchorWorld(j.b, j.bx, j.by, B);
          const ang = this.angleOf(j.a), c = Math.cos(ang), s = Math.sin(ang);
          const nx = c * j.axisX - s * j.axisY, ny = s * j.axisX + c * j.axisY;
          j.q = (B.x - A.x) * nx + (B.y - A.y) * ny;
          const bx = B.x, by = B.y;
          this.pointVel(j.b, bx, by, B); const vbx = B.x, vby = B.y;
          this.pointVel(j.a, bx, by, A);
          j.qd = (vbx - A.x) * nx + (vby - A.y) * ny;
          break;
        }
        case 'spring': case 'distance': {
          this.anchorWorld(j.a, j.ax, j.ay, A); this.anchorWorld(j.b, j.bx, j.by, B);
          const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy);
          const prev = j.q; j.q = L;
          j.qd = initial ? 0 : (L - prev) / this.dt;
          break;
        }
        default: j.q = 0; j.qd = 0;
      }
    }
  }

  // ───────────────────────────── per-step dynamics ─────────────────────────────

  private processEvents(t: number): void {
    while (this.nextEvent < this.events.length && this.events[this.nextEvent].at <= t + 1e-9) {
      const ev = this.events[this.nextEvent++];
      try { this.applyEvent(ev, t); } catch { /* malformed event: ignore */ }
    }
  }

  private targetBodies(target: string): number[] {
    if (target === 'random') {
      const pool: number[] = [];
      for (let b = 0; b < this.bodies.length; b++) if (this.isDyn(b)) pool.push(b);
      return pool.length ? [pool[this.rng.int(0, pool.length - 1)]] : [];
    }
    return this.resolveRef(target).bodies.filter((b) => this.isDyn(b));
  }

  private rebaseline(fn: () => void): void {
    const before = this.totalEnergy();
    fn();
    const after = this.totalEnergy();
    this.eAllowed += after - before;
  }

  private applyEvent(ev: EventSpec, t: number): void {
    switch (ev.type) {
      case 'impulse': {
        let jx = num(ev.impulse?.x), jy = num(ev.impulse?.y);
        const jit = num(ev.jitter);
        if (jit > 0) { const a = this.rng.range(-jit, jit), c = Math.cos(a), s = Math.sin(a); [jx, jy] = [c * jx - s * jy, s * jx + c * jy]; }
        const bodies = this.targetBodies(String(ev.target));
        let M = 0; for (const b of bodies) M += this.m[b];
        for (const b of bodies) {
          const f = bodies.length > 1 && M > 0 ? this.m[b] / M : 1;
          this.ix[b] += jx * f; this.iy[b] += jy * f; this.skipCheck[b] = 1;
          const Jx = jx * f, Jy = jy * f;
          this.eInputs += Math.abs(this.vx[b] * Jx + this.vy[b] * Jy) + (Jx * Jx + Jy * Jy) * this.im[b] * 0.5;
        }
        break;
      }
      case 'force': {
        const bodies = this.targetBodies(String(ev.target));
        if (bodies.length) this.forceEvents.push({ bodies, fx: num(ev.force?.x), fy: num(ev.force?.y), until: t + Math.max(0, num(ev.duration)) });
        break;
      }
      case 'disableMotor': {
        const live = this.motorsById.filter((i) => !this.joints[i].motor!.disabled);
        const idx = ev.motor === 'random' ? (live.length ? live[this.rng.int(0, live.length - 1)] : -1) : this.motorsById[Math.floor(num(ev.motor, -1))] ?? -1;
        if (idx >= 0 && this.joints[idx].motor) { this.joints[idx].motor!.disabled = true; this.joints[idx].motor!.tau = 0; }
        break;
      }
      case 'breakJoint': {
        const live = this.machineJointsById.filter((i) => !this.joints[i].broken);
        const idx = ev.joint === 'random' ? (live.length ? live[this.rng.int(0, live.length - 1)] : -1) : this.machineJointsById[Math.floor(num(ev.joint, -1))] ?? -1;
        if (idx >= 0) this.rebaseline(() => this.breakJoint(idx));
        break;
      }
      case 'setGravity': {
        const gx = num(ev.gravity?.x), gy = num(ev.gravity?.y);
        this.rebaseline(() => { this.gx = gx; this.gy = gy; this.world.gravity = { x: gx, y: gy }; });
        break;
      }
      case 'setWind': this.windX = num(ev.wind?.x); this.windY = num(ev.wind?.y); break;
      case 'removeObject': {
        const b = this.objectIndex.get(String(ev.object));
        if (b === undefined || !this.bodies[b].alive) break;
        this.rebaseline(() => {
          const r = this.bodies[b];
          for (const j of this.joints) if (!j.broken && (j.a === b || j.b === b)) { j.broken = true; j.handle = null; if (j.source === 'machine') this.brokenJoints++; }
          this.world.removeRigidBody(r.rb!);
          r.alive = false; r.rb = null;
          this.vx[b] = 0; this.vy[b] = 0; this.w[b] = 0;
        });
        break;
      }
      case 'releaseObject': {
        const b = this.objectIndex.get(String(ev.object));
        if (b === undefined || !this.bodies[b].alive || this.bodies[b].type === 'dynamic') break;
        this.rebaseline(() => {
          const r = this.bodies[b];
          r.rb!.setBodyType(this.R.RigidBodyType.Dynamic, true);
          r.type = 'dynamic'; r.motion = null;
          this.loadMassProps(b);
          this.c0x[b] = this.cx[b]; this.c0y[b] = this.cy[b];
        });
        break;
      }
      case 'setMotion': {
        const b = this.objectIndex.get(String(ev.object));
        if (b === undefined || !this.bodies[b].alive || this.bodies[b].type === 'dynamic') break;
        const r = this.bodies[b];
        if (r.type === 'static') { r.rb!.setBodyType(this.R.RigidBodyType.KinematicPositionBased, true); r.type = 'kinematic'; r.tracked = true; }
        r.motion = ev.motion ? this.makeMotion(ev.motion, { x: this.px[b], y: this.py[b], angle: this.pa[b] }, t) : null;
        if (r.motion && ev.motion) {
          // Re-anchor so that the motion starts from the current pose.
          const p = this.motionPose(r.motion, t);
          r.motion.pose0 = { x: 2 * this.px[b] - p.x, y: 2 * this.py[b] - p.y, angle: 2 * this.pa[b] - p.angle };
        }
        break;
      }
    }
  }

  private driveKinematics(tNext: number): void {
    const v = this.vecA;
    const ts = Math.max(0, tNext);
    for (let b = this.nParts; b < this.bodies.length; b++) {
      const r = this.bodies[b];
      if (!r.alive || r.type !== 'kinematic' || !r.motion || !r.rb) continue;
      if (tNext <= 0 && r.motion.t0 === 0) continue; // frozen during settle
      const p = this.motionPose(r.motion, ts);
      v.x = p.x; v.y = p.y;
      r.rb.setNextKinematicTranslation(v);
      r.rb.setNextKinematicRotation(p.angle);
    }
  }

  /** Air drag, wind and force events (as impulses). */
  private applyEnvironment(t: number): void {
    const dt = this.dt;
    const drag = this.airDrag > 0 ? 1 - Math.exp(-this.airDrag * dt) : 0;
    const wx = this.windX, wy = this.windY, wm = Math.hypot(wx, wy);
    if (drag > 0 || wm > 0) {
      for (let b = 0; b < this.bodies.length; b++) {
        if (!this.isDyn(b)) continue;
        const m = this.m[b];
        let jx = 0, jy = 0;
        if (drag > 0) { jx -= m * this.vx[b] * drag; jy -= m * this.vy[b] * drag; }
        if (wm > 0 && m > 0) {
          const gamma = (K.WIND_COEF * wm * 2 * this.bodies[b].br) / m;
          const f = 1 - Math.exp(-gamma * dt);
          const Jx = m * (wx - this.vx[b]) * f, Jy = m * (wy - this.vy[b]) * f;
          jx += Jx; jy += Jy;
          this.eInputs += Math.abs(Jx * (this.vx[b] + 0.5 * Jx / m) + Jy * (this.vy[b] + 0.5 * Jy / m));
        }
        this.ix[b] += jx; this.iy[b] += jy;
      }
    }
    if (this.forceEvents.length) {
      for (let k = this.forceEvents.length - 1; k >= 0; k--) {
        const fe = this.forceEvents[k];
        if (t >= fe.until) { this.forceEvents.splice(k, 1); continue; }
        let M = 0; for (const b of fe.bodies) if (this.isDyn(b)) M += this.m[b];
        for (const b of fe.bodies) {
          if (!this.isDyn(b)) continue;
          const f = fe.bodies.length > 1 && M > 0 ? this.m[b] / M : 1;
          const Jx = fe.fx * f * dt, Jy = fe.fy * f * dt;
          this.ix[b] += Jx; this.iy[b] += Jy;
          this.eInputs += Math.abs(this.vx[b] * Jx + this.vy[b] * Jy) + (Jx * Jx + Jy * Jy) * this.im[b] * 0.5;
        }
      }
    }
  }

  private evalSensors(): void {
    const sv = this.sensorValues;
    for (let i = 0; i < this.sensors.length; i++) {
      const s = this.sensors[i];
      let v = 0;
      switch (s.kind) {
        case 'contact': {
          const r = this.bodies[s.body];
          v = 0;
          for (let k = 0; k < r.touchOthers.length; k++) { const o = r.touchOthers[k]; if (o === TERRAIN || (o >= this.nParts)) { v = 1; break; } }
          break;
        }
        case 'distance': {
          const b = s.body; const c = Math.cos(this.pa[b]), sn = Math.sin(this.pa[b]);
          const ox = this.px[b] + c * s.ox - sn * s.oy, oy = this.py[b] + sn * s.ox + c * s.oy;
          const ang = this.pa[b] + s.dir;
          s.ray.origin.x = ox; s.ray.origin.y = oy; s.ray.dir.x = Math.cos(ang); s.ray.dir.y = Math.sin(ang);
          const hit = this.world.castRay(s.ray, s.range, true, this.R.QueryFilterFlags.EXCLUDE_SENSORS, K.groups(K.ENV_BIT, K.ENV_BIT | K.NOMACHINE_BIT));
          v = hit ? clamp(hit.timeOfImpact / s.range, 0, 1) : 1;
          break;
        }
        case 'jointAngle': {
          const j = this.joints[s.joint];
          if (j.kind === 'revolute' || j.kind === 'prismatic') {
            v = j.limited && j.hi > j.lo ? (2 * (j.q - j.lo)) / (j.hi - j.lo) - 1 : wrapAngle(j.q) / Math.PI;
          } else v = 0;
          break;
        }
        case 'tilt': v = wrapAngle(this.pa[s.body]) / Math.PI; break;
        case 'speed': v = this.vx[s.body] / 10; break;
        default: v = 0;
      }
      sv[i] = finite(v) ? clamp(v, -1, 1) : 0;
    }
  }

  /** Inverse effective inertia (revolute) / mass (prismatic) seen by an actuator on joint j — a lower bound on the true inertia. */
  private jointInvEff(j: JointRec): number {
    const a = j.a, b = j.b;
    const dA = this.isDyn(a), dB = this.isDyn(b);
    if (!dA && !dB) return 0;
    const A = this.vecA;
    if (j.kind === 'prismatic') {
      this.anchorWorld(j.b, j.bx, j.by, A);
      const ang = this.angleOf(a), c = Math.cos(ang), s = Math.sin(ang);
      const nx = c * j.axisX - s * j.axisY, ny = s * j.axisX + c * j.axisY;
      let inv = 0;
      if (dA) { const rx = A.x - this.cx[a], ry = A.y - this.cy[a], cr = rx * ny - ry * nx; inv += this.im[a] + this.iI[a] * cr * cr; }
      if (dB) { const rx = A.x - this.cx[b], ry = A.y - this.cy[b], cr = rx * ny - ry * nx; inv += this.im[b] + this.iI[b] * cr * cr; }
      return inv;
    }
    this.anchorWorld(j.a, j.ax, j.ay, A);
    let wA = 0, iA = 0, pAx = 0, pAy = 0, wB = 0, iB = 0, pBx = 0, pBy = 0;
    if (dA) { wA = this.im[a]; iA = this.iI[a]; pAx = -(A.y - this.cy[a]); pAy = A.x - this.cx[a]; }
    if (dB) { wB = this.im[b]; iB = this.iI[b]; pBx = -(A.y - this.cy[b]); pBy = A.x - this.cx[b]; }
    const k11 = wA + wB + iA * pAx * pAx + iB * pBx * pBx;
    const k12 = iA * pAx * pAy + iB * pBx * pBy;
    const k22 = wA + wB + iA * pAy * pAy + iB * pBy * pBy;
    const det = k11 * k22 - k12 * k12;
    const bx = -(iA * pAx + iB * pBx), by = -(iA * pAy + iB * pBy);
    let inv = iA + iB;
    if (det > 1e-18 * (k11 * k22 + 1e-30)) inv -= (bx * (k22 * bx - k12 * by) + by * (-k12 * bx + k11 * by)) / det;
    return inv > 0 ? inv : 0;
  }

  /** Apply an actuator effort (torque or force) for one step on joint j: equal and opposite. */
  private applyJointEffort(j: JointRec, eff: number): void {
    const dt = this.dt;
    if (j.kind === 'revolute') {
      if (j.b >= 0) this.ia[j.b] += eff * dt;
      if (j.a >= 0) this.ia[j.a] -= eff * dt;
      return;
    }
    if (j.kind !== 'prismatic') return;
    const A = this.vecA;
    this.anchorWorld(j.b, j.bx, j.by, A);
    const ang = this.angleOf(j.a), c = Math.cos(ang), s = Math.sin(ang);
    const fx = (c * j.axisX - s * j.axisY) * eff * dt, fy = (s * j.axisX + c * j.axisY) * eff * dt;
    if (this.isDyn(j.b)) { const b = j.b; this.ix[b] += fx; this.iy[b] += fy; this.ia[b] += (A.x - this.cx[b]) * fy - (A.y - this.cy[b]) * fx; }
    if (this.isDyn(j.a)) { const a = j.a; this.ix[a] -= fx; this.iy[a] -= fy; this.ia[a] -= (A.x - this.cx[a]) * fy - (A.y - this.cy[a]) * fx; }
  }

  /**
   * PI velocity servo. Proportional gain K = SERVO_GAIN·I_eff/dt (I_eff a lower bound of the
   * true effective inertia → stable); integral time constant SERVO_TI with conditional
   * integration (anti-windup). `state` carries the integral term between steps.
   */
  private servo(j: JointRec, target: number, tauMax: number, state: { integ: number; inv: number } | null): number {
    const inv = this.jointInvEff(j);
    if (state) state.inv = inv;
    if (!(inv > 0) || !(tauMax > 0)) { if (state) state.integ = 0; return 0; }
    const gain = K.SERVO_GAIN / (inv * this.dt);
    const e = target - j.qd;
    const p = gain * e;
    if (!state) return clamp(p, -tauMax, tauMax);
    const raw = p + state.integ;
    // conditional integration: do not wind further into saturation
    if (!((raw >= tauMax && e > 0) || (raw <= -tauMax && e < 0))) {
      state.integ = clamp(state.integ + (gain * e * this.dt) / K.SERVO_TI, -tauMax, tauMax);
    }
    return clamp(p + state.integ, -tauMax, tauMax);
  }

  private applyMotors(): void {
    const motors = this.motorsById;
    if (!motors.length) return;
    for (const ji of motors) {
      const j = this.joints[ji], mo = j.motor!;
      mo.qStart = j.q;
      if (j.broken || mo.disabled || this.cutOut) { mo.tau = 0; mo.integ = 0; continue; }
      const s = mo.ctrl >= 0 ? this.ctrlValues[mo.ctrl] : 0;
      let target: number;
      if (mo.mode === 0) target = s * mo.wMax;
      else {
        const qt = j.limited && j.hi > j.lo ? j.lo + ((j.hi - j.lo) * (s + 1)) / 2 : s * Math.PI;
        target = clamp(K.POS_LOOP_RATE * (qt - j.q), -mo.wMax, mo.wMax);
      }
      mo.tau = this.servo(j, target, mo.tauMax, mo);
    }
    let scale = this.powerScale;
    const capped = Number.isFinite(this.maxPower), budgeted = Number.isFinite(this.energyBudget);
    if (capped || budgeted) {
      const remaining = Math.max(0, this.energyBudget - this.energyUsed - this.preloadEnergy);
      const limit = Math.min(capped ? this.maxPower : Infinity, budgeted ? remaining / this.dt : Infinity);
      if (this.predictPower(scale) > limit) {
        let lo = 0, hi = scale;
        for (let it = 0; it < 12; it++) { const mid = 0.5 * (lo + hi); if (this.predictPower(mid) > limit) hi = mid; else lo = mid; }
        scale = lo;
      }
    }
    for (const ji of motors) {
      const j = this.joints[ji], mo = j.motor!;
      mo.tauPrev = mo.tau * scale; mo.qdPrev = j.qd;
      if (mo.tau === 0) continue;
      mo.tau *= scale;
      this.applyJointEffort(j, mo.tau);
    }
  }

  /**
   * Predicted actuator power for a torque scale: joint speed extrapolated from the last
   * step's acceleration plus the free-inertia response to the change in torque.
   */
  private predictPower(scale: number): number {
    let p = 0;
    for (const ji of this.motorsById) {
      const j = this.joints[ji], mo = j.motor!;
      if (mo.tau === 0) continue;
      const tau = mo.tau * scale;
      const qd = j.qd + (j.qd - mo.qdPrev) + (tau - mo.tauPrev) * this.dt * mo.inv;
      p += Math.abs(tau) * Math.max(Math.abs(qd), Math.abs(j.qd));
    }
    return p;
  }

  private applyWorldJointEfforts(t: number, scored: boolean): void {
    for (const j of this.joints) {
      if (j.source !== 'world' || j.broken || (!j.drive && !j.load)) continue;
      j.driveTau = 0;
      let eff = 0;
      if (j.drive && scored) {
        const d = j.drive;
        const period = d.on + d.off;
        const on = d.on <= 0 || d.off <= 0 || (t % period) < d.on;
        if (on) eff += this.servo(j, d.speed, d.maxTorque, j.driveState);
      }
      if (j.load) {
        const inv = this.jointInvEff(j);
        let tl = -(j.load.viscous * j.qd) - j.load.coulomb * Math.sign(j.qd);
        const cap = inv > 0 ? (0.9 * Math.abs(j.qd)) / (inv * this.dt) : 0;
        tl = clamp(tl, -cap, cap);
        eff += tl;
      }
      j.driveTau = eff;
      if (eff !== 0) this.applyJointEffort(j, eff);
      j.qStartDrive = j.q;
    }
  }

  private applyGears(): void {
    if (!this.gears.length) return;
    const dt = this.dt;
    const maxImp = K.GEAR_MAX_TORQUE * dt;
    for (let pass = 0; pass < 2; pass++) {
      for (const g of this.gears) {
        const A = this.joints[g.ja], B = this.joints[g.jb];
        if (A.broken || B.broken) continue;
        const wA = this.predOmega(A.b) - this.predOmega(A.a), wB = this.predOmega(B.b) - this.predOmega(B.a);
        const r = g.ratio;
        const err = wB - r * wA;
        const phi = B.q - r * A.q - g.phi0;
        const target = (-K.GEAR_PHASE_GAIN * phi) / dt;
        const invA = this.jointInvEff(A), invB = this.jointInvEff(B);
        const den = invB + r * r * invA;
        if (!(den > 0)) continue;
        const lam = clamp((K.GEAR_GAIN * (target - err)) / den, -maxImp, maxImp);
        if (B.b >= 0) this.ia[B.b] += lam; if (B.a >= 0) this.ia[B.a] -= lam;
        if (A.b >= 0) this.ia[A.b] -= r * lam; if (A.a >= 0) this.ia[A.a] += r * lam;
      }
    }
  }

  private predOmega(b: number): number { return this.isDyn(b) ? this.w[b] + this.ia[b] * this.iI[b] : b >= 0 ? this.w[b] : 0; }

  /**
   * Apply the step's accumulated impulses as constant forces/torques over the step
   * (Rapier integrates user forces per solver substep, like gravity), so actuator
   * work τ·Δq and power τ·ω stay consistent.
   */
  private flushImpulses(): void {
    const v = this.vecA;
    const inv = 1 / this.dt;
    for (let b = 0; b < this.bodies.length; b++) {
      this.ax[b] = this.ix[b]; this.ay[b] = this.iy[b];
      if (!this.isDyn(b)) { this.forced[b] = 0; continue; }
      const rb = this.bodies[b].rb!;
      const has = this.ix[b] !== 0 || this.iy[b] !== 0 || this.ia[b] !== 0;
      if (this.forced[b] && !has) { rb.resetForces(false); rb.resetTorques(false); this.forced[b] = 0; continue; }
      if (!has) continue;
      if (this.forced[b]) { rb.resetForces(false); rb.resetTorques(false); }
      v.x = this.ix[b] * inv; v.y = this.iy[b] * inv;
      rb.addForce(v, true);
      rb.addTorque(this.ia[b] * inv, true);
      this.forced[b] = 1;
    }
  }

  private accountMotors(scored: boolean): void {
    let p = 0;
    const dt = this.dt;
    for (const ji of this.motorsById) {
      const j = this.joints[ji], mo = j.motor!;
      if (mo.tau === 0 || j.broken) { mo.power = 0; continue; }
      const W = mo.tau * (j.q - mo.qStart);
      mo.power = mo.tau * j.qd; // instantaneous mechanical power at the end of the step
      this.energyUsed += Math.abs(W);
      if (W > 0) this.workDone += W;
      p += Math.abs(mo.power);
    }
    this.power = p;
    if (scored && p > this.peakPower) this.peakPower = p;
    if (Number.isFinite(this.maxPower)) {
      if (p > this.maxPower) this.powerScale = Math.max(0.05, this.powerScale * (this.maxPower / p));
      else this.powerScale = Math.min(1, this.powerScale * 1.02);
    }
    if (this.energyUsed + this.preloadEnergy >= this.energyBudget - Math.max(1e-6, 1e-4 * this.energyBudget) && !this.cutOut) {
      this.cutOut = true;
      for (const ji of this.motorsById) this.joints[ji].motor!.tau = 0;
    }
    // challenge drives: external energy input
    for (const j of this.joints) {
      if (j.source !== 'world' || !j.driveTau) continue;
      const q0 = j.qStartDrive;
      this.eInputs += Math.abs(j.driveTau * (j.q - q0));
    }
  }

  // ───────────────────────────── contacts ─────────────────────────────

  private onManifold(mf: RAPIER_NS.TempContactManifold, flipped: boolean): void {
    const n = mf.numContacts();
    if (!n) return;
    const nn = mf.normal(this.normalTmp);
    const nx = nn.x, ny = nn.y;
    let fx = 0, fy = 0, imp = 0, md = Infinity, active = false;
    for (let k = 0; k < n; k++) {
      const ci = mf.contactImpulse(k), ti = mf.contactTangentImpulse(k), d = mf.contactDist(k);
      imp += ci; fx += ci * nx - ti * ny; fy += ci * ny + ti * nx;
      if (d < md) md = d;
      if (ci > 0 || d < K.TOUCH_DIST) active = true;
    }
    // force on manifold collider2; convert to force on the *queried* collider
    const sgn = flipped ? 1 : -1;
    const cb = this.cb;
    cb.fx += sgn * fx; cb.fy += sgn * fy; cb.imp += imp;
    if (md < cb.minDist) cb.minDist = md;
    if (active) cb.active = true;
  }

  private contactPass(): void {
    const np = this.world.narrowPhase;
    const bodiesSet = this.world.bodies;
    const dt = this.dt;
    const stamp = this.stepIndex;
    for (let b = 0; b < this.bodies.length; b++) {
      const r = this.bodies[b];
      if (!r.tracked) continue;
      this.cfx[b] = 0; this.cfy[b] = 0;
      r.touchOthers.length = 0; r.touchForces.length = 0; r.touchStamp = stamp;
    }
    this.pairMemo.clear();
    let ground = 0;
    let kinWork = 0;
    for (let b = 0; b < this.bodies.length; b++) {
      const r = this.bodies[b];
      if (!r.tracked || !r.alive) continue;
      let deepest = 0;
      for (const h of r.colliders) {
        this.tmpOthers.length = 0;
        np.contactPairsWith(h, this.pushOther);
        for (let k = 0; k < this.tmpOthers.length; k++) {
          const h2 = this.tmpOthers[k];
          const o = this.colliderOwner.get(h2);
          if (o === undefined) continue;
          if (o === b) continue;
          if (o >= 0 && this.bodies[o].tracked && o < b) continue; // pair handled from the other side
          const cb = this.cb; cb.fx = 0; cb.fy = 0; cb.imp = 0; cb.minDist = Infinity; cb.active = false;
          np.contactPair(h, h2, bodiesSet, this.manifoldCb);
          if (!cb.active) continue;
          const fx = cb.fx / dt, fy = cb.fy / dt, fn = cb.imp / dt;
          this.cfx[b] += fx; this.cfy[b] += fy;
          r.touchOthers.push(o); r.touchForces.push(fn);
          if (o >= 0) {
            const ro = this.bodies[o];
            if (ro.tracked) { this.cfx[o] -= fx; this.cfy[o] -= fy; ro.touchOthers.push(b); ro.touchForces.push(fn); }
            if (ro.type === 'kinematic') kinWork += Math.hypot(fx, fy) * this.bodySpeedBound(o) * dt * 2;
          }
          if (r.type === 'kinematic') kinWork += Math.hypot(fx, fy) * this.bodySpeedBound(b) * dt * 2;
          if (cb.minDist < 0 && -cb.minDist > deepest) deepest = -cb.minDist;
        }
      }
      if (b < this.nParts) {
        if (deepest > this.maxPenetration) this.maxPenetration = deepest;
        let t = false; for (const o of r.touchOthers) if (o === TERRAIN) { t = true; break; }
        if (t) ground++;
      }
      const thr = clamp(0.5 * r.minDim, K.PENETRATION_MIN, K.PENETRATION_MAX);
      if (deepest > thr) this.penSteps[b]++; else this.penSteps[b] = 0;
    }
    this.groundContacts = ground;
    this.eInputs += kinWork;
  }

  private bodySpeedBound(b: number): number { return Math.hypot(this.vx[b], this.vy[b]) + Math.abs(this.w[b]) * this.bodies[b].br; }

  /** Contacts of an arbitrary body this step (lazy for untracked bodies). */
  private contactsOf(b: number): BodyRec {
    const r = this.bodies[b];
    if (r.touchStamp === this.stepIndex || !r.alive) return r;
    r.touchOthers.length = 0; r.touchForces.length = 0; r.touchStamp = this.stepIndex;
    const np = this.world.narrowPhase;
    for (const h of r.colliders) {
      this.tmpOthers.length = 0;
      if (r.sensor) {
        np.intersectionPairsWith(h, this.pushOther);
        for (const h2 of this.tmpOthers) {
          const o = this.colliderOwner.get(h2);
          if (o === undefined || o === b) continue;
          if (np.intersectionPair(h, h2)) { r.touchOthers.push(o); r.touchForces.push(0); }
        }
        continue;
      }
      np.contactPairsWith(h, this.pushOther);
      for (const h2 of this.tmpOthers) {
        const o = this.colliderOwner.get(h2);
        if (o === undefined || o === b) continue;
        const cb = this.cb; cb.fx = 0; cb.fy = 0; cb.imp = 0; cb.minDist = Infinity; cb.active = false;
        np.contactPair(h, h2, this.world.bodies, this.manifoldCb);
        if (cb.active) { r.touchOthers.push(o); r.touchForces.push(cb.imp / this.dt); }
      }
    }
    return r;
  }

  private collectContactPoints(cap: number): Float32Array {
    const out: number[] = [];
    if (this.disposed) return new Float32Array(0);
    const np = this.world.narrowPhase;
    const dt = this.dt;
    for (let b = 0; b < this.nParts && out.length < cap * 5; b++) {
      const r = this.bodies[b];
      if (!r.alive) continue;
      for (const h of r.colliders) {
        this.tmpOthers.length = 0;
        np.contactPairsWith(h, this.pushOther);
        for (const h2 of this.tmpOthers.slice()) {
          if (out.length >= cap * 5) break;
          np.contactPair(h, h2, this.world.bodies, (mf, flipped) => {
            const c1 = this.world.getCollider(flipped ? h2 : h);
            const t = c1.translation(), a = c1.rotation(), c = Math.cos(a), s = Math.sin(a);
            const nrm = mf.normal();
            for (let k = 0; k < mf.numContacts() && out.length < cap * 5; k++) {
              const imp = mf.contactImpulse(k);
              if (imp <= 0 && mf.contactDist(k) > K.TOUCH_DIST) continue;
              const lp = mf.localContactPoint1(k);
              if (!lp) continue;
              out.push(t.x + c * lp.x - s * lp.y, t.y + s * lp.x + c * lp.y, nrm.x, nrm.y, imp / dt);
            }
          });
        }
      }
    }
    return Float32Array.from(out);
  }

  // ───────────────────────────── reactions & breaking ─────────────────────────────

  private breakJoint(ji: number): void {
    const j = this.joints[ji];
    if (j.broken) return;
    j.broken = true;
    if (j.handle) { try { this.world.removeImpulseJoint(j.handle, true); } catch { /* gone */ } }
    j.handle = null;
    if (j.motor) j.motor.tau = 0;
    j.driveTau = 0;
    if (j.source === 'machine') this.brokenJoints++;
  }

  private computeReactions(scored: boolean): void {
    if (!this.joints.length) return;
    const dt = this.dt;
    const n = this.bodies.length;
    // known spring forces
    for (let b = 0; b < n; b++) { this.sfx[b] = 0; this.sfy[b] = 0; this.deg[b] = 0; }
    const A = this.vecA, B = this.vecB;
    for (const j of this.joints) {
      if (j.broken) continue;
      if (j.kind === 'spring') {
        this.anchorWorld(j.a, j.ax, j.ay, A); this.anchorWorld(j.b, j.bx, j.by, B);
        const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1e-9;
        const f = j.stiffness * (L - j.length) + j.damping * j.qd; // tension (positive pulls together)
        const ux = dx / L, uy = dy / L;
        if (j.b >= 0) { this.sfx[j.b] -= f * ux; this.sfy[j.b] -= f * uy; }
        if (j.a >= 0) { this.sfx[j.a] += f * ux; this.sfy[j.a] += f * uy; }
        j.reaction = Math.abs(f);
        continue;
      }
      if (this.isDyn(j.a)) this.deg[j.a]++;
      if (this.isDyn(j.b)) this.deg[j.b]++;
    }
    // residual joint force per dynamic tracked body
    for (let b = 0; b < n; b++) {
      if (!this.deg[b]) continue;
      const m = this.m[b];
      this.rx[b] = (m * (this.vx[b] - this.pvx[b]) - this.ax[b]) / dt - m * this.gx - this.cfx[b] - this.sfx[b];
      this.ry[b] = (m * (this.vy[b] - this.pvy[b]) - this.ay[b]) / dt - m * this.gy - this.cfy[b] - this.sfy[b];
    }
    // peel leaves
    const resolved = this.resolvedScratch(this.joints.length);
    resolved.fill(0);
    let progress = true;
    while (progress) {
      progress = false;
      for (let ji = 0; ji < this.joints.length; ji++) {
        const j = this.joints[ji];
        if (j.broken || !j.edge || resolved[ji]) continue;
        const dA = this.isDyn(j.a), dB = this.isDyn(j.b);
        let leaf = -1, other = -1;
        if (dB && this.deg[j.b] === 1) { leaf = j.b; other = j.a; } else if (dA && this.deg[j.a] === 1) { leaf = j.a; other = j.b; }
        if (!dA && !dB) { resolved[ji] = 1; j.reaction = 0; continue; }
        if (leaf < 0) continue;
        const fx = this.rx[leaf], fy = this.ry[leaf];
        j.reaction = Math.hypot(fx, fy);
        resolved[ji] = 1; this.deg[leaf] = 0; progress = true;
        if (this.isDyn(other)) { this.rx[other] += fx; this.ry[other] += fy; this.deg[other]--; }
      }
    }
    // loops: share the remaining residual equally
    for (let ji = 0; ji < this.joints.length; ji++) {
      const j = this.joints[ji];
      if (j.broken || !j.edge || resolved[ji]) continue;
      let s = 0, c = 0;
      if (this.isDyn(j.a) && this.deg[j.a] > 0) { s += Math.hypot(this.rx[j.a], this.ry[j.a]) / this.deg[j.a]; c++; }
      if (this.isDyn(j.b) && this.deg[j.b] > 0) { s += Math.hypot(this.rx[j.b], this.ry[j.b]) / this.deg[j.b]; c++; }
      j.reaction = c ? s / c : 0;
    }
    // work done on the system through joints attached to moving kinematic bodies
    for (const j of this.joints) {
      if (j.broken) continue;
      if (j.a >= 0 && this.bodies[j.a].alive && this.bodies[j.a].type === 'kinematic') this.eInputs += j.reaction * this.bodySpeedBound(j.a) * dt;
      if (j.b >= 0 && this.bodies[j.b].alive && this.bodies[j.b].type === 'kinematic') this.eInputs += j.reaction * this.bodySpeedBound(j.b) * dt;
    }
    // breaking, peaks, violations
    let viol = false;
    for (let ji = 0; ji < this.joints.length; ji++) {
      const j = this.joints[ji];
      if (j.broken) continue;
      const eff = 0.5 * (j.reaction + j.reactionPrev);
      j.reactionPrev = j.reaction;
      if (!finite(eff)) continue;
      if (j.source === 'machine' && scored && eff > this.peakJointForce) this.peakJointForce = eff;
      if (eff > j.breakForce && this.stepIndex > 1) { this.rebaseline(() => this.breakJoint(ji)); continue; }
      if (j.source === 'machine' && this.jointViolated(j)) { j.violSteps++; if (j.violSteps >= K.JOINT_VIOLATION_STEPS) viol = true; } else j.violSteps = 0;
    }
    if (viol) this.flag('joint-violation');
  }

  private _resolved = new Uint8Array(0);
  private resolvedScratch(n: number): Uint8Array { if (this._resolved.length < n) this._resolved = new Uint8Array(n * 2); return this._resolved; }

  private jointViolated(j: JointRec): boolean {
    const A = this.vecA, B = this.vecB;
    this.anchorWorld(j.a, j.ax, j.ay, A); this.anchorWorld(j.b, j.bx, j.by, B);
    const dx = B.x - A.x, dy = B.y - A.y;
    switch (j.kind) {
      case 'revolute': case 'weld': return Math.hypot(dx, dy) > K.JOINT_VIOLATION_TOL;
      case 'prismatic': {
        const ang = this.angleOf(j.a), c = Math.cos(ang), s = Math.sin(ang);
        const nx = c * j.axisX - s * j.axisY, ny = s * j.axisX + c * j.axisY;
        const along = dx * nx + dy * ny;
        const perp = Math.abs(dx * ny - dy * nx);
        const over = j.limited ? Math.max(0, along - j.hi, j.lo - along) : 0;
        return perp > K.JOINT_VIOLATION_TOL || over > K.JOINT_VIOLATION_TOL;
      }
      case 'distance': {
        const L = Math.hypot(dx, dy), tol = K.JOINT_VIOLATION_TOL + 0.1 * j.length;
        return j.rope ? L > j.length + tol : Math.abs(L - j.length) > tol;
      }
      default: return false;
    }
  }

  // ───────────────────────────── measures & integrity ─────────────────────────────

  private computeMachineCom(): void {
    let M = 0, x = 0, y = 0, vx = 0, vy = 0;
    for (let b = 0; b < this.nParts; b++) {
      if (!this.bodies[b].alive) continue;
      const m = this.m[b];
      M += m; x += m * this.cx[b]; y += m * this.cy[b]; vx += m * this.vx[b]; vy += m * this.vy[b];
    }
    this.prevComVx = this.comVx; this.prevComVy = this.comVy;
    if (M > 0) { this.comX = x / M; this.comY = y / M; this.comVx = vx / M; this.comVy = vy / M; }
  }

  private updateFragile(): void {
    const dt = this.dt;
    for (let b = this.nParts; b < this.bodies.length; b++) {
      const r = this.bodies[b];
      if (!r.fragile || r.broken || !r.alive || r.type !== 'dynamic') continue;
      const a = Math.hypot(this.vx[b] - this.pvx[b], this.vy[b] - this.pvy[b]) / dt;
      const h = this.accHist; h[b * 3] = h[b * 3 + 1]; h[b * 3 + 1] = h[b * 3 + 2]; h[b * 3 + 2] = a;
      const steps = Math.min(3, this.stepIndex);
      const mean = (h[b * 3] + h[b * 3 + 1] + h[b * 3 + 2]) / Math.max(1, steps);
      if (this.stepIndex > 1 && mean > r.fragile.maxAcceleration) r.broken = true;
      let imp = 0; for (const f of r.touchForces) imp += f * dt;
      if (imp > r.fragile.maxImpulse) r.broken = true;
    }
  }

  private updateMeasures(scored: boolean): void {
    if (!this.nParts) return;
    const dt = this.dt;
    if (scored) {
      for (let b = 0; b < this.nParts; b++) {
        if (!this.bodies[b].alive) continue;
        const s = Math.hypot(this.vx[b], this.vy[b]);
        if (s > this.maxSpeed) this.maxSpeed = s;
      }
      const acc = Math.hypot(this.comVx - this.prevComVx, this.comVy - this.prevComVy) / dt;
      if (this.stepIndex > this.settleSteps + 1 && acc > this.maxAccel) this.maxAccel = acc;
      this.bSteps++;
      this.bHeight += this.comY;
      this.bPath += Math.hypot(this.comVx, this.comVy) * dt;
      this.bSpin += this.mainBody >= 0 ? Math.abs(this.w[this.mainBody]) : 0;
      if (this.groundContacts > 0) this.bContact++;
    }
  }

  private flag(f: IntegrityFlag): void {
    if (!this._integrity.includes(f)) this._integrity.push(f);
    this._done = true;
  }

  private checkIntegrity(): void {
    const dt = this.dt;
    let nan = false, over = false, expl = false, tele = false, pen = false;
    for (let b = 0; b < this.bodies.length; b++) {
      const r = this.bodies[b];
      if (!r.alive || r.type !== 'dynamic') continue;
      const vx = this.vx[b], vy = this.vy[b], w = this.w[b];
      if (!finite(vx) || !finite(vy) || !finite(w) || !finite(this.px[b]) || !finite(this.py[b]) || !finite(this.pa[b])) { nan = true; continue; }
      const sp = Math.hypot(vx, vy);
      if (sp + Math.abs(w) * r.br > K.MAX_SPEED) over = true;
      if (this.skipCheck[b] || this.stepIndex < 2) continue;
      const dv = Math.hypot(vx - this.pvx[b], vy - this.pvy[b]) + Math.abs(w - this.pw[b]) * r.br;
      if (dv > K.EXPLOSION_DV) expl = true;
      const disp = Math.hypot(this.cx[b] - this.pcx[b], this.cy[b] - this.pcy[b]);
      const vmax = Math.max(sp, Math.hypot(this.pvx[b], this.pvy[b]));
      if (disp > 2 * vmax * dt + K.TELEPORT_SLACK) tele = true;
      if (this.penSteps[b] >= K.PENETRATION_STEPS) pen = true;
    }
    if (nan) { this.flag('nan'); return; }
    if (over) this.flag('overspeed');
    if (expl) this.flag('explosion');
    if (tele) this.flag('teleport');
    if (pen) this.flag('penetration');
    if (this.nParts) {
      const bd = this.spec.world.bounds;
      const W = num(bd?.max?.x) - num(bd?.min?.x), H = num(bd?.max?.y) - num(bd?.min?.y);
      const margin = Math.max(K.OOB_MARGIN_MIN, 0.1 * Math.max(W, H));
      if (this.comX < num(bd?.min?.x, -Infinity) - margin || this.comX > num(bd?.max?.x, Infinity) + margin ||
        this.comY < num(bd?.min?.y, -Infinity) - margin || this.comY > num(bd?.max?.y, Infinity) + margin) this.flag('out-of-bounds');
    }
    // energy gain
    const E = this.totalEnergy();
    if (!finite(E)) { this.flag('nan'); return; }
    const allowed = this.eAllowed + this.energyUsed + this.eInputs;
    const tol = K.ENERGY_REL_TOL * (this.eScaleBase + this.energyUsed + this.eInputs) + K.ENERGY_ABS_TOL;
    const excess = E - allowed;
    if (excess > tol) this.eSteps++; else this.eSteps = 0;
    if (this.eSteps >= K.ENERGY_STEPS || excess > 5 * tol) this.flag('energy-gain');
  }

  /** Mechanical energy of all dynamic bodies (KE + PE relative to start) plus all stored spring energy. */
  private totalEnergy(): number {
    let e = 0;
    const gx = this.gx, gy = this.gy;
    for (let b = 0; b < this.bodies.length; b++) {
      if (!this.isDyn(b)) continue;
      const m = this.m[b];
      e += 0.5 * m * (this.vx[b] * this.vx[b] + this.vy[b] * this.vy[b]) + 0.5 * this.I[b] * this.w[b] * this.w[b];
      e -= m * (gx * (this.cx[b] - this.c0x[b]) + gy * (this.cy[b] - this.c0y[b]));
    }
    for (const j of this.joints) if (!j.broken) e += this.jointElastic(j);
    return e;
  }

  private objectsEnergy(): number {
    let e = 0;
    for (let b = this.nParts; b < this.bodies.length; b++) {
      if (!this.isDyn(b)) continue;
      const m = this.m[b];
      e += 0.5 * m * (this.vx[b] ** 2 + this.vy[b] ** 2) + 0.5 * this.I[b] * this.w[b] ** 2 - m * (this.gx * this.cx[b] + this.gy * this.cy[b]);
    }
    return e;
  }

  private jointElastic(j: JointRec): number {
    if (j.kind === 'spring') { const d = j.q - j.length; return 0.5 * j.stiffness * d * d; }
    if ((j.kind === 'revolute' || j.kind === 'prismatic') && j.stiffness > 0) { const d = j.q - j.rest; return 0.5 * j.stiffness * d * d; }
    return 0;
  }

  private machineElasticFromCoords(initial: boolean): number {
    if (initial) { this.readState(true); this.updateJointCoords(true); }
    let e = 0;
    for (const j of this.joints) if (j.source === 'machine' && !j.broken) e += this.jointElastic(j);
    return e;
  }

  private machineKinetic(): number {
    let e = 0;
    for (let b = 0; b < this.nParts; b++) if (this.isDyn(b)) e += 0.5 * this.m[b] * (this.vx[b] ** 2 + this.vy[b] ** 2) + 0.5 * this.I[b] * this.w[b] ** 2;
    return e;
  }

  private machinePotential(): number {
    let e = 0;
    for (let b = 0; b < this.nParts; b++) if (this.isDyn(b)) e -= this.m[b] * (this.gx * this.cx[b] + this.gy * this.cy[b]);
    return e;
  }

  private machineElastic(): number { return this.machineElasticFromCoords(false); }

  // ───────────────────────────── scene ─────────────────────────────

  private buildScene(): SceneDescription {
    const bodies: SceneBody[] = [];
    this.bodies.forEach((r, i) => {
      if (r.source === 'machine') {
        const geo = r.part ? partGeometry(r.part) : null;
        bodies.push({
          index: i, id: r.id, source: 'machine', partKind: r.part?.kind, shapes: geo ? geo.shapes : [],
          layer: clamp(Math.floor(num(r.part?.layer, 0)), 0, 3), dynamic: true, mass: this.m[i],
          ...(r.part?.kind === 'gear' && finite(r.part.teeth) ? { teeth: r.part.teeth } : {}),
        });
      } else {
        const o = r.spec!;
        bodies.push({
          index: i, id: r.id, source: 'object', shapes: o.shapes ?? [], layer: 0, color: o.color ?? this.spec.materials?.[o.material]?.color,
          material: o.material, dynamic: o.body === 'dynamic', mass: r.nominalMass, label: o.label,
        });
      }
    });
    (this.spec.terrain ?? []).forEach((t, k) => {
      bodies.push({
        index: this.bodies.length + k, id: t.id, source: 'terrain', shapes: [t.shape], layer: 0,
        color: this.spec.materials?.[t.material]?.color, material: t.material, dynamic: false, mass: 0, label: t.label,
      });
    });
    this.sceneBodyCount = bodies.length;
    const joints: SceneJoint[] = this.joints.map((j, i) => {
      j.sceneIndex = i;
      return {
        index: i, id: j.id, source: j.source, kind: j.kind, bodyA: j.a >= 0 ? j.a : -1, bodyB: j.b >= 0 ? j.b : -1,
        anchorA: { x: j.ax, y: j.ay }, anchorB: { x: j.bx, y: j.by }, motorised: !!j.motor || !!j.drive,
        idealised: j.kind === 'spring' || j.kind === 'distance' || j.stiffness > 0,
        ...(j.kind === 'prismatic' ? { axis: { x: j.axisX, y: j.axisY } } : {}),
        ...(j.limited ? { limits: [j.lo, j.hi] as [number, number] } : {}),
        ...(j.kind === 'spring' || j.kind === 'distance' ? { restLength: j.length } : {}),
        ...(j.kind === 'distance' ? { rope: j.rope } : {}),
        ...(j.motor ? { maxTorque: j.motor.tauMax } : j.drive ? { maxTorque: j.drive.maxTorque } : {}),
      };
    });
    const mounts = [...this.mountIndex.entries()].map(([id, mt]) => {
      if (mt.on === ANCHOR) return { id, x: mt.x, y: mt.y };
      const c = Math.cos(this.pa[mt.on]), s = Math.sin(this.pa[mt.on]);
      return { id, x: this.px[mt.on] + c * mt.x - s * mt.y, y: this.py[mt.on] + s * mt.x + c * mt.y };
    });
    return {
      challengeId: this.spec.id, genomeId: this.genome?.id ?? null, bodies, joints,
      gears: this.gears.map((g) => ({ jointA: g.ja, jointB: g.jb, ratio: g.ratio })),
      regions: this.spec.regions ?? [], mounts, bounds: this.spec.world.bounds, dt: this.dt,
    };
  }

  // ───────────────────────────── probe support ─────────────────────────────

  resolveRef(ref: string): ResolvedRef {
    const hit = this.refCache.get(ref);
    if (hit) return hit;
    const n = this.bodies.length;
    const mask = new Uint8Array(n);
    let bodies: number[] = [];
    let terrain = false;
    let sensorFirst = false;
    const colon = ref.indexOf(':');
    const kind = colon > 0 ? ref.slice(0, colon) : '';
    const id = colon > 0 ? ref.slice(colon + 1) : ref;
    if (ref === 'machine') { for (let b = 0; b < this.nParts; b++) bodies.push(b); }
    else if (ref === 'terrain') terrain = true;
    else if (kind === 'object') { const b = this.objectIndex.get(id); if (b !== undefined) bodies.push(b); }
    else if (kind === 'part') { const b = this.partIndex.get(id); if (b !== undefined) bodies.push(b); }
    else if (kind === 'tag') { for (const oid of this.tagIndex.get(id) ?? []) bodies.push(this.objectIndex.get(oid)!); }
    else if (!kind) {
      const b = this.objectIndex.get(id) ?? this.partIndex.get(id);
      if (b !== undefined) bodies.push(b);
    }
    bodies = bodies.filter((b) => b !== undefined);
    for (const b of bodies) { mask[b] = 1; if (this.bodies[b].sensor) sensorFirst = true; }
    const res = { bodies, mask, terrain, sensorFirst };
    this.refCache.set(ref, res);
    return res;
  }

  /** Sum of normal force between a and b; -1 when not touching. */
  pairForce(a: EntityRef, b: EntityRef): number {
    const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    const memo = this.pairMemo.get(key);
    if (memo !== undefined) return memo;
    let A = this.resolveRef(a), B = this.resolveRef(b);
    if ((A.terrain && !A.bodies.length) || (B.sensorFirst && !A.sensorFirst)) { const t = A; A = B; B = t; }
    let touching = false, force = 0;
    for (const body of A.bodies) {
      if (!this.bodies[body].alive) continue;
      const r = this.contactsOf(body);
      for (let k = 0; k < r.touchOthers.length; k++) {
        const o = r.touchOthers[k];
        const inB = o === TERRAIN ? B.terrain : o >= 0 ? B.mask[o] === 1 : false;
        if (inB) { touching = true; force += r.touchForces[k]; }
      }
    }
    // pairs inside the same set counted twice (e.g. tag vs same tag): halve
    if (A === B) force *= 0.5;
    const v = touching ? force : -1;
    this.pairMemo.set(key, v);
    return v;
  }

  bodyKinematics(b: number, useCom: boolean): Kinematics {
    const x = useCom ? this.cx[b] : this.px[b], y = useCom ? this.cy[b] : this.py[b];
    const v = this.vecB;
    this.pointVel(b, x, y, v);
    return { x, y, angle: this.pa[b], vx: v.x, vy: v.y, omega: this.w[b] };
  }

  machineKinematics(): Kinematics | null {
    if (!this.nParts || this.mainBody < 0) return null;
    return { x: this.comX, y: this.comY, angle: this.pa[this.mainBody], vx: this.comVx, vy: this.comVy, omega: this.w[this.mainBody] };
  }

  regionPose(id: string): Pose | null {
    const r = this.regionIndex.get(id);
    if (!r) return null;
    const p: Pose = { x: num(r.pose?.x), y: num(r.pose?.y), angle: num(r.pose?.angle) };
    if (r.attachedTo) {
      const b = this.objectIndex.get(r.attachedTo);
      if (b !== undefined) return composePose({ x: this.px[b], y: this.py[b], angle: this.pa[b] }, p);
    }
    return p;
  }

  pointInRegion(id: string, x: number, y: number): boolean {
    const r = this.regionIndex.get(id);
    const p = this.regionPose(id);
    if (!r || !p) return false;
    const c = Math.cos(p.angle), s = Math.sin(p.angle);
    const dx = x - p.x, dy = y - p.y;
    const lx = c * dx + s * dy, ly = -s * dx + c * dy;
    if (r.shape?.type === 'circle') return lx * lx + ly * ly <= num(r.shape.radius) ** 2;
    if (r.shape?.type === 'box') return Math.abs(lx) <= num(r.shape.width) / 2 && Math.abs(ly) <= num(r.shape.height) / 2;
    return false;
  }

  aggregate(bodies: number[]): Kinematics | null {
    let M = 0, x = 0, y = 0, vx = 0, vy = 0;
    for (const b of bodies) {
      if (!this.bodies[b].alive) continue;
      const m = Math.max(this.m[b], 1e-9);
      M += m; x += m * this.cx[b]; y += m * this.cy[b]; vx += m * this.vx[b]; vy += m * this.vy[b];
    }
    if (M <= 0) return null;
    return { x: x / M, y: y / M, angle: 0, vx: vx / M, vy: vy / M, omega: 0 };
  }

  boundsOf(bodies: number[]): [number, number, number, number] | null {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    let any = false;
    for (const b of bodies) {
      const r = this.bodies[b];
      if (!r.alive) continue;
      any = true;
      accumulateAabb(r.polys, r.circles, this.px[b], this.py[b], this.pa[b], box);
    }
    return any ? [box[0], box[1], box[2], box[3]] : null;
  }

  // accessors used by Probe
  get _nParts() { return this.nParts; }
  get _bodies() { return this.bodies; }
  get _dt() { return this.dt; }
  get _tagIndex() { return this.tagIndex; }
  get _mountIndex() { return this.mountIndex; }
  get _regionIndex() { return this.regionIndex; }
  get _machineMass() { return this.machineMass; }
  jointById(id: string): JointRec | null {
    const key = id.startsWith('joint:') ? id.slice(6) : id;
    const i = this.worldJointIndex.get(key) ?? this.machineJointIndex.get(key);
    return i === undefined ? null : this.joints[i];
  }
  massOf(b: number): number { return this.bodies[b].type === 'dynamic' ? this.m[b] : this.bodies[b].nominalMass; }
  bodyCentre(b: number, com: boolean): Vec2 { return com ? { x: this.cx[b], y: this.cy[b] } : { x: this.px[b], y: this.py[b] }; }
  mountPos(id: string): Kinematics | null {
    const mt = this.mountIndex.get(id);
    if (!mt) return null;
    if (mt.on === ANCHOR) return { x: mt.x, y: mt.y, angle: 0, vx: 0, vy: 0, omega: 0 };
    const b = mt.on, c = Math.cos(this.pa[b]), s = Math.sin(this.pa[b]);
    const x = this.px[b] + c * mt.x - s * mt.y, y = this.py[b] + s * mt.x + c * mt.y;
    const v = this.vecB; this.pointVel(b, x, y, v);
    return { x, y, angle: this.pa[b], vx: v.x, vy: v.y, omega: this.w[b] };
  }
  regionKinematics(id: string): Kinematics | null {
    const p = this.regionPose(id);
    if (!p) return null;
    const r = this.regionIndex.get(id)!;
    const b = r.attachedTo ? this.objectIndex.get(r.attachedTo) : undefined;
    if (b === undefined) return { x: p.x, y: p.y, angle: p.angle, vx: 0, vy: 0, omega: 0 };
    const v = this.vecB; this.pointVel(b, p.x, p.y, v);
    return { x: p.x, y: p.y, angle: p.angle, vx: v.x, vy: v.y, omega: this.w[b] };
  }

  measure(name: MachineMeasure): number {
    switch (name) {
      case 'mass': return this.machineMass;
      case 'partCount': return this.nParts;
      case 'jointCount': return this.machineJointIndex.size;
      case 'motorCount': return this.motorsById.length;
      case 'springCount': return this.springCount;
      case 'materialArea': return this.materialArea;
      case 'complexity': return this.complexity;
      case 'energyUsed': return this.energyUsed;
      case 'workDone': return this.workDone;
      case 'power': return this.power;
      case 'peakPower': return this.peakPower;
      case 'kineticEnergy': return this.machineKinetic();
      case 'potentialEnergy': return this.machinePotential();
      case 'elasticEnergy': return this.machineElastic();
      case 'maxSpeed': return this.maxSpeed;
      case 'maxAcceleration': return this.maxAccel;
      case 'comX': return this.nParts ? this.comX : 0;
      case 'comY': return this.nParts ? this.comY : 0;
      case 'comVx': return this.nParts ? this.comVx : 0;
      case 'comVy': return this.nParts ? this.comVy : 0;
      case 'minX': case 'minY': case 'maxX': case 'maxY': {
        const bb = this.boundsOf(this.resolveRef('machine').bodies);
        if (!bb) return 0;
        return name === 'minX' ? bb[0] : name === 'minY' ? bb[1] : name === 'maxX' ? bb[2] : bb[3];
      }
      case 'uprightness': return this.mainBody >= 0 ? Math.cos(this.pa[this.mainBody] - this.bodies[this.mainBody].pose0.angle) : 0;
      case 'brokenJoints': return this.brokenJoints;
      case 'activeMotors': return this.cutOut ? 0 : this.motorsById.filter((i) => !this.joints[i].broken && !this.joints[i].motor!.disabled).length;
      case 'peakJointForce': return this.peakJointForce;
      case 'groundContacts': return this.groundContacts;
      case 'maxPenetration': return this.maxPenetration;
      default: return 0;
    }
  }
}

// ───────────────────────────── probe ─────────────────────────────

class Probe implements WorldProbe {
  constructor(private s: PhysicsSimulation) {}
  get time(): number { return this.s.time; }
  get dt(): number { return this.s._dt; }
  objectsWithTag(tag: string): string[] { return (this.s._tagIndex.get(tag) ?? []).slice(); }
  kinematics(ref: EntityRef): Kinematics | null {
    try {
      if (ref === 'machine') return this.s.machineKinematics();
      if (ref.startsWith('region:')) return this.s.regionKinematics(ref.slice(7));
      if (ref.startsWith('mount:')) return this.s.mountPos(ref.slice(6));
      if (ref.startsWith('tag:')) return this.s.aggregate(this.s.resolveRef(ref).bodies);
      const r = this.s.resolveRef(ref);
      if (r.bodies.length !== 1) return null;
      const b = r.bodies[0];
      if (!this.s._bodies[b].alive) return null;
      return this.s.bodyKinematics(b, false);
    } catch { return null; }
  }
  mass(ref: EntityRef): number {
    if (ref === 'machine') return this.s._machineMass;
    let m = 0; for (const b of this.s.resolveRef(ref).bodies) if (this.s._bodies[b].alive) m += this.s.massOf(b);
    return m;
  }
  bounds(ref: EntityRef): [number, number, number, number] | null {
    return this.s.boundsOf(this.s.resolveRef(ref).bodies);
  }
  inRegion(ref: EntityRef, regionId: string): boolean {
    const id = regionId.startsWith('region:') ? regionId.slice(7) : regionId;
    let c: { x: number; y: number } | null;
    if (ref === 'machine' || ref.startsWith('tag:') || ref.startsWith('region:') || ref.startsWith('mount:')) c = this.kinematics(ref);
    else { const r = this.s.resolveRef(ref); c = r.bodies.length === 1 && this.s._bodies[r.bodies[0]].alive ? this.s.bodyCentre(r.bodies[0], false) : null; }
    return !!c && this.s.pointInRegion(id, c.x, c.y);
  }
  fractionInRegion(ref: EntityRef, regionId: string): number {
    const id = regionId.startsWith('region:') ? regionId.slice(7) : regionId;
    const bodies = this.s.resolveRef(ref).bodies.filter((b) => this.s._bodies[b].alive);
    if (!bodies.length) return 0;
    let k = 0;
    for (const b of bodies) { const c = this.s.bodyCentre(b, ref === 'machine'); if (this.s.pointInRegion(id, c.x, c.y)) k++; }
    return k / bodies.length;
  }
  touching(a: EntityRef, b: EntityRef): boolean { try { return this.s.pairForce(a, b) >= 0; } catch { return false; } }
  contactForce(a: EntityRef, b: EntityRef): number { try { return Math.max(0, this.s.pairForce(a, b)); } catch { return 0; } }
  jointPosition(jointId: string): number { return this.s.jointById(jointId)?.q ?? 0; }
  jointSpeed(jointId: string): number { return this.s.jointById(jointId)?.qd ?? 0; }
  broken(objectRef: EntityRef): boolean {
    for (const b of this.s.resolveRef(objectRef).bodies) if (this.s._bodies[b].broken) return true;
    return false;
  }
  measure(name: MachineMeasure): number { const v = this.s.measure(name); return finite(v) ? v : 0; }
}

export function createSimulation(spec: ChallengeSpec, genome: Genome | null, opts: SimulationOptions): Simulation {
  return new PhysicsSimulation(spec, genome, opts ?? { seed: 0 });
}
