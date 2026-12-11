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
/** Rapier solver iterations (= substeps) for a timestep: at least SOLVER_ITERATIONS, else SOLVER_SUBSTEP_RATE·dt. */
export const solverIterations = (dt: number): number => Math.max(K.SOLVER_ITERATIONS, Math.ceil(K.SOLVER_SUBSTEP_RATE * dt - 1e-9));
/** Key of an unordered pair of contact owners (body index ≥ 0, or TERRAIN). */
const pairKey = (a: number, b: number): number => (a < b ? (a + 2) * 65536 + (b + 2) : (b + 2) * 65536 + (a + 2));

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

interface MotorRec {
  mode: 0 | 1; tauMax: number; wMax: number; ctrl: number; disabled: boolean; tau: number; qStart: number; power: number; integ: number; inv: number;
  /**
   * Power prediction state: joint speed at the start of the step, torque applied, predicted Δq̇ from all of the
   * step's impulses (coupled model) and last step's unexplained Δq̇ under the coupled and the free-joint model.
   */
  qd0: number; tauApplied: number; aApplied: number; resid: number; residFree: number;
}

interface JointRec {
  id: string; source: 'machine' | 'world'; kind: JointKind;
  a: number; b: number; // body index, or ANCHOR
  ax: number; ay: number; bx: number; by: number;
  axisX: number; axisY: number; delta: number;
  handle: ImpulseJoint | null; broken: boolean; breakForce: number;
  /**
   * Coulomb joint friction (world joints with `load.coulomb`) when the joint's own Rapier motor is taken by
   * a spring-damper: a second, unlimited joint of the same kind between the same bodies whose only active
   * row is the friction motor (its positional rows coincide with the main joint's).
   */
  fric: ImpulseJoint | null;
  /** Coulomb friction stick anchor (joint coordinate where the joint last stuck; see updateFrictionAnchors). */
  fz: number;
  /** the friction row is not holding the joint this step (anchor follows it, target speed 0) */
  fslip: boolean;
  /** direction of the last slip while the joint is still coasting to a stop after it (0: none) */
  fdir: number;
  /** joint speed at the end of the previous step (friction bookkeeping) */
  fqd: number;
  /** target speed last sent to the friction row */
  fvt: number;
  /** rigid distance joints: the light link body that carries the two-sided (push AND pull) constraint */
  link: RAPIER_NS.RigidBody | null;
  limited: boolean; lo: number; hi: number;
  q: number; qd: number; raw: number;
  stiffness: number; damping: number; rest: number; length: number; rope: boolean;
  motor: MotorRec | null;
  drive: { speed: number; maxTorque: number; on: number; off: number } | null;
  load: { viscous: number; coulomb: number } | null;
  driveTau: number; qStartDrive: number; driveState: { integ: number; inv: number };
  /** the drive (servo) part of driveTau, without the passive load */
  driveOnlyTau: number;
  reaction: number; reactionPrev: number; violSteps: number;
  sceneIndex: number;
  /** Edge in the reaction graph (rigid constraint with unknown force). */
  edge: boolean;
  /**
   * Lock group (index into PhysicsSimulation.lockGroups) when this joint belongs to a set of machine
   * joints between the same two bodies that together remove all relative motion; -1 otherwise.
   */
  group: number;
  /** Relative motion is locked by the other joints of its group: its motor is inactive. */
  locked: boolean;
  /**
   * Both ends belong to the same rigid weld cluster (one Rapier body): no Rapier joint exists, the joint is rigid
   * by construction (locked). Its reaction force is still reconstructed per part (computeReactions).
   */
  internal: boolean;
}

/** Joints between one pair of bodies that together lock it rigidly. */
interface LockGroup { members: number[] }

interface GearRec { ja: number; jb: number; ratio: number; phi0: number; lam: number; inLoop: boolean }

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
  /**
   * Non-fatal build notes about the machine (e.g. joints that lock each other and were merged into one
   * rigid connection, motors on locked joints, kinematically inconsistent gear loops).
   */
  readonly warnings: string[] = [];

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
  private lockGroups: LockGroup[] = [];
  // gear solver scratch (12 = 4 bodies × 3 DOF per gear)
  private gearG = new Float64Array(0); private gearGp = new Float64Array(0); private gearSlot = new Int32Array(0);
  private gearK = new Float64Array(0); private gearC0 = new Float64Array(0); private gearCx = new Float64Array(0);
  private gearRows = new Float64Array(4 * 12);
  private gearsPrepared = false; private gearsSolved = false;
  // per-motor projected joint-speed rows (power prediction), impulse snapshot for re-actuation
  private motG = new Float64Array(0); private motGp = new Float64Array(0); private motSlot = new Int32Array(0);
  private motorRowsReady = false;
  private snx = new Float64Array(0); private sny = new Float64Array(0); private sna = new Float64Array(0);
  private gdw = new Float64Array(0);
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

  // ── rigid weld clusters ("carriers") ──
  // Machine parts connected by welds are ONE Rapier rigid body with the colliders of all its parts (welds are then
  // exactly rigid: no compliance that could store and return energy). The per-part arrays above (pose, COM,
  // velocity, mass, inertia) still describe every part individually (derived from the carrier's pose and velocity);
  // the arrays below describe the rigid body that actually moves. Every body (part or object) has a carrier root:
  // itself for single bodies, the lowest part index of its cluster otherwise. Dynamic computations that need the
  // true mobility (servo / gear / power-prediction effective masses, speculative-contact distance, applying the
  // step's impulses) use the carrier; per-part bookkeeping (energy, reactions, contacts, measures) uses the parts.
  /** Carrier root of every body. */
  private car!: Int32Array;
  /** Members (ascending, root first) of a multi-part carrier, indexed by its root; null for single bodies. */
  private members: (number[] | null)[] = [];
  /** Part frame in the carrier frame (the root part's frame) and the part's COM in the carrier frame. */
  private lpx!: Float64Array; private lpy!: Float64Array; private lpa!: Float64Array;
  private lcpx!: Float64Array; private lcpy!: Float64Array;
  /** Carrier quantities (indexed by root): mass, 1/mass, inertia about its COM, 1/inertia, COM (world), COM velocity,
   *  COM in the carrier frame, bounding radius about the COM. Equal to the per-body values for single bodies. */
  private dm!: Float64Array; private dim!: Float64Array; private dI!: Float64Array; private diI!: Float64Array;
  private dcx!: Float64Array; private dcy!: Float64Array; private dvx!: Float64Array; private dvy!: Float64Array;
  private dlcx!: Float64Array; private dlcy!: Float64Array; private dbr!: Float64Array;
  /** Contact exclusions applied through Rapier's contact-pair hook (owner-pair keys, see pairKey). */
  private exclude = new Set<number>();
  /** Per part: its colliders currently carry the FILTER_CONTACT_PAIRS hook flag. */
  private hooked!: Uint8Array;
  private eventQueue: RAPIER_NS.EventQueue | null = null;
  private readonly hooks: RAPIER_NS.PhysicsHooks;
  private aggX = 0; private aggY = 0; private aggA = 0;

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
  /** ≥ 1: recent worst ratio of measured to predicted actuator power (prediction-error safety factor). */
  private powerTrust = 1;
  /** Actuator power predicted for the step being simulated (at the applied scale). */
  private pPred = 0;
  private cutOut = false;
  private brokenJoints = 0;

  // measures
  private energyUsed = 0; private workDone = 0; private power = 0; private peakPower = 0;
  private maxSpeed = 0; private maxAccel = 0; private peakJointForce = 0; private maxPenetration = 0;
  /** Deepest machine-part contact penetration of the current step (m); internal, for tests and measurements. */
  stepPenetration = 0;
  private driveWork = 0; private drivePower = 0;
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
  // windowed energy monitor: ring buffer of (step, excess, inputs) kept as a monotone deque on excess
  private wStep = new Int32Array(0); private wExcess = new Float64Array(0); private wInputs = new Float64Array(0);
  private wKe = new Float64Array(0);
  private wHead = 0; private wLen = 0; private wSteps = 0; private wWindow = 1;
  private rStep = new Int32Array(0); private rExcess = new Float64Array(0); private rInputs = new Float64Array(0); private rKe = new Float64Array(0);
  private rHead = 0; private rLen = 0; private dipSteps = 2;
  /** Kinetic energy of all dynamic bodies at the last totalEnergy() call. */
  private lastKE = 0;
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
  private cb = { fx: 0, fy: 0, imp: 0, minDist: Infinity, active: false, solver: false };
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
    this.hooks = {
      // Machine parts that are directly jointed never collide. Rapier can only switch contacts off for a whole
      // body pair (joint flag), which would be too broad for weld clusters: such pairs are filtered here per part.
      filterContactPair: (c1, c2) => {
        const o1 = this.colliderOwner.get(c1), o2 = this.colliderOwner.get(c2);
        if (o1 === undefined || o2 === undefined) return 1;
        const k = pairKey(o1, o2);
        return this.exclude.has(k) || this.condBlocked.has(k) ? null : 1; // 1 = SolverFlags.COMPUTE_IMPULSE
      },
      filterIntersectionPair: () => true,
    };

    this.world = new R.World({ x: this.gx, y: this.gy });
    this.world.timestep = this.dt;
    // Contact stiffness (docs/PHYSICS.md §2, §9): stiffer contacts need proportionally more solver substeps
    // (Rapier's iterations are substeps), so both are fixed in physical units, independent of the timestep.
    this.world.numSolverIterations = solverIterations(this.dt);
    this.world.integrationParameters.contact_natural_frequency = K.CONTACT_FREQUENCY;
    this.xSinglePlane = K.EXPERIMENTAL_SELF_COLLISION.singlePlane === true;
    this.xAnchorR = Math.max(0, num(K.EXPERIMENTAL_SELF_COLLISION.jointedAnchorRadius, 0));
    // Static scenery (the anchor body carrying the terrain and the ground mounts, static objects) is a zero-velocity
    // kinematic body: this Rapier build solves contacts against FIXED bodies with a built-in stiffness that ignores
    // contact_natural_frequency (a 10 kg box pushed down with 10 kN sinks 12 mm into a fixed floor whatever the
    // settings), against kinematic bodies with the configured one. Kinematic bodies never move unless driven.
    this.anchorBody = this.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());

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
  /** EXPERIMENTAL_SELF_COLLISION snapshot (constants.ts): all machine parts on one collision plane. */
  private xSinglePlane = false;
  /** EXPERIMENTAL_SELF_COLLISION snapshot: > 0 — jointed parts collide away from their joint anchors. */
  private xAnchorR = 0;
  /** Jointed part pairs filtered per step (xAnchorR > 0): [part p, part q, joint index]. */
  private condPairs: [number, number, number][] = [];
  /** pairKeys of condPairs whose contact is currently near a joint anchor (no contact this step). */
  private condBlocked = new Set<number>();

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
    this.wWindow = Math.max(K.ENERGY_STEPS + 1, Math.round(K.ENERGY_WINDOW / this.dt));
    this.wStep = new Int32Array(this.wWindow + 2); this.wExcess = new Float64Array(this.wWindow + 2); this.wInputs = new Float64Array(this.wWindow + 2);
    this.wKe = new Float64Array(this.wWindow + 2);
    this.dipSteps = Math.max(2, Math.round(K.ENERGY_DIP_TIME / this.dt));
    const rn = this.dipSteps + 2;
    this.rStep = new Int32Array(rn); this.rExcess = new Float64Array(rn); this.rInputs = new Float64Array(rn); this.rKe = new Float64Array(rn);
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
    this.gearsPrepared = false; this.gearsSolved = false; this.motorRowsReady = false;

    if (scored) this.processEvents(t);
    this.driveKinematics(t + dt);
    this.applyEnvironment(t);
    this.applyWorldJointEfforts(t, scored);
    if (scored) {
      this.evalSensors();
      evalControllers(this.controllers, t, dt, this.sensorValues, this.ctrlValues, this.ctrlLatch);
      this.applyMotors();
    }
    if (!this.gearsSolved) this.applyGears();
    this.trackMotors();
    this.flushImpulses();
    this.updatePrediction();

    if (this.condPairs.length) this.updateCondPairs();
    if (this.exclude.size || this.condPairs.length) {
      if (!this.eventQueue) this.eventQueue = new this.R.EventQueue(true);
      this.world.step(this.eventQueue, this.hooks);
    } else this.world.step();
    this.stepIndex++;

    this.readState(false);
    this.updateJointCoords(false);
    this.updateFrictionAnchors();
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
    try { this.eventQueue?.free(); } catch { /* already freed */ }
    this.eventQueue = null;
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

  /**
   * Contact friction is the GEOMETRIC MEAN √(μa·μb) of the two surfaces (Rapier has no such rule: every
   * collider stores √μ and uses the Multiply rule). Unlike the default average, a slippery surface stays
   * slippery under a grippy part (0.03 vs 2 → 0.24, not 1.0), while typical 0.5–1 pairs barely change.
   */
  private setFriction(d: RAPIER_NS.ColliderDesc, mu: number): RAPIER_NS.ColliderDesc {
    return d.setFriction(Math.sqrt(Math.max(0, mu))).setFrictionCombineRule(this.R.CoefficientCombineRule.Multiply);
  }

  private buildTerrain(): void {
    for (const t of this.spec.terrain ?? []) {
      const pose: Pose = { x: num(t.pose?.x), y: num(t.pose?.y), angle: num(t.pose?.angle) };
      const mat = this.material(t.material);
      const o = shapeOutline([t.shape]);
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      accumulateAabb(o.polys, o.circles, pose.x, pose.y, pose.angle, box);
      for (const d of this.shapeDescs(t.shape, pose)) {
        this.setFriction(d, mat.friction).setRestitution(mat.restitution).setDensity(0)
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
      const desc = type === 'dynamic' ? R.RigidBodyDesc.dynamic() : R.RigidBodyDesc.kinematicPositionBased(); // static too: see anchorBody
      desc.setTranslation(p0.x, p0.y).setRotation(p0.angle).setCanSleep(false);
      const outline = shapeOutline(shapes);
      if (type === 'dynamic') {
        if (o.velocity) desc.setLinvel(num(o.velocity.x), num(o.velocity.y)).setAngvel(num(o.velocity.angular));
        desc.setCcdEnabled(true); // CCD on every dynamic body (kinematic scenery: see anchorBody)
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
          this.setFriction(d, mat.friction).setRestitution(mat.restitution).setDensity(density).setSensor(sensor)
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
      axisX: 1, axisY: 0, delta: 0, handle: null, fric: null, fz: 0, fslip: false, fdir: 0, fqd: 0, fvt: NaN, link: null, broken: false, breakForce: Infinity,
      limited: false, lo: 0, hi: 0, q: 0, qd: 0, raw: 0,
      stiffness: 0, damping: 0, rest: 0, length: 0, rope: false,
      motor: null, drive: null, load: null, driveTau: 0, driveOnlyTau: 0, qStartDrive: 0, driveState: { integ: 0, inv: 0 },
      reaction: 0, reactionPrev: 0, violSteps: 0, sceneIndex: 0, edge: kind !== 'spring', group: -1, locked: false, internal: false,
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

  /** Revolute / weld / prismatic anchors are made coincident at build: a static side is authoritative, else body A. */
  private coincideAnchors(j: JointRec): void {
    if (!(j.kind === 'revolute' || j.kind === 'weld' || j.kind === 'prismatic')) return;
    const A = this.vecA, B = this.vecB;
    this.anchorWorld(j.a, j.ax, j.ay, A);
    this.anchorWorld(j.b, j.bx, j.by, B);
    if (Math.hypot(A.x - B.x, A.y - B.y) <= 1e-6) return;
    if (j.b !== ANCHOR && this.bodies[j.b].type === 'dynamic') { const l = this.toLocal(j.b, A.x, A.y); j.bx = l.x; j.by = l.y; }
    else { const l = this.toLocal(j.a, B.x, B.y); j.ax = l.x; j.ay = l.y; }
  }

  /**
   * Redundant joint sets. Joints between the same two bodies that together remove all relative motion
   * (a weld plus anything, two pins at distinct points, pin + slider, two non-parallel sliders, pin or
   * slider + rigid rod not through the pin) are physically ONE rigid connection. A motor on such a joint
   * cannot move it and can do no work; left active it only fights the other constraints with up to its
   * stall torque, and the solver's residual converts that into energy (an energy pump that keeps running
   * after the motors are cut). Motors on locked joints are therefore inactive (reported in `warnings`).
   * The constraints themselves are consistent (anchors / built lengths) and are kept as they are.
   */
  private analyseLocks(idx: number[], warn = true): void {
    const pairs = new Map<string, number[]>();
    for (const ji of idx) {
      const j = this.joints[ji];
      if (j.broken) continue;
      if (j.internal) {
        // both ends on one rigid weld cluster: nothing can move it
        j.locked = true; j.group = -1;
        if (warn && j.motor) this.warnings.push(`joint ${j.id} connects two parts of one welded (rigid) structure: its motor cannot move it and is inactive`);
        continue;
      }
      if (j.kind === 'spring' || (j.kind === 'distance' && j.rope)) continue;
      // lock groups are formed per pair of RIGID BODIES (weld clusters count as one body)
      const ca = j.a >= 0 ? this.car[j.a] : j.a, cb = j.b >= 0 ? this.car[j.b] : j.b;
      const key = ca < cb ? `${ca},${cb}` : `${cb},${ca}`;
      const l = pairs.get(key);
      if (l) l.push(ji); else pairs.set(key, [ji]);
    }
    for (const list of pairs.values()) {
      if (list.length < 2 || !this.pairLocked(list)) continue;
      const gi = this.lockGroups.length;
      this.lockGroups.push({ members: list });
      for (const ji of list) { this.joints[ji].group = gi; this.joints[ji].locked = true; }
      const motors = list.filter((ji) => this.joints[ji].motor).map((ji) => this.joints[ji].id);
      if (motors.length && warn) {
        this.warnings.push(`joints ${list.map((ji) => this.joints[ji].id).join(', ')} lock the same two bodies together: ` +
          `the motor on ${motors.join(', ')} cannot move and is inactive`);
      }
    }
  }

  /** Do these joints (all between the same two bodies) remove every relative degree of freedom? */
  private pairLocked(list: number[]): boolean {
    const TOL = 1e-3;
    const A = this.vecA, B = this.vecB;
    const pins: number[] = [], sliders: number[] = [], rods: number[] = [];
    for (const ji of list) {
      const j = this.joints[ji];
      if (j.broken) continue;
      if (j.kind === 'weld') return true;
      this.anchorWorld(j.a, j.ax, j.ay, A);
      if (j.kind === 'revolute') pins.push(A.x, A.y);
      else if (j.kind === 'prismatic') {
        const ang = this.angleOf(j.a), c = Math.cos(ang), s = Math.sin(ang);
        sliders.push(c * j.axisX - s * j.axisY, s * j.axisX + c * j.axisY);
      } else if (j.kind === 'distance' && !j.rope) {
        this.anchorWorld(j.b, j.bx, j.by, B);
        rods.push(A.x, A.y, B.x, B.y);
      }
    }
    for (let i = 0; i < pins.length; i += 2) for (let k = i + 2; k < pins.length; k += 2) {
      if (Math.hypot(pins[i] - pins[k], pins[i + 1] - pins[k + 1]) > TOL) return true;
    }
    if (pins.length && sliders.length) return true;
    for (let i = 0; i < sliders.length; i += 2) for (let k = i + 2; k < sliders.length; k += 2) {
      if (Math.abs(sliders[i] * sliders[k + 1] - sliders[i + 1] * sliders[k]) > TOL) return true;
    }
    for (let r = 0; r < rods.length; r += 4) {
      const ax = rods[r], ay = rods[r + 1], bx = rods[r + 2], by = rods[r + 3];
      if (sliders.length && Math.hypot(bx - ax, by - ay) > TOL) return true;
      for (let i = 0; i < pins.length; i += 2) {
        if (Math.hypot(ax - pins[i], ay - pins[i + 1]) > TOL && Math.hypot(bx - pins[i], by - pins[i + 1]) > TOL) return true;
      }
    }
    return false;
  }

  /** A joint of a lock group broke: the survivors may be free to move again (their motors re-activate). */
  private relock(gi: number): void {
    const g = this.lockGroups[gi];
    g.members = g.members.filter((ji) => !this.joints[ji].broken);
    const still = g.members.length >= 2 && this.pairLocked(g.members);
    for (const ji of g.members) this.joints[ji].locked = still;
  }

  /** Lock analysis from scratch (after a weld cluster split: joints may have become free or locked). */
  private reanalyseLocks(): void {
    this.lockGroups = [];
    const idx = [...this.machineJointIndex.values()];
    for (const ji of idx) { const j = this.joints[ji]; j.group = -1; j.locked = false; }
    this.analyseLocks(idx, false);
  }

  /**
   * Gear couplings form a graph over revolute joints; ω_B = r·ω_A along every edge. A cycle whose ratios
   * do not multiply to 1 is kinematically inconsistent: the train jams (the passive coupling then just
   * brakes the joints involved). Such gears are reported in `warnings`.
   */
  private checkGearLoops(genes: { id?: unknown }[]): void {
    const n = this.joints.length;
    const parent = new Int32Array(n).map((_, i) => i);
    const logr = new Float64Array(n); // log|ω_j / ω_root|
    const sgn = new Float64Array(n).fill(1);
    const find = (x: number): number => {
      let root = x, l = 0, s = 1;
      while (parent[root] !== root) { l += logr[root]; s *= sgn[root]; root = parent[root]; }
      // path compression
      let cur = x, cl = l, cs = s;
      while (parent[cur] !== cur) { const nx = parent[cur], nl = cl - logr[cur], ns = cs * sgn[cur]; parent[cur] = root; logr[cur] = cl; sgn[cur] = cs; cur = nx; cl = nl; cs = ns; }
      return root;
    };
    this.gears.forEach((g, gi) => {
      const ra = find(g.ja), rb = find(g.jb);
      // after find(), logr / sgn of a node are relative to its root
      const la = logr[g.ja], lb = logr[g.jb], sa = sgn[g.ja], sb = sgn[g.jb];
      const lr = Math.log(Math.abs(g.ratio)), sr = Math.sign(g.ratio);
      if (ra !== rb) { parent[rb] = ra; logr[rb] = la + lr - lb; sgn[rb] = sa * sr * sb; return; }
      if (Math.abs(lb - la - lr) > 1e-6 || sb !== sa * sr) {
        g.inLoop = true;
        const id = genes[gi] && typeof genes[gi].id === 'string' ? genes[gi].id : `#${gi}`;
        this.warnings.push(`gear ${id} closes a loop whose ratios do not multiply to 1: the gear train is jammed`);
      }
    });
  }

  /**
   * Create the Rapier joint for a record. Joint coordinates are measured from
   * the built configuration: revolute angle 0 and prismatic slide 0 as built.
   */
  private createRapierJoint(j: JointRec, contactsOff: boolean, rebuild = false): void {
    const R = this.R;
    const A = this.vecA, B = this.vecB;
    if (!rebuild) {
      // build-time conventions (a rebuild after a weld-cluster split keeps the built values)
      this.coincideAnchors(j);
      this.anchorWorld(j.a, j.ax, j.ay, A);
      this.anchorWorld(j.b, j.bx, j.by, B);
      j.delta = this.angleOf(j.b) - this.angleOf(j.a);
      const built = Math.hypot(A.x - B.x, A.y - B.y);
      if (j.kind === 'spring') { if (j.length < 0) j.length = built; }
      else if (j.kind === 'distance') {
        let L = j.length;
        if (!(L > 0)) L = built;
        // A rigid rod has no elastic model, so a length mismatch would be an unaccounted energy source
        // (the solver snaps it): rigid distance joints always keep the built anchor distance.
        if (j.rope) { if (built > L) L = built; }
        else if (j.source === 'machine' || Math.abs(L - built) > 0.02 * built + 1e-3) L = built;
        j.length = Math.max(L, 1e-4);
      }
    }
    j.internal = j.a >= 0 && j.b >= 0 && this.car[j.a] === this.car[j.b];
    j.handle = null; j.fric = null;
    if (j.internal) { this.removeRodLink(j); return; } // one rigid body: rigid by construction, no Rapier joint
    // Rapier anchors / angles live in the CARRIER frames (a weld cluster's body frame is its root part's frame).
    const a1 = this.carrierAnchor(j.a, j.ax, j.ay), a2 = this.carrierAnchor(j.b, j.bx, j.by);
    const dC = j.delta - this.lpaOf(j.b) + this.lpaOf(j.a);
    const la = this.lpaOf(j.a), cl = Math.cos(la), sl = Math.sin(la);
    const axX = la ? cl * j.axisX - sl * j.axisY : j.axisX, axY = la ? sl * j.axisX + cl * j.axisY : j.axisY;
    let jd: RAPIER_NS.JointData;
    switch (j.kind) {
      case 'revolute': jd = R.JointData.revolute(a1, a2); break;
      case 'prismatic': jd = R.JointData.prismatic(a1, a2, { x: axX, y: axY }); break;
      case 'weld': jd = R.JointData.fixed(a1, dC, a2, 0); break;
      case 'spring': jd = R.JointData.spring(j.length, j.stiffness, j.damping, a1, a2); break;
      case 'distance': default: jd = R.JointData.rope(j.length, a1, a2); break;
    }
    const h = this.world.createImpulseJoint(jd, this.bodyRb(j.a), this.bodyRb(j.b), true);
    const raw = this.world.impulseJoints.raw;
    const setFrames = (hh: ImpulseJoint): void => {
      if (j.kind === 'revolute') {
        if (Math.abs(dC) > 0) { const rr = R.RotationOps.intoRaw(dC); raw.jointSetFrameX1(hh.handle, rr); rr.free(); }
      } else if (j.kind === 'prismatic') {
        const base = Math.atan2(axY, axX);
        const r1 = R.RotationOps.intoRaw(base); raw.jointSetFrameX1(hh.handle, r1); r1.free();
        const r2 = R.RotationOps.intoRaw(base - dC); raw.jointSetFrameX2(hh.handle, r2); r2.free();
      }
    };
    setFrames(h);
    if (j.kind === 'distance' && !j.rope) {
      raw.jointSetLimits(h.handle, R.JointAxis.LinX as unknown as Parameters<typeof raw.jointSetLimits>[1], j.length, j.length);
    }
    if (j.kind === 'revolute' || j.kind === 'prismatic') {
      const u = h as RAPIER_NS.UnitImpulseJoint;
      if (j.limited) {
        // Built configuration must be admissible: widen limits to include 0.
        if (j.lo > 0) j.lo = 0; if (j.hi < 0) j.hi = 0;
        u.setLimits(j.lo, j.hi);
      }
      const spring = j.stiffness > 0 || j.damping > 0;
      if (spring) {
        u.configureMotorModel(R.MotorModel.ForceBased);
        u.configureMotorPosition(j.rest, j.stiffness, j.damping);
        u.setMotorMaxForce(K.SPRING_MAX_FORCE);
      }
      // Coulomb joint friction: a rigid velocity motor row (target speed 0, or a small return towards the stick anchor fz)
      // whose impulse is bounded by coulomb·dt, solved by Rapier together with limits, contacts and the other
      // joints. It holds a joint at rest against any effort ≤ coulomb (static friction; the return speed
      // removes the solver's slow creep under load) and otherwise removes at most coulomb·dt of impulse
      // opposing the motion (kinetic friction). Target speed: setFrictionTarget / updateFrictionAnchors.
      const fc = j.load ? j.load.coulomb : 0;
      if (fc > 0) {
        let f: ImpulseJoint = u;
        if (spring) {
          f = this.world.createImpulseJoint(jd, this.bodyRb(j.a), this.bodyRb(j.b), true);
          setFrames(f);
          j.fric = f;
        }
        if (j.fric && contactsOff && !this.hookJoint(j) && !this.condJoint(j)) j.fric.setContactsEnabled(false); // same contact rule as the main joint
        const ax = (j.kind === 'revolute' ? R.JointAxis.AngX : R.JointAxis.LinX) as unknown as Parameters<typeof raw.jointSetMotorMaxForce>[1];
        raw.jointConfigureMotorModel(f.handle, ax, R.MotorModel.ForceBased as unknown as Parameters<typeof raw.jointConfigureMotorModel>[2]);
        raw.jointSetMotorMaxForce(f.handle, ax, fc);
        j.fz = rebuild ? j.q : 0; j.fvt = NaN; j.fdir = 0; j.fslip = false;
      }
    }
    // Directly jointed parts never collide. For two single bodies Rapier's per-body-pair joint flag does exactly
    // that; when a weld cluster is involved the flag would silence its OTHER parts too, so the pair is filtered
    // per part by the contact hook instead (refreshContactFilter).
    if (contactsOff && !this.hookJoint(j) && !this.condJoint(j)) h.setContactsEnabled(false);
    j.handle = h;
    if (j.load && j.load.coulomb > 0 && (j.kind === 'revolute' || j.kind === 'prismatic')) this.setFrictionTarget(j);
    if (j.kind === 'distance' && !j.rope && j.length > 1e-3) {
      if (rebuild) {
        this.removeRodLink(j);
        this.anchorWorld(j.a, j.ax, j.ay, A);
        this.anchorWorld(j.b, j.bx, j.by, B);
      }
      this.addRodLink(j, A, B, a1, a2, rebuild);
    }
  }

  /** Anchor in the Rapier body frame of `b` (the carrier frame for a part of a weld cluster). */
  private carrierAnchor(b: number, lx: number, ly: number): Vec2 {
    if (b < 0 || b >= this.nParts || !this.members[this.car[b]]) return { x: lx, y: ly };
    const c = Math.cos(this.lpa[b]), s = Math.sin(this.lpa[b]);
    return { x: this.lpx[b] + c * lx - s * ly, y: this.lpy[b] + s * lx + c * ly };
  }

  /** Angle of the part frame in its carrier frame (0 for single bodies, objects and the ground). */
  private lpaOf(b: number): number { return b >= 0 && b < this.nParts ? this.lpa[b] : 0; }

  /** A machine joint touching a multi-part weld cluster: its "no contact between the jointed parts" is a hook filter. */
  private hookJoint(j: JointRec): boolean {
    if (j.source !== 'machine') return false;
    return (j.a >= 0 && j.a < this.nParts && !!this.members[this.car[j.a]]) || (j.b >= 0 && j.b < this.nParts && !!this.members[this.car[j.b]]);
  }

  /** EXPERIMENTAL (xAnchorR > 0): a machine joint between two machine parts whose contact is filtered per step. */
  private condJoint(j: JointRec): boolean {
    return this.xAnchorR > 0 && j.source === 'machine' && !j.internal && j.a >= 0 && j.b >= 0 && j.a < this.nParts && j.b < this.nParts;
  }

  /** Anchor radius of the per-step filter for a jointed pair (see EXPERIMENTAL_SELF_COLLISION). */
  private condRadius(p: number, q: number): number {
    return Math.max(this.xAnchorR, 0.6 * Math.max(this.bodies[p].minDim, this.bodies[q].minDim));
  }

  /** Deepest contact point of parts p and q within `pred` (m), or null. */
  private pairContactPoint(p: number, q: number, pred: number): { x: number; y: number; d: number } | null {
    let best: { x: number; y: number; d: number } | null = null;
    for (const hp of this.bodies[p].colliders) {
      const cp = this.world.getCollider(hp);
      if (!cp) continue;
      for (const hq of this.bodies[q].colliders) {
        const cq = this.world.getCollider(hq);
        if (!cq) continue;
        const sc = cp.contactCollider(cq, pred);
        if (sc && (!best || sc.distance < best.d)) best = { x: (sc.point1.x + sc.point2.x) / 2, y: (sc.point1.y + sc.point2.y) / 2, d: sc.distance };
      }
    }
    return best;
  }

  /** True if (x, y) lies within r of one of joint j's anchors (world). */
  private nearAnchor(j: JointRec, x: number, y: number, r: number): boolean {
    const A = this.vecA, B = this.vecB;
    this.anchorWorld(j.a, j.ax, j.ay, A);
    this.anchorWorld(j.b, j.bx, j.by, B);
    return Math.hypot(x - A.x, y - A.y) <= r || Math.hypot(x - B.x, y - B.y) <= r;
  }

  /** EXPERIMENTAL: block this step's contact of each jointed pair whose deepest contact is near a joint anchor. */
  private updateCondPairs(): void {
    this.condBlocked.clear();
    const pred = Math.max(K.PREDICTION_MIN, this.predDist || 0);
    for (const [p, q, ji] of this.condPairs) {
      const c = this.pairContactPoint(p, q, pred);
      if (c && this.nearAnchor(this.joints[ji], c.x, c.y, this.condRadius(p, q))) this.condBlocked.add(pairKey(p, q));
    }
  }

  /** Contact owner code of a joint end: the anchor body carries the terrain colliders. */
  private ownerOf(b: number): number { return b === ANCHOR ? TERRAIN : b; }

  /**
   * Rebuild the per-part contact exclusions (directly jointed parts do not collide) for joints that touch a weld
   * cluster, and set Rapier's FILTER_CONTACT_PAIRS hook flag on exactly the colliders of the parts involved.
   */
  private refreshContactFilter(): void {
    this.exclude.clear();
    const want = new Uint8Array(this.nParts);
    this.condPairs = [];
    this.condBlocked.clear();
    const exempt = new Set([...this.builtOverlaps, ...this.splitOverlaps].map(([p, q]) => pairKey(p, q)));
    this.joints.forEach((j, ji) => {
      if (j.broken || !j.handle || !this.condJoint(j) || this.car[j.a] === this.car[j.b] || exempt.has(pairKey(j.a, j.b))) return;
      this.condPairs.push([j.a, j.b, ji]);
      want[j.a] = 1; want[j.b] = 1;
    });
    for (const j of this.joints) {
      if (j.broken || j.internal || !j.handle || !this.hookJoint(j) || this.condJoint(j)) continue;
      this.exclude.add(pairKey(this.ownerOf(j.a), this.ownerOf(j.b)));
      if (j.a >= 0 && j.a < this.nParts) want[j.a] = 1;
      if (j.b >= 0 && j.b < this.nParts) want[j.b] = 1;
    }
    for (const [p, q] of this.builtOverlaps) { this.exclude.add(pairKey(p, q)); want[p] = 1; want[q] = 1; }
    for (const [p, q] of this.splitOverlaps) { this.exclude.add(pairKey(p, q)); want[p] = 1; want[q] = 1; }
    for (let p = 0; p < this.nParts; p++) {
      if (want[p] === this.hooked[p]) continue;
      const flag = want[p] ? this.R.ActiveHooks.FILTER_CONTACT_PAIRS : this.R.ActiveHooks.NONE;
      for (const h of this.bodies[p].colliders) this.world.getCollider(h)?.setActiveHooks(flag);
      this.hooked[p] = want[p];
    }
  }

  /**
   * Same-layer parts of two directly jointed rigid bodies, at least one of them a weld cluster, that overlap as
   * built (deeper than BUILT_OVERLAP_TOL). The joint holds them inside each other, so the contact solver could only
   * fight the joint (pumping energy, D8); with a rigid cluster nothing yields any more. Such pairs pass through each
   * other, as if on offset planes. (Two jointed SINGLE bodies never collide anyway: Rapier's joint flag.)
   */
  private findBuiltOverlaps(): void {
    this.builtOverlaps = [];
    const seen = new Set<number>();
    for (const j of this.joints) {
      if (j.broken || j.internal || !j.handle || !this.hookJoint(j) || j.a < 0 || j.b < 0 || j.a >= this.nParts || j.b >= this.nParts) continue;
      const X = this.car[j.a], Y = this.car[j.b], key = pairKey(X, Y);
      if (seen.has(key)) continue;
      seen.add(key);
      if (this.condJoint(j)) continue; // EXPERIMENTAL: handled below
      for (const p of this.members[X] ?? [X]) for (const q of this.members[Y] ?? [Y]) {
        if (this.deepOverlap(p, q)) this.builtOverlaps.push([p, q]);
      }
    }
    if (this.xAnchorR > 0) {
      // jointed pairs that overlap as built away from their anchors would start deep in contact: exempt them
      for (const j of this.joints) {
        if (j.broken || !j.handle || !this.condJoint(j) || this.car[j.a] === this.car[j.b] || !this.deepOverlap(j.a, j.b)) continue;
        const c = this.pairContactPoint(j.a, j.b, 0);
        if (c && !this.nearAnchor(j, c.x, c.y, this.condRadius(j.a, j.b))) this.builtOverlaps.push([j.a, j.b]);
      }
    }
    if (this.xSinglePlane) {
      // one plane: parts that are not jointed but overlap as built (they were on different layers) are exempt
      const jointed = new Set<number>();
      for (const j of this.joints) if (j.source === 'machine' && j.a >= 0 && j.b >= 0) jointed.add(pairKey(j.a, j.b));
      for (let p = 0; p < this.nParts; p++) for (let q = p + 1; q < this.nParts; q++) {
        if (this.car[p] === this.car[q] || jointed.has(pairKey(p, q))) continue;
        if (this.deepOverlap(p, q)) this.builtOverlaps.push([p, q]);
      }
    }
  }
  private builtOverlaps: [number, number][] = [];
  /**
   * Same-layer parts of a weld cluster that overlapped (deeper than BUILT_OVERLAP_TOL) when a weld break split the
   * cluster and that ended up in different pieces. While welded the overlap was inside one rigid body; afterwards
   * the contact solver would push them apart from deep inside each other (energy from nothing, and the penetration
   * monitor invalidated the design). Like builtOverlaps they pass through each other from then on (permanently,
   * consistent with "directly jointed parts never collide").
   */
  private splitOverlaps: [number, number][] = [];

  /** Two machine parts on the same layer whose colliders currently overlap deeper than BUILT_OVERLAP_TOL. */
  private deepOverlap(p: number, q: number): boolean {
    const layer = (i: number) => this.xSinglePlane ? 0 : clamp(Math.floor(num(this.bodies[i].part?.layer, 0)), 0, GENOME_LIMITS.maxLayers - 1);
    if (layer(p) !== layer(q)) return false;
    for (const hp of this.bodies[p].colliders) {
      const cp = this.world.getCollider(hp);
      for (const hq of this.bodies[q].colliders) {
        const sc = cp.contactCollider(this.world.getCollider(hq), 0);
        if (sc && sc.distance < -K.BUILT_OVERLAP_TOL) return true;
      }
    }
    return false;
  }

  /**
   * Rapier's rope constraint only enforces the MAXIMUM distance. A rigid rod must also push: it is carried
   * by a light link body (no colliders, no gravity, mass LINK_MASS_FRAC × the lighter dynamic end, rod
   * inertia) pinned to both anchors with revolute joints. The rope joint stays (same length: consistent)
   * so the contact filtering between the two ends is unchanged.
   */
  private addRodLink(j: JointRec, A: { x: number; y: number }, B: { x: number; y: number }, a1: Vec2, a2: Vec2, moving = false): void {
    const R = this.R;
    let mEnd = Infinity;
    for (const b of [j.a, j.b]) if (this.isDyn(b)) mEnd = Math.min(mEnd, this.bodies[b].rb!.mass());
    if (!(mEnd < Infinity) || !(mEnd > 0)) mEnd = 1;
    const L = j.length, m = Math.min(K.LINK_MASS_MAX, Math.max(K.LINK_MASS_MIN, K.LINK_MASS_FRAC * mEnd));
    const ax = A.x, ay = A.y, bx = B.x, by = B.y;
    const ang = Math.atan2(by - ay, bx - ax);
    const desc = R.RigidBodyDesc.dynamic().setTranslation((ax + bx) / 2, (ay + by) / 2).setRotation(ang)
      .setGravityScale(0).setCanSleep(false).setAdditionalMassProperties(m, { x: 0, y: 0 }, (m * L * L) / 12);
    if (moving) {
      // re-created mid-run (weld cluster split): start with the motion of the two anchors
      const va = { x: 0, y: 0 }, vb = { x: 0, y: 0 };
      this.pointVel(j.a, ax, ay, va); this.pointVel(j.b, bx, by, vb);
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      desc.setLinvel((va.x + vb.x) / 2, (va.y + vb.y) / 2).setAngvel(l2 > 1e-12 ? (dx * (vb.y - va.y) - dy * (vb.x - va.x)) / l2 : 0);
    }
    const link = this.world.createRigidBody(desc);
    this.world.createImpulseJoint(R.JointData.revolute(a1, { x: -L / 2, y: 0 }), this.bodyRb(j.a), link, true);
    this.world.createImpulseJoint(R.JointData.revolute({ x: L / 2, y: 0 }, a2), link, this.bodyRb(j.b), true);
    j.link = link;
  }

  private removeRodLink(j: JointRec): void {
    if (!j.link) return;
    try { this.world.removeRigidBody(j.link); } catch { /* gone */ }
    j.link = null;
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
    const spawn: Pose = { x: num(this.spec.build?.spawn?.x), y: num(this.spec.build?.spawn?.y), angle: num(this.spec.build?.spawn?.angle) };
    const wp = composePose(spawn, { x: p.x, y: p.y, angle: p.angle });
    const desc = R.RigidBodyDesc.dynamic().setTranslation(wp.x, wp.y).setRotation(wp.angle).setCanSleep(false);
    desc.setCcdEnabled(true);
    const rb = this.world.createRigidBody(desc);
    const rec: BodyRec = {
      id: p.id, source: 'machine', rb, colliders: [], type: 'dynamic', alive: true,
      polys: geo.polys, circles: geo.circles, br: geo.boundingRadius, minDim: geo.minDim,
      nominalMass: density * geo.mass.area, tags: [], sensor: false, tracked: true, motion: null, fragile: null, broken: false,
      part: p, partIndex: index, pose0: wp, touchOthers: [], touchForces: [], touchStamp: -1,
    };
    this.addPartColliders(rec, geo, rb, null);
    this.materialArea += geo.mass.area;
    return rec;
  }

  /** Colliders of a machine part on body `rb`, placed at `pose` in the body frame (null: the part IS the body frame). */
  private addPartColliders(rec: BodyRec, geo: PartGeometry, rb: RigidBody, pose: Pose | null): void {
    const p = rec.part!;
    const density = clamp(num(p.density, 100), GENOME_LIMITS.minDensity, GENOME_LIMITS.maxDensity);
    const friction = clamp(num(p.friction, 0.6), 0, GENOME_LIMITS.maxFriction);
    const restitution = clamp(num(p.restitution, 0), 0, GENOME_LIMITS.maxRestitution);
    const layer = this.xSinglePlane ? 0 : clamp(Math.floor(num(p.layer, 0)), 0, GENOME_LIMITS.maxLayers - 1);
    const grp = K.groups(K.layerBit(layer), K.ENV_BIT | K.layerBit(layer));
    geo.shapes.forEach((s, k) => {
      for (const d of this.shapeDescs(s, pose)) {
        this.setFriction(d, friction).setRestitution(restitution).setCollisionGroups(grp);
        if (geo.explicitMass) {
          // (shape 0 of an explicit-mass part sits at the part origin, so its collider frame is the part frame)
          if (k === 0) d.setMassProperties(density * geo.mass.area, { x: geo.mass.cx, y: geo.mass.cy }, density * geo.mass.j);
          else d.setMassProperties(0, { x: 0, y: 0 }, 0);
        } else d.setDensity(density);
        const c = this.world.createCollider(d, rb);
        rec.colliders.push(c.handle);
      }
    });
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

  /**
   * Rigid weld clusters. Parts connected (directly or through other parts) by part-to-part welds are merged into ONE
   * Rapier rigid body carrying the colliders of all of them (compound body), placed in the frame of the cluster's
   * lowest-index part. Rapier solves welds as slightly compliant constraints: a welded structure landing hard
   * deformed its welds by centimetres, absorbed the impact and sprang back on the next step, returning tens of
   * joules of energy that no actuator supplied (D5). A compound body is exactly rigid and also cheaper to simulate.
   * The weld joints stay as `internal` joint records: their reaction forces are reconstructed per part like every
   * other joint (the per-part Newton residuals include the internal forces), they can break (breakForce, events),
   * and a break splits the body (splitCarrier). Welds to mounts (ground or objects) stay Rapier joints.
   */
  private buildClusters(g: Genome): void {
    const n = this.nParts;
    const parent = new Int32Array(n).map((_, i) => i);
    const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    let any = false;
    for (const jg of g.joints) {
      if (!jg || typeof jg !== 'object' || jg.kind !== 'weld') continue;
      const ra = jg.a as { part?: unknown } | undefined, rb = jg.b as { part?: unknown } | undefined;
      if (!ra || !rb || typeof ra !== 'object' || typeof rb !== 'object' || typeof ra.part !== 'string' || typeof rb.part !== 'string') continue;
      const a = this.partIndex.get(ra.part), b = this.partIndex.get(rb.part);
      if (a === undefined || b === undefined || a === b || !this.bodies[a].rb || !this.bodies[b].rb) continue;
      const x = find(a), y = find(b);
      if (x !== y) { parent[Math.max(x, y)] = Math.min(x, y); any = true; }
    }
    if (!any) return;
    const groups = new Map<number, number[]>();
    for (let i = 0; i < n; i++) { const r = find(i), l = groups.get(r); if (l) l.push(i); else groups.set(r, [i]); }
    for (const mem of groups.values()) {
      if (mem.length < 2) continue;
      const r = mem[0];
      // part frames relative to the root part's frame, from the built world poses
      const c = Math.cos(this.pa[r]), s = Math.sin(this.pa[r]);
      for (const i of mem) {
        const dx = this.px[i] - this.px[r], dy = this.py[i] - this.py[r];
        this.lpx[i] = c * dx + s * dy; this.lpy[i] = -s * dx + c * dy; this.lpa[i] = this.pa[i] - this.pa[r];
      }
      this.lpx[r] = 0; this.lpy[r] = 0; this.lpa[r] = 0;
      const old = mem.map((i) => this.bodies[i].rb!);
      this.createCarrierBody(mem, { x: this.px[r], y: this.py[r], angle: this.pa[r] }, null);
      for (const b of old) this.world.removeRigidBody(b);
    }
    this.readState(true);
  }

  /**
   * Create the Rapier body for the parts `mem` (ascending; mem[0] is the root, its pose `P` the body frame) using
   * their frames lpx/lpy/lpa in that frame, and move their colliders onto it. `vel`: rigid velocity field to start
   * with (COM velocity, angular velocity and the COM it refers to), or null for rest. A single part becomes a
   * plain body again.
   */
  private createCarrierBody(mem: number[], P: Pose, vel: { vx: number; vy: number; w: number; cx: number; cy: number } | null): void {
    const R = this.R, r = mem[0], single = mem.length === 1;
    const desc = R.RigidBodyDesc.dynamic().setTranslation(P.x, P.y).setRotation(P.angle).setCanSleep(false);
    desc.setCcdEnabled(true);
    const rb = this.world.createRigidBody(desc);
    if (single) { this.lpx[r] = 0; this.lpy[r] = 0; this.lpa[r] = 0; }
    for (const i of mem) {
      const rec = this.bodies[i];
      for (const h of rec.colliders) this.colliderOwner.delete(h);
      rec.colliders = [];
      this.addPartColliders(rec, partGeometry(rec.part!)!, rb, single ? null : { x: this.lpx[i], y: this.lpy[i], angle: this.lpa[i] });
      for (const h of rec.colliders) this.colliderOwner.set(h, i);
      rec.rb = rb; this.car[i] = r; this.members[i] = null; this.hooked[i] = 0; this.forced[i] = 0;
    }
    this.members[r] = single ? null : mem;
    const m = rb.mass(), I = rb.principalInertia(), lc = rb.localCom();
    this.dm[r] = m; this.dim[r] = m > 0 ? 1 / m : 0; this.dI[r] = I; this.diI[r] = I > 0 ? 1 / I : 0;
    this.dlcx[r] = lc.x; this.dlcy[r] = lc.y;
    let br = 0;
    for (const i of mem) {
      const c = Math.cos(this.lpa[i]), s = Math.sin(this.lpa[i]);
      this.lcpx[i] = this.lpx[i] + c * this.lcx[i] - s * this.lcy[i];
      this.lcpy[i] = this.lpy[i] + s * this.lcx[i] + c * this.lcy[i];
      br = Math.max(br, Math.hypot(this.lpx[i] - lc.x, this.lpy[i] - lc.y) + this.bodies[i].br);
    }
    this.dbr[r] = single ? this.bodies[r].br : br;
    const c = Math.cos(P.angle), s = Math.sin(P.angle);
    this.dcx[r] = P.x + c * lc.x - s * lc.y; this.dcy[r] = P.y + s * lc.x + c * lc.y;
    if (vel) {
      const vx = vel.vx - vel.w * (this.dcy[r] - vel.cy), vy = vel.vy + vel.w * (this.dcx[r] - vel.cx);
      rb.setLinvel({ x: vx, y: vy }, true); rb.setAngvel(vel.w, true);
      this.dvx[r] = vx; this.dvy[r] = vy;
    } else { this.dvx[r] = 0; this.dvy[r] = 0; }
  }

  /**
   * A weld of a cluster broke: if the remaining welds no longer hold all its parts together, the body is split into
   * one new body per connected group (same rigid motion: no energy change), and every Rapier joint attached to it is
   * re-created on the new bodies (built anchors, angles and lengths are kept).
   */
  private splitCarrier(root: number): void {
    const mem = this.members[root];
    if (!mem) return;
    const idx = new Map<number, number>();
    mem.forEach((p, k) => idx.set(p, k));
    const parent = mem.map((_, k) => k);
    const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    for (const j of this.joints) {
      if (j.broken || j.kind !== 'weld' || !j.internal) continue;
      const ka = idx.get(j.a), kb = idx.get(j.b);
      if (ka === undefined || kb === undefined) continue;
      const x = find(ka), y = find(kb);
      if (x !== y) parent[Math.max(x, y)] = Math.min(x, y);
    }
    const comps = new Map<number, number[]>();
    mem.forEach((p, k) => { const r = find(k), l = comps.get(r); if (l) l.push(p); else comps.set(r, [p]); });
    if (comps.size === 1) return; // a redundant weld (loop) broke: still one rigid body
    // Parts that end up in different pieces but overlap as built (they were rigidly inside each other) must not start
    // colliding: checked now, while all colliders are still in their welded (= built) relative poses.
    for (let k = 0; k < mem.length; k++) for (let l = k + 1; l < mem.length; l++) {
      const p = mem[k], q = mem[l];
      if (find(k) !== find(l) && this.deepOverlap(p, q)) this.splitOverlaps.push([p, q]);
    }
    const oldRb = this.bodies[root].rb!;
    const vel = { vx: this.dvx[root], vy: this.dvy[root], w: this.w[root], cx: this.dcx[root], cy: this.dcy[root] };
    const affected: number[] = [];
    for (let ji = 0; ji < this.joints.length; ji++) {
      const j = this.joints[ji];
      if (j.broken || !((j.a >= 0 && idx.has(j.a)) || (j.b >= 0 && idx.has(j.b)))) continue;
      affected.push(ji);
      this.dropRapierJoint(j);
    }
    for (const comp of comps.values()) {
      const r = comp[0];
      const x0 = this.lpx[r], y0 = this.lpy[r], a0 = this.lpa[r], c = Math.cos(a0), s = Math.sin(a0);
      const nl = comp.map((i) => {
        const dx = this.lpx[i] - x0, dy = this.lpy[i] - y0;
        return [c * dx + s * dy, -s * dx + c * dy, this.lpa[i] - a0];
      });
      comp.forEach((i, k) => { this.lpx[i] = nl[k][0]; this.lpy[i] = nl[k][1]; this.lpa[i] = nl[k][2]; });
      this.lpx[r] = 0; this.lpy[r] = 0; this.lpa[r] = 0;
      this.createCarrierBody(comp, { x: this.px[r], y: this.py[r], angle: this.pa[r] }, vel);
    }
    this.world.removeRigidBody(oldRb);
    for (const ji of affected) this.createRapierJoint(this.joints[ji], true, true);
    this.reanalyseLocks();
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
    this.buildClusters(g);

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
            disabled: false, tau: 0, qStart: 0, power: 0, integ: 0, inv: 0, qd0: 0, tauApplied: 0, aApplied: 0, resid: 0, residFree: 0,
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
    this.analyseLocks([...this.machineJointIndex.values()]);
    this.findBuiltOverlaps();
    this.refreshContactFilter();
    if (allowPreload) {
      // Pre-load is energy the machine brings with it: it is charged against energyBudget (motors only get
      // the rest), and a machine whose pre-load alone exceeds the budget is rejected.
      this.preloadEnergy = this.machineElasticFromCoords(true);
      if (this.preloadEnergy > this.energyBudget * (1 + 1e-6) + 1e-9) {
        throw new InvalidGenome(`spring pre-load stores ${this.preloadEnergy.toFixed(3)} J, more than the energy budget of ${this.energyBudget} J`);
      }
    }

    // gears
    for (const gc of g.gears ?? []) {
      if (!gc) continue;
      const ja = this.machineJointIndex.get(gc.jointA), jb = this.machineJointIndex.get(gc.jointB);
      if (ja === undefined || jb === undefined) throw new InvalidGenome(`gear ${gc.id} references unknown joints`);
      if (this.joints[ja].kind !== 'revolute' || this.joints[jb].kind !== 'revolute') throw new InvalidGenome(`gear ${gc.id} must couple revolute joints`);
      if (!finite(gc.ratio) || gc.ratio === 0) throw new InvalidGenome(`gear ${gc.id} ratio invalid`);
      const mag = clamp(Math.abs(gc.ratio), 1 / GENOME_LIMITS.maxGearRatio, GENOME_LIMITS.maxGearRatio);
      if (ja === jb) { this.warnings.push(`gear ${gc.id} couples joint ${gc.jointA} with itself: ignored`); continue; }
      this.gears.push({ ja, jb, ratio: Math.sign(gc.ratio) * mag, phi0: 0, lam: 0, inLoop: false });
      if (this.joints[ja].locked || this.joints[jb].locked) this.warnings.push(`gear ${gc.id} couples a joint that is locked by other joints: it has no effect`);
    }
    this.checkGearLoops(g.gears ?? []);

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
      const limit = K.INITIAL_OVERLAP_MAX;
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
    this.gdw = new Float64Array(n); this.snx = f(); this.sny = f(); this.sna = f();
    this.deg = new Int32Array(n); this.skipCheck = new Uint8Array(n); this.forced = new Uint8Array(n); this.penSteps = new Int32Array(n);
    this.car = new Int32Array(n).map((_, i) => i); this.members = new Array<number[] | null>(n).fill(null);
    this.lpx = f(); this.lpy = f(); this.lpa = f(); this.lcpx = f(); this.lcpy = f();
    this.dm = f(); this.dim = f(); this.dI = f(); this.diI = f(); this.dcx = f(); this.dcy = f(); this.dvx = f(); this.dvy = f();
    this.dlcx = f(); this.dlcy = f(); this.dbr = f(); this.hooked = new Uint8Array(n);
  }

  /** Mass properties of a body from its own Rapier body (must not be called for a part of a weld cluster). */
  private loadMassProps(b: number): void {
    const r = this.bodies[b];
    if (!r.rb || r.type !== 'dynamic') { this.m[b] = r.nominalMass; this.im[b] = 0; this.I[b] = 0; this.iI[b] = 0; this.lcx[b] = 0; this.lcy[b] = 0; }
    else {
      const m = r.rb.mass(), I = r.rb.principalInertia();
      this.m[b] = m; this.im[b] = m > 0 ? 1 / m : 0; this.I[b] = I; this.iI[b] = I > 0 ? 1 / I : 0;
      const lc = r.rb.localCom(); this.lcx[b] = lc.x; this.lcy[b] = lc.y;
    }
    // a single body is its own carrier
    this.dm[b] = this.m[b]; this.dim[b] = this.im[b]; this.dI[b] = this.I[b]; this.diI[b] = this.iI[b];
    this.dlcx[b] = this.lcx[b]; this.dlcy[b] = this.lcy[b]; this.dbr[b] = r.br;
  }

  private isDyn(b: number): boolean { return b >= 0 && this.bodies[b].alive && this.bodies[b].type === 'dynamic'; }

  private readState(initial: boolean): void {
    for (let b = 0; b < this.bodies.length; b++) {
      const r = this.bodies[b];
      if (!r.alive || !r.rb) continue;
      if (!initial && r.type === 'static') continue;
      if (this.car[b] !== b) continue; // part of a weld cluster: read with its root
      const mem = this.members[b];
      if (mem) { this.readCarrier(b, mem, initial); continue; }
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
      this.dcx[b] = this.cx[b]; this.dcy[b] = this.cy[b]; this.dvx[b] = this.vx[b]; this.dvy[b] = this.vy[b];
    }
  }

  /** State of a weld cluster: the carrier body's pose and velocity, and every member part's pose, COM and COM velocity. */
  private readCarrier(c: number, mem: number[], initial: boolean): void {
    const rb = this.bodies[c].rb!;
    const t = rb.translation(this.readVec);
    const X = t.x, Y = t.y, th = rb.rotation(), co = Math.cos(th), si = Math.sin(th);
    const v = rb.linvel(this.readVec);
    const VX = v.x, VY = v.y, W = rb.angvel();
    const CX = X + co * this.dlcx[c] - si * this.dlcy[c], CY = Y + si * this.dlcx[c] + co * this.dlcy[c];
    this.dcx[c] = CX; this.dcy[c] = CY; this.dvx[c] = VX; this.dvy[c] = VY;
    for (const i of mem) {
      this.pcx[i] = this.cx[i]; this.pcy[i] = this.cy[i]; this.pvx[i] = this.vx[i]; this.pvy[i] = this.vy[i]; this.pw[i] = this.w[i];
      this.px[i] = X + co * this.lpx[i] - si * this.lpy[i]; this.py[i] = Y + si * this.lpx[i] + co * this.lpy[i];
      this.pa[i] = wrapAngle(th + this.lpa[i]);
      const cx = X + co * this.lcpx[i] - si * this.lcpy[i], cy = Y + si * this.lcpx[i] + co * this.lcpy[i];
      this.cx[i] = cx; this.cy[i] = cy;
      this.vx[i] = VX - W * (cy - CY); this.vy[i] = VY + W * (cx - CX); this.w[i] = W;
      if (initial) {
        this.pcx[i] = cx; this.pcy[i] = cy; this.pvx[i] = this.vx[i]; this.pvy[i] = this.vy[i]; this.pw[i] = W;
        this.c0x[i] = cx; this.c0y[i] = cy;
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
          this.ix[b] += jx * f; this.iy[b] += jy * f; this.skipCheck[b] = 1; this.skipCheck[this.car[b]] = 1;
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
          for (const j of this.joints) {
            if (j.broken || (j.a !== b && j.b !== b)) continue;
            j.broken = true; j.handle = null; j.fric = null; this.removeRodLink(j); if (j.source === 'machine') this.brokenJoints++;
            if (j.group >= 0) this.relock(j.group);
          }
          this.world.removeRigidBody(r.rb!);
          r.alive = false; r.rb = null;
          this.vx[b] = 0; this.vy[b] = 0; this.w[b] = 0;
          this.refreshContactFilter();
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
          // the object's spec'd initial velocity applies from the moment of release (booked as input energy)
          const v = (r.spec as ObjectSpec | undefined)?.velocity;
          const vx = num(v?.x), vy = num(v?.y), w = num(v?.angular);
          r.rb!.setLinvel({ x: vx, y: vy }, true); r.rb!.setAngvel(w, true);
          this.vx[b] = vx; this.vy[b] = vy; this.w[b] = w;
          this.pvx[b] = vx; this.pvy[b] = vy; this.pw[b] = w;
          this.skipCheck[b] = 1;
        });
        // the released body now belongs to the energy scale (its PE/impact errors), like a dynamic object at start
        this.eScaleBase += this.m[b] * Math.hypot(this.gx, this.gy) * K.ENERGY_HEIGHT_SCALE;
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
    const dA = this.isDyn(j.a), dB = this.isDyn(j.b);
    if (!dA && !dB) return 0;
    // the moving rigid bodies are the carriers (a joint inside one weld cluster cannot move at all)
    const a = dA ? this.car[j.a] : j.a, b = dB ? this.car[j.b] : j.b;
    if (dA && dB && a === b) return 0;
    const A = this.vecA;
    if (j.kind === 'prismatic') {
      this.anchorWorld(j.b, j.bx, j.by, A);
      const ang = this.angleOf(j.a), c = Math.cos(ang), s = Math.sin(ang);
      const nx = c * j.axisX - s * j.axisY, ny = s * j.axisX + c * j.axisY;
      let inv = 0;
      if (dA) { const rx = A.x - this.dcx[a], ry = A.y - this.dcy[a], cr = rx * ny - ry * nx; inv += this.dim[a] + this.diI[a] * cr * cr; }
      if (dB) { const rx = A.x - this.dcx[b], ry = A.y - this.dcy[b], cr = rx * ny - ry * nx; inv += this.dim[b] + this.diI[b] * cr * cr; }
      return inv;
    }
    this.anchorWorld(j.a, j.ax, j.ay, A);
    let wA = 0, iA = 0, pAx = 0, pAy = 0, wB = 0, iB = 0, pBx = 0, pBy = 0;
    if (dA) { wA = this.dim[a]; iA = this.diI[a]; pAx = -(A.y - this.dcy[a]); pAy = A.x - this.dcx[a]; }
    if (dB) { wB = this.dim[b]; iB = this.diI[b]; pBx = -(A.y - this.dcy[b]); pBy = A.x - this.dcx[b]; }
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
      if (j.broken || j.locked || mo.disabled || this.cutOut) { mo.tau = 0; mo.integ = 0; continue; }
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
    if (this.tracksPower()) {
      // Predicted power is divided by the recent prediction error (powerTrust ≥ 1), and a step may use at
      // most BUDGET_STEP_FRACTION of the remaining budget, so the budget is approached geometrically.
      const remaining = Math.max(0, this.energyBudget - this.energyUsed - this.preloadEnergy);
      const limit = Math.min(Number.isFinite(this.maxPower) ? this.maxPower : Infinity, (K.BUDGET_STEP_FRACTION * remaining) / this.dt) / this.powerTrust;
      const nb = this.bodies.length;
      this.snx.set(this.ix.subarray(0, nb)); this.sny.set(this.iy.subarray(0, nb)); this.sna.set(this.ia.subarray(0, nb));
      if (this.gears.length && !this.gearsPrepared) this.prepareGears();
      if (!this.motorRowsReady) this.prepareMotorRows();
      if (this.actuate(scale) > limit) {
        let lo = 0, hi = scale;
        for (let it = 0; it < 14; it++) { const mid = 0.5 * (lo + hi); if (this.actuate(mid) > limit) hi = mid; else lo = mid; }
        scale = lo;
      }
      this.pPred = this.actuate(scale); // leaves the step's impulses (motors + gears) applied at this scale
      this.gearsSolved = this.gears.length > 0;
      for (const ji of motors) this.joints[ji].motor!.tau *= scale;
      return;
    }
    for (const ji of motors) {
      const j = this.joints[ji], mo = j.motor!;
      if (mo.tau === 0) continue;
      mo.tau *= scale;
      this.applyJointEffort(j, mo.tau);
    }
  }

  private tracksPower(): boolean { return Number.isFinite(this.maxPower) || Number.isFinite(this.energyBudget); }

  /**
   * Apply the motors at torque scale `scale` on top of the step's other impulses (restored from the
   * snapshot), solve the gear couplings, and return the predicted actuator power: Σ |τ|·max(|q̇₀|, |q̇₁|)
   * with the end-of-step joint speed q̇₁ = q̇₀ + (response of the joint row to ALL applied impulses —
   * motors, gears, drives, gravity — through the pin-constrained mobility) + last step's unexplained
   * Δq̇ (contacts, other constraints). Gear-transmitted torque from other motors is thus included. The
   * free-joint estimate (own torque on the joint's own effective inertia + last step's residual) is
   * also taken into account; the larger prediction wins.
   */
  private actuate(scale: number): number {
    const nb = this.bodies.length;
    this.ix.set(this.snx.subarray(0, nb)); this.iy.set(this.sny.subarray(0, nb)); this.ia.set(this.sna.subarray(0, nb));
    const motors = this.motorsById;
    for (const ji of motors) {
      const j = this.joints[ji], mo = j.motor!;
      if (mo.tau !== 0) this.applyJointEffort(j, mo.tau * scale);
    }
    if (this.gears.length) this.solveGears();
    let p = 0;
    for (let mi = 0; mi < motors.length; mi++) {
      const j = this.joints[motors[mi]], mo = j.motor!;
      if (mo.tau === 0) continue;
      const tau = mo.tau * scale;
      const qd1 = j.qd + mo.resid + this.rowResponse(this.motGp, mi * 12, this.motSlot, mi * 4);
      const qdFree = j.qd + mo.residFree + tau * this.dt * mo.inv; // the joint alone, as if nothing else acted
      p += Math.abs(tau) * Math.max(Math.abs(j.qd), Math.abs(qd1), Math.abs(qdFree));
    }
    return p;
  }

  /** Projected joint-speed row of every motor joint (revolute: ω_b − ω_a off its pin rows; prismatic: axis speed off its slider rows). */
  private prepareMotorRows(): void {
    this.motorRowsReady = true;
    const motors = this.motorsById, nm = motors.length;
    if (this.motG.length < nm * 12) { this.motG = new Float64Array(nm * 12); this.motGp = new Float64Array(nm * 12); this.motSlot = new Int32Array(nm * 4); }
    const G = this.motG, Gp = this.motGp, slot = this.motSlot, rows = this.gearRows, P = this.vecA;
    for (let mi = 0; mi < nm; mi++) {
      const j = this.joints[motors[mi]];
      const o = mi * 12, so = mi * 4;
      for (let i = 0; i < 12; i++) { G[o + i] = 0; Gp[o + i] = 0; }
      for (let s = 0; s < 4; s++) slot[so + s] = -1;
      if (j.broken || j.internal || (j.kind !== 'revolute' && j.kind !== 'prismatic')) continue;
      let n = 0;
      const slotOf = (b: number): number => {
        for (let s = 0; s < n; s++) if (slot[so + s] === b) return s;
        slot[so + n] = b; return n++;
      };
      rows.fill(0);
      if (j.kind === 'revolute') {
        this.anchorWorld(j.a, j.ax, j.ay, P);
        for (const [e, sg] of [[j.a, -1], [j.b, 1]] as const) {
          if (!this.isDyn(e)) continue;
          const b = this.car[e], s = slotOf(b);
          G[o + s * 3 + 2] = sg;
          rows[s * 3] = sg; rows[s * 3 + 2] = -sg * (P.y - this.dcy[b]);
          rows[12 + s * 3 + 1] = sg; rows[12 + s * 3 + 2] = sg * (P.x - this.dcx[b]);
        }
      } else {
        this.anchorWorld(j.b, j.bx, j.by, P);
        const ang = this.angleOf(j.a), c = Math.cos(ang), sn = Math.sin(ang);
        const nx = c * j.axisX - sn * j.axisY, ny = sn * j.axisX + c * j.axisY, tx = -ny, ty = nx;
        for (const [e, sg] of [[j.a, -1], [j.b, 1]] as const) {
          if (!this.isDyn(e)) continue;
          const b = this.car[e], s = slotOf(b), rx = P.x - this.dcx[b], ry = P.y - this.dcy[b];
          G[o + s * 3] = sg * nx; G[o + s * 3 + 1] = sg * ny; G[o + s * 3 + 2] = sg * (rx * ny - ry * nx);
          rows[s * 3] = sg * tx; rows[s * 3 + 1] = sg * ty; rows[s * 3 + 2] = sg * (rx * ty - ry * tx);
          rows[12 + s * 3 + 2] = sg;
        }
      }
      if (!n) continue;
      if (!(this.wProject(G, Gp, o, slot, so, n, rows, 2) > 0)) for (let i = 0; i < 12; i++) Gp[o + i] = 0;
    }
  }

  /** Record each motor joint's speed and the predicted response to the step's final impulses (for the next step's residual). */
  private trackMotors(): void {
    const motors = this.motorsById;
    if (!motors.length || !this.tracksPower()) return;
    if (!this.motorRowsReady) this.prepareMotorRows();
    for (let mi = 0; mi < motors.length; mi++) {
      const j = this.joints[motors[mi]], mo = j.motor!;
      mo.qd0 = j.qd; mo.tauApplied = mo.tau;
      mo.aApplied = this.rowResponse(this.motGp, mi * 12, this.motSlot, mi * 4);
    }
  }

  private applyWorldJointEfforts(t: number, scored: boolean): void {
    for (const j of this.joints) {
      if (j.source !== 'world' || j.broken || (!j.drive && !j.load)) continue;
      j.driveTau = 0; j.driveOnlyTau = 0;
      let eff = 0;
      if (j.drive && scored) {
        const d = j.drive;
        const period = d.on + d.off;
        const on = d.on <= 0 || d.off <= 0 || (t % period) < d.on;
        if (on) eff += this.servo(j, d.speed, d.maxTorque, j.driveState);
        j.driveOnlyTau = eff;
      }
      if (j.load) {
        // viscous part only (explicit, capped so it cannot reverse the joint on its own); the Coulomb part
        // is the Rapier friction motor set up in createRapierJoint (stick-slip, solved with everything else)
        if (j.load.viscous > 0) {
          const inv = this.jointInvEff(j);
          const cap = inv > 0 ? (0.9 * Math.abs(j.qd)) / (inv * this.dt) : 0;
          eff += clamp(-j.load.viscous * j.qd, -cap, cap);
        }
      }
      j.driveTau = eff;
      if (eff !== 0) this.applyJointEffort(j, eff);
      j.qStartDrive = j.q;
    }
  }

  /**
   * Gear couplings: velocity constraints C = ω_B − r·ω_A between two revolute joints, solved in JS before
   * the Rapier step as equal-and-opposite torque pairs (zero net angular impulse).
   *
   * Effective mass: the row's inverse effective mass k is computed on the small rigid system formed by the
   * (up to four) bodies of the two joints WITH both pin constraints (Schur complement, via W-orthogonal
   * projection of the gear row off the pin rows). Every other constraint or contact can only reduce the
   * true k, so the correction never overshoots. Free / light carriers shared by both joints are exact.
   *
   * Passivity: the coupling's work over the step is λ·(C₀ + C₁)/2 (C₀ at the start, C₁ predicted at the end
   * of the step including the motors' / gravity's effect and the other gears). λ is clamped to the
   * interval where this is ≤ 0, so a coupling can only remove energy (phase-drift correction included).
   */
  private applyGears(): void {
    if (!this.gears.length) return;
    if (!this.gearsPrepared) this.prepareGears();
    this.solveGears();
  }

  /** Per-step gear geometry (bodies, Jacobians, projections, k, C₀); valid until the next step. */
  private prepareGears(): void {
    const ng = this.gears.length;
    this.gearsPrepared = true;
    if (!ng) return;
    if (this.gearG.length < ng * 12) {
      this.gearG = new Float64Array(ng * 12); this.gearGp = new Float64Array(ng * 12);
      this.gearSlot = new Int32Array(ng * 4); this.gearK = new Float64Array(ng); this.gearC0 = new Float64Array(ng); this.gearCx = new Float64Array(ng);
    }
    for (let gi = 0; gi < ng; gi++) this.prepareGear(gi);
  }

  /** Gear impulses for the impulses accumulated so far this step (may be re-run after restoring them). */
  private solveGears(): void {
    const ng = this.gears.length;
    const dt = this.dt;
    const maxImp = K.GEAR_MAX_TORQUE * dt;
    for (let b = 0; b < this.bodies.length; b++) this.gdw[b] = 0;
    for (let gi = 0; gi < ng; gi++) { this.gears[gi].lam = 0; this.gearCx[gi] = this.gearK[gi] > 0 ? this.rowResponse(this.gearGp, gi * 12, this.gearSlot, gi * 4) : 0; }
    for (let pass = 0; pass < K.GEAR_PASSES; pass++) {
      for (let gi = 0; gi < ng; gi++) {
        const g = this.gears[gi];
        const k = this.gearK[gi];
        if (!(k > 0)) continue;
        const o = gi * 12, so = gi * 4;
        let cGear = 0; // velocity change of C due to gear impulses already applied this step
        for (let s = 0; s < 4; s++) { const b = this.gearSlot[so + s]; if (b >= 0) cGear += this.gearG[o + s * 3 + 2] * this.gdw[b]; }
        const C0 = this.gearC0[gi];
        const cPred = C0 + this.gearCx[gi] + cGear - k * g.lam; // predicted end-of-step C without this gear
        const A = this.joints[g.ja], B = this.joints[g.jb];
        const phi = B.q - g.ratio * A.q - g.phi0;
        const target = (-K.GEAR_PHASE_GAIN * phi) / dt;
        let lam = (-K.GEAR_GAIN * (cPred - target)) / k;
        const sPass = -(C0 + cPred) / k; // work(λ) = λ·(C0 + cPred + kλ)/2 ≤ 0  ⇔  λ between 0 and sPass
        lam = sPass >= 0 ? clamp(lam, 0, sPass) : clamp(lam, sPass, 0);
        lam = clamp(lam, -maxImp, maxImp);
        const dl = lam - g.lam;
        if (dl === 0) continue;
        g.lam = lam;
        for (let s = 0; s < 4; s++) {
          const b = this.gearSlot[so + s];
          if (b < 0) continue;
          this.ia[b] += this.gearG[o + s * 3 + 2] * dl; // (b is a carrier root: a pure torque on its body)
          this.gdw[b] += this.diI[b] * this.gearGp[o + s * 3 + 2] * dl;
        }
      }
    }
  }

  /** Per-step gear row: bodies, Jacobian G, its projection off the two pin constraints, k, C₀ and the predicted external ΔC. */
  private prepareGear(gi: number): void {
    const g = this.gears[gi];
    g.lam = 0;
    const o = gi * 12, so = gi * 4;
    const G = this.gearG, Gp = this.gearGp, slot = this.gearSlot;
    for (let i = 0; i < 12; i++) { G[o + i] = 0; Gp[o + i] = 0; }
    for (let s = 0; s < 4; s++) slot[so + s] = -1;
    this.gearK[gi] = 0; this.gearC0[gi] = 0; this.gearCx[gi] = 0;
    const A = this.joints[g.ja], B = this.joints[g.jb];
    if (A.broken || B.broken || A.locked || B.locked) return;
    const r = g.ratio;
    const ends = [B.b, 1, B.a, -1, A.b, -r, A.a, r];
    let C0 = 0, n = 0;
    const slotOf = (b: number): number => {
      for (let s = 0; s < n; s++) if (slot[so + s] === b) return s;
      slot[so + n] = b; return n++;
    };
    // slots are rigid bodies: a weld cluster shared by several joint ends is one slot
    for (let e = 0; e < 8; e += 2) {
      const b = ends[e], c = ends[e + 1];
      if (b >= 0) C0 += c * this.w[b];
      if (this.isDyn(b)) G[o + slotOf(this.car[b]) * 3 + 2] += c;
    }
    this.gearC0[gi] = C0;
    if (!n) return;
    // W-metric (W = diag(1/m, 1/m, 1/I)) Gram-Schmidt of the 4 pin rows, projected out of G.
    const rows = this.gearRows; rows.fill(0);
    let nr = 0;
    const P = this.vecA;
    for (const j of [A, B]) {
      this.anchorWorld(j.a, j.ax, j.ay, P);
      const px = P.x, py = P.y;
      const rx = nr * 12, ry = (nr + 1) * 12;
      for (const [e, sg] of [[j.a, -1], [j.b, 1]] as const) {
        if (!this.isDyn(e)) continue;
        const b = this.car[e], s = slotOf(b);
        rows[rx + s * 3] = sg; rows[rx + s * 3 + 2] = -sg * (py - this.dcy[b]);
        rows[ry + s * 3 + 1] = sg; rows[ry + s * 3 + 2] = sg * (px - this.dcx[b]);
      }
      nr += 2;
    }
    const k = this.wProject(G, Gp, o, slot, so, n, rows, nr);
    if (!(k > 0)) return; // both joints locked by the pins: the coupling cannot act
    this.gearK[gi] = k;
  }

  /**
   * W-metric (W = diag(1/m, 1/m, 1/I)) projection of the row G[o..o+3n) off the constraint rows
   * `rows[0..nr)` (modified Gram-Schmidt; dependent rows dropped). Writes Gp and returns
   * k = Gp·W·Gp (the row's inverse effective mass given those constraints), or 0 if the row is locked.
   */
  private wProject(G: Float64Array, Gp: Float64Array, o: number, slot: Int32Array, so: number, n: number, rows: Float64Array, nr: number): number {
    const wOf = (i: number): number => { const b = slot[so + ((i / 3) | 0)]; return i % 3 === 2 ? this.diI[b] : this.dim[b]; };
    const dim = n * 3;
    const dotW = (x: Float64Array, xo: number, y: Float64Array, yo: number): number => { let d = 0; for (let i = 0; i < dim; i++) d += x[xo + i] * y[yo + i] * wOf(i); return d; };
    let kept = 0;
    for (let q = 0; q < nr; q++) {
      const qo = q * 12;
      const n0 = dotW(rows, qo, rows, qo);
      for (let p = 0; p < kept; p++) {
        const po = p * 12, d = dotW(rows, qo, rows, po);
        for (let i = 0; i < dim; i++) rows[qo + i] -= d * rows[po + i];
      }
      const n1 = dotW(rows, qo, rows, qo);
      if (!(n1 > 1e-10 * n0) || !(n1 > 0)) continue; // dependent row (redundant pin): drop
      const inv = 1 / Math.sqrt(n1);
      const ko = kept * 12;
      for (let i = 0; i < dim; i++) rows[ko + i] = rows[qo + i] * inv;
      kept++;
    }
    for (let i = 0; i < dim; i++) Gp[o + i] = G[o + i];
    for (let p = 0; p < kept; p++) {
      const po = p * 12, d = dotW(Gp, o, rows, po);
      for (let i = 0; i < dim; i++) Gp[o + i] -= d * rows[po + i];
    }
    const k = dotW(Gp, o, Gp, o), k0 = dotW(G, o, G, o);
    return k > 1e-9 * k0 ? k : 0;
  }

  /**
   * Predicted change over the step of a velocity row (projected Jacobian `Gp` over the bodies in `slot`)
   * from the impulses accumulated so far this step (motors, drives, gears, environment) and gravity,
   * through the pin-constrained mobility: ΔC = Gp·W·F.
   */
  private rowResponse(Gp: Float64Array, o: number, slot: Int32Array, so: number): number {
    let cx = 0;
    const dt = this.dt;
    for (let s = 0; s < 4; s++) {
      const b = slot[so + s];
      if (b < 0) break;
      const m = this.dm[b];
      this.carrierImpulse(b);
      cx += Gp[o + s * 3] * this.dim[b] * (this.aggX + m * this.gx * dt)
        + Gp[o + s * 3 + 1] * this.dim[b] * (this.aggY + m * this.gy * dt)
        + Gp[o + s * 3 + 2] * this.diI[b] * this.aggA;
    }
    return cx;
  }

  /**
   * Net impulse of the step so far on the rigid body of carrier root `c` → aggX/aggY (linear) and aggA (angular,
   * about the carrier COM). Impulses are accumulated per PART (at the part's COM, torques about it), so per-part
   * reaction residuals stay exact; a weld cluster receives their resultant.
   */
  private carrierImpulse(c: number): void {
    const mem = this.members[c];
    if (!mem) { this.aggX = this.ix[c]; this.aggY = this.iy[c]; this.aggA = this.ia[c]; return; }
    let jx = 0, jy = 0, ja = 0;
    const X = this.dcx[c], Y = this.dcy[c];
    for (const i of mem) {
      const ix = this.ix[i], iy = this.iy[i];
      jx += ix; jy += iy; ja += this.ia[i] + (this.cx[i] - X) * iy - (this.cy[i] - Y) * ix;
    }
    this.aggX = jx; this.aggY = jy; this.aggA = ja;
  }

  /**
   * Apply the step's accumulated impulses as constant forces/torques over the step
   * (Rapier integrates user forces per solver substep, like gravity), so actuator
   * work τ·Δq and power τ·ω stay consistent.
   */
  private flushImpulses(): void {
    const v = this.vecA;
    const inv = 1 / this.dt;
    for (let b = 0; b < this.bodies.length; b++) { this.ax[b] = this.ix[b]; this.ay[b] = this.iy[b]; }
    for (let b = 0; b < this.bodies.length; b++) {
      if (!this.isDyn(b)) { this.forced[b] = 0; continue; }
      if (this.car[b] !== b) continue; // applied through its weld cluster's root
      const rb = this.bodies[b].rb!;
      this.carrierImpulse(b);
      const jx = this.aggX, jy = this.aggY, ja = this.aggA;
      const has = jx !== 0 || jy !== 0 || ja !== 0;
      if (this.forced[b] && !has) { rb.resetForces(false); rb.resetTorques(false); this.forced[b] = 0; continue; }
      if (!has) continue;
      if (this.forced[b]) { rb.resetForces(false); rb.resetTorques(false); }
      v.x = jx * inv; v.y = jy * inv;
      rb.addForce(v, true);
      rb.addTorque(ja * inv, true);
      this.forced[b] = 1;
    }
  }

  /**
   * Speculative-contact distance for this step: Rapier only generates contacts between colliders closer than the
   * prediction distance at the start of a step, so a body whose surface moves further than that in one step can
   * enter a static wall before the solver sees the contact (a 0.5 m plate swung at 3 m/s + 9 rad/s ends 6.5 cm deep).
   * The distance therefore covers the largest closing motion of any pair this step: the two largest per-body
   * surface sweeps (|v| + |ω|·r)·dt, with the step's pending impulses and gravity included, × a safety factor.
   */
  private updatePrediction(): void {
    const dt = this.dt, gdt = Math.hypot(this.gx, this.gy) * dt;
    let s1 = 0, s2 = 0;
    for (let b = 0; b < this.bodies.length; b++) {
      const r = this.bodies[b];
      if (!r.alive || r.type === 'static' || !r.rb) continue;
      if (this.car[b] !== b) continue; // a weld cluster sweeps as one body (its root)
      let v: number, w: number, br = r.br;
      if (this.members[b]) {
        this.carrierImpulse(b);
        v = Math.hypot(this.dvx[b] + this.aggX * this.dim[b], this.dvy[b] + this.aggY * this.dim[b]) + gdt;
        w = Math.abs(this.w[b] + this.aggA * this.diI[b]);
        br = this.dbr[b];
      } else if (r.type === 'dynamic') {
        v = Math.hypot(this.vx[b] + this.ix[b] * this.im[b], this.vy[b] + this.iy[b] * this.im[b]) + gdt;
        w = Math.abs(this.w[b] + this.ia[b] * this.iI[b]);
      } else { v = Math.hypot(this.vx[b], this.vy[b]); w = Math.abs(this.w[b]); }
      const sw = (v + w * br) * dt;
      if (!(sw <= s1)) { s2 = s1; s1 = sw; } else if (sw > s2) s2 = sw;
    }
    const d = clamp(K.PREDICTION_SAFETY * (s1 + s2), K.PREDICTION_MIN, K.PREDICTION_MAX);
    const d1 = finite(d) ? d : K.PREDICTION_MAX;
    if (d1 !== this.predDist) { this.predDist = d1; this.world.integrationParameters.normalizedPredictionDistance = d1; }
  }
  private predDist = -1;

  private accountMotors(scored: boolean): void {
    let p = 0;
    const dt = this.dt;
    const track = this.tracksPower();
    for (const ji of this.motorsById) {
      const j = this.joints[ji], mo = j.motor!;
      if (track) {
        const r = j.qd - mo.qd0 - mo.aApplied, rf = j.qd - mo.qd0 - mo.tauApplied * dt * mo.inv;
        mo.resid = Number.isFinite(r) ? r : 0; mo.residFree = Number.isFinite(rf) ? rf : 0;
      }
      if (mo.tau === 0 || j.broken) { mo.power = 0; continue; }
      const W = mo.tau * (j.q - mo.qStart);
      // Power is measured exactly as energy is: the mechanical work of the step at the actuator, per second
      // (so Σ power·dt = energyUsed and peakPower is the largest step-average actuator power).
      mo.power = W / dt;
      this.energyUsed += Math.abs(W);
      if (W > 0) this.workDone += W;
      p += Math.abs(mo.power);
    }
    this.power = p;
    if (scored && p > this.peakPower) this.peakPower = p;
    if (Number.isFinite(this.maxPower) || Number.isFinite(this.energyBudget)) {
      // prediction-error safety factor: jumps to the measured/predicted ratio, relaxes back towards 1
      const rho = this.pPred > 1e-9 ? p / this.pPred : 1;
      this.powerTrust = Math.min(K.POWER_TRUST_MAX, Math.max(1, rho, 1 + (this.powerTrust - 1) * K.POWER_TRUST_DECAY));
    }
    if (Number.isFinite(this.maxPower)) {
      if (p > this.maxPower) this.powerScale = Math.max(0.05, this.powerScale * (this.maxPower / p));
      else this.powerScale = Math.min(1, this.powerScale * 1.02);
    }
    if (this.energyUsed + this.preloadEnergy >= this.energyBudget - Math.max(1e-6, K.BUDGET_CUTOUT_FRAC * this.energyBudget) && !this.cutOut) {
      this.cutOut = true;
      for (const ji of this.motorsById) this.joints[ji].motor!.tau = 0;
    }
    // challenge drives: external energy input
    let dw = 0;
    for (const j of this.joints) {
      if (j.source !== 'world' || !j.driveTau) continue;
      const q0 = j.qStartDrive;
      this.eInputs += Math.abs(j.driveTau * (j.q - q0));
      if (j.driveOnlyTau && !j.broken) dw += j.driveOnlyTau * (j.q - q0);
    }
    // challenge drives (servo part, loads excluded): net mechanical work delivered into the scene
    this.drivePower = dw / dt;
    if (scored) this.driveWork += dw;
  }

  // ───────────────────────────── contacts ─────────────────────────────

  private onManifold(mf: RAPIER_NS.TempContactManifold, flipped: boolean): void {
    const n = mf.numContacts();
    if (!n) return;
    const nn = mf.normal(this.normalTmp);
    const nx = nn.x, ny = nn.y;
    let fx = 0, fy = 0, imp = 0, md = Infinity, active = false;
    if (mf.numSolverContacts() > 0) this.cb.solver = true;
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
    let stepPen = 0;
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
          const cb = this.cb; cb.fx = 0; cb.fy = 0; cb.imp = 0; cb.minDist = Infinity; cb.active = false; cb.solver = false;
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
          if (cb.solver) { const pen = this.pairPenetration(h, h2); if (pen > deepest) deepest = pen; }
        }
      }
      if (b < this.nParts) {
        if (deepest > this.maxPenetration) this.maxPenetration = deepest;
        if (deepest > stepPen) stepPen = deepest;
        let t = false; for (const o of r.touchOthers) if (o === TERRAIN) { t = true; break; }
        if (t) ground++;
      }
      const thr = clamp(0.5 * r.minDim, K.PENETRATION_MIN, K.PENETRATION_MAX);
      if (deepest > thr) this.penSteps[b]++; else this.penSteps[b] = 0;
    }
    this.groundContacts = ground;
    this.stepPenetration = stepPen;
    this.eInputs += kinWork;
  }

  private penScratch = new Float32Array(9);
  /**
   * Current penetration depth (m, ≥ 0) of two colliders from their poses after the step. The manifold distances
   * that Rapier reports (contactDist / solverContactDist) are those of the contact's creation in this Rapier build
   * and do not follow the bodies while the contact persists (a crate sinking 15 mm into a deck still reads 0), so
   * they cannot measure sustained penetration.
   */
  private pairPenetration(h1: number, h2: number): number {
    const c = (this.world.colliders as unknown as { raw: { coContactCollider(a: number, b: number, p: number): { getComponents(s: Float32Array): void; free(): void } | undefined } }).raw.coContactCollider(h1, h2, 0);
    if (!c) return 0;
    c.getComponents(this.penScratch); c.free();
    const d = this.penScratch[0];
    return d < 0 && Number.isFinite(d) ? -d : 0;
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

  /**
   * Target speed of the friction row of joint j: 0 while slipping; while stuck, a gentle return towards the
   * stick anchor, −FRICTION_RETURN·(q − fz)/dt (|q − fz| ≤ FRICTION_SLIP), which cancels the solver's slow
   * creep under a sustained load. The anchor is tracked in JS in our own (unwrapped) joint coordinate.
   */
  private setFrictionTarget(j: JointRec): void {
    const f = j.fric ?? j.handle;
    if (!f) return;
    const vt = j.fslip ? 0 : (-K.FRICTION_RETURN * (j.q - j.fz)) / this.dt;
    if (vt === j.fvt) return;
    j.fvt = vt;
    const raw = this.world.impulseJoints.raw, R = this.R;
    const ax = (j.kind === 'revolute' ? R.JointAxis.AngX : R.JointAxis.LinX) as unknown as Parameters<typeof raw.jointConfigureMotorVelocity>[1];
    raw.jointConfigureMotorVelocity(f.handle, ax, vt, K.JOINT_FRICTION_DAMPING);
  }

  /**
   * Stick anchors of the Coulomb friction rows (joint coordinate, tracked in JS). The row holds the joint at
   * its anchor (target speed −FRICTION_RETURN·(q − fz)/dt, which undoes the slow creep that Rapier's position
   * stabilisation of the joint's other rows leaves behind under a sustained load) unless the joint slips:
   * - it ends a step further than FRICTION_SLIP from the anchor → slip; the anchor jumps to it;
   * - after a slip, while it keeps coasting in the slip direction and decelerating, the anchor keeps
   *   following it, so it is held where it actually stops (no pull-back towards an earlier point).
   * While slipping the target speed is 0: the row only opposes the motion (kinetic friction ≤ coulomb).
   */
  private updateFrictionAnchors(): void {
    for (const j of this.joints) {
      if (!j.load || !(j.load.coulomb > 0) || j.broken || (j.kind !== 'revolute' && j.kind !== 'prismatic')) continue;
      if (!j.fric && !j.handle) continue;
      const off = j.q - j.fz;
      if (Math.abs(off) > K.FRICTION_SLIP) {
        j.fslip = true; j.fdir = Math.sign(j.qd) || Math.sign(off);
      } else if (j.fdir !== 0 && j.qd * j.fdir >= 0 && Math.abs(j.qd) < Math.abs(j.fqd)) {
        j.fslip = true; // still coasting to a stop after the slip
      } else {
        j.fslip = false; j.fdir = 0;
      }
      if (j.fslip) j.fz = j.q;
      j.fqd = j.qd;
      this.setFrictionTarget(j);
    }
  }

  /** Remove a record's Rapier joint(s) (main joint and friction joint) from the world. */
  private dropRapierJoint(j: JointRec): void {
    if (j.handle) { try { this.world.removeImpulseJoint(j.handle, true); } catch { /* gone */ } }
    if (j.fric) { try { this.world.removeImpulseJoint(j.fric, true); } catch { /* gone */ } }
    j.handle = null; j.fric = null;
  }

  private breakJoint(ji: number): void {
    const j = this.joints[ji];
    if (j.broken) return;
    j.broken = true;
    this.dropRapierJoint(j);
    this.removeRodLink(j);
    if (j.group >= 0) this.relock(j.group);
    if (j.motor) j.motor.tau = 0;
    j.driveTau = 0;
    if (j.source === 'machine') this.brokenJoints++;
    if (j.internal && j.kind === 'weld') this.splitCarrier(this.car[j.a]);
    this.refreshContactFilter();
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
      // True contact impulse of the step: the object's net momentum change minus gravity and the applied
      // (event / wind) impulses. Unlike the sum of the solver's per-contact normal impulses this does not
      // count penetration-recovery bias impulses or opposing contacts at heightfield kinks twice.
      const m = this.m[b];
      const jx = m * (this.vx[b] - this.pvx[b]) - m * this.gx * dt - this.ax[b];
      const jy = m * (this.vy[b] - this.pvy[b]) - m * this.gy * dt - this.ay[b];
      if (this.stepIndex > 1 && !this.skipCheck[b] && Math.hypot(jx, jy) > r.fragile.maxImpulse) r.broken = true;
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
      if (this.skipCheck[b] || this.skipCheck[this.car[b]] || this.stepIndex < 2) continue;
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
    if (this.eSteps >= K.ENERGY_STEPS || excess > 5 * tol) { this.flag('energy-gain'); return; }
    this.windowedEnergyCheck(excess);
  }

  /**
   * Windowed energy check (D5). `excess` = E − (E0 + all accounted inputs) is the unexplained energy since
   * the start; it may only decrease (dissipation) up to numerical noise. The global check above compares
   * it with 0, so energy dissipated earlier would be credit for a later non-physical injection. Here the
   * increase of `excess` over its minimum within the last ENERGY_WINDOW seconds is held to the same
   * relative tolerance, scaled by the energy at that minimum and the inputs since.
   */
  private windowedEnergyCheck(excess: number): void {
    const inputs = this.energyUsed + this.eInputs;
    // 1) running MAX of excess over the last ENERGY_DIP_TIME: a shorter dip (an impact that kills velocities
    //    for a few steps before the contact solver hands part of it back) is not a baseline.
    const rc = this.rStep.length;
    while (this.rLen > 0) {
      const last = (this.rHead + this.rLen - 1) % rc;
      if (this.rExcess[last] <= excess) this.rLen--; else break;
    }
    let at = (this.rHead + this.rLen) % rc;
    this.rStep[at] = this.stepIndex; this.rExcess[at] = excess; this.rInputs[at] = inputs; this.rKe[at] = this.lastKE;
    this.rLen++;
    while (this.rLen > 1 && this.rStep[this.rHead] <= this.stepIndex - this.dipSteps) { this.rHead = (this.rHead + 1) % rc; this.rLen--; }
    const r = this.rHead, base = this.rExcess[r], baseInputs = this.rInputs[r], baseKe = this.rKe[r];
    // 2) running MIN of that over the last ENERGY_WINDOW s (monotone deque over a ring buffer)
    const cap = this.wStep.length;
    while (this.wLen > 0) {
      const last = (this.wHead + this.wLen - 1) % cap;
      if (this.wExcess[last] >= base) this.wLen--; else break;
    }
    at = (this.wHead + this.wLen) % cap;
    this.wStep[at] = this.stepIndex; this.wExcess[at] = base; this.wInputs[at] = baseInputs; this.wKe[at] = baseKe;
    this.wLen++;
    while (this.wLen > 1 && this.wStep[this.wHead] <= this.stepIndex - this.wWindow) { this.wHead = (this.wHead + 1) % cap; this.wLen--; }
    const h = this.wHead;
    const gain = excess - this.wExcess[h];
    const tol = K.ENERGY_REL_TOL * (this.eScaleBase + this.wKe[h] + Math.max(0, inputs - this.wInputs[h])) + K.ENERGY_ABS_TOL;
    if (gain > tol) this.wSteps++; else this.wSteps = 0;
    if (this.wSteps >= K.ENERGY_STEPS || gain > 5 * tol) this.flag('energy-gain');
  }


  /** Mechanical energy of all dynamic bodies (KE + PE relative to start) plus all stored spring energy. */
  private totalEnergy(): number {
    let ke = 0, pe = 0;
    const gx = this.gx, gy = this.gy;
    for (let b = 0; b < this.bodies.length; b++) {
      if (!this.isDyn(b)) continue;
      const m = this.m[b];
      ke += 0.5 * m * (this.vx[b] * this.vx[b] + this.vy[b] * this.vy[b]) + 0.5 * this.I[b] * this.w[b] * this.w[b];
      pe -= m * (gx * (this.cx[b] - this.c0x[b]) + gy * (this.cy[b] - this.c0y[b]));
    }
    let el = 0;
    for (const j of this.joints) if (!j.broken) el += this.jointElastic(j);
    this.lastKE = ke;
    return ke + pe + el;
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
          ...(o.sensor === true || o.collidesWithMachine === false ? { passThrough: true } : {}),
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
    else if (kind === 'part') {
      // part:<id>, or part:#<k> = the k-th part of the genome (challenges cannot know part ids)
      const k = /^#\d{1,6}$/.test(id) ? Number(id.slice(1)) : -1;
      if (k >= 0) { for (let b = 0; b < this.nParts; b++) if (this.bodies[b].partIndex === k) bodies.push(b); }
      else { const b = this.partIndex.get(id); if (b !== undefined) bodies.push(b); }
    }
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
      case 'driveWork': return this.driveWork;
      case 'drivePower': return this.drivePower;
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
