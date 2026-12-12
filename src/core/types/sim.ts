/**
 * SIMULATION CONTRACTS — the seam between physics (src/physics), objective
 * evaluation (src/challenge), the evaluation runtime (src/runtime) and
 * rendering (src/viz).
 */
import type { ChallengeSpec } from './challenge';
import type { Genome, JointKind, PartKind, Vec2 } from './genome';
import type { ShapeSpec } from './challenge';

/** Reference to something measurable in the world, used by the expression language:
 *  - 'machine'            → the invention as a whole (centre of mass, total mass…)
 *  - 'object:<id>'        → a challenge object
 *  - 'tag:<tag>'          → all challenge objects carrying the tag (aggregates)
 *  - 'region:<id>'        → a region (its centre)
 *  - 'joint:<id>'         → a challenge (world) joint
 *  - 'mount:<id>'         → a mount point
 */
export type EntityRef = string;

export interface Kinematics { x: number; y: number; angle: number; vx: number; vy: number; omega: number }

/**
 * Read-only measurement API implemented by the physics simulation and consumed
 * by the objective interpreter each step. All values SI. Unknown refs return
 * null / 0 / false (never throw) — validation catches bad refs up front.
 */
export interface WorldProbe {
  /** Scored time in seconds (0 at end of settle phase; negative during settle). */
  readonly time: number;
  readonly dt: number;
  /** Ids of objects carrying a tag. */
  objectsWithTag(tag: string): string[];
  /** Kinematics of an object, mount, region centre, or the machine's centre of mass. */
  kinematics(ref: EntityRef): Kinematics | null;
  mass(ref: EntityRef): number;
  /** Axis-aligned bounds of the machine or an object: [minX, minY, maxX, maxY]. */
  bounds(ref: EntityRef): [number, number, number, number] | null;
  /** True when the entity's centre (machine: COM) is inside the region. */
  inRegion(ref: EntityRef, regionId: string): boolean;
  /** Fraction (0..1) of the machine's parts (or 0/1 for an object) whose centre is inside the region. */
  fractionInRegion(ref: EntityRef, regionId: string): number;
  /** Is a touching b? Either may be 'machine', 'object:…', 'tag:…', or 'terrain'. */
  touching(a: EntityRef, b: EntityRef): boolean;
  /** Sum of normal contact force magnitudes between a and b this step (N). */
  contactForce(a: EntityRef, b: EntityRef): number;
  /** Coordinate of a world joint: angle (rad, unwrapped/cumulative) or slide (m). */
  jointPosition(jointId: string): number;
  jointSpeed(jointId: string): number;
  /** Has a fragile object exceeded its limits? */
  broken(objectRef: EntityRef): boolean;
  /** Machine-level scalar measurements. See MachineMeasure. */
  measure(name: MachineMeasure): number;
}

export type MachineMeasure =
  | 'mass' | 'partCount' | 'jointCount' | 'motorCount' | 'springCount' | 'materialArea' | 'complexity'
  /** Cumulative electrical-equivalent actuator energy: Σ |τ·ω|·dt (J). */
  | 'energyUsed'
  /** Cumulative positive mechanical work done by actuators (J). */
  | 'workDone'
  | 'power'            // instantaneous actuator power (W)
  | 'peakPower'
  | 'kineticEnergy' | 'potentialEnergy'
  | 'elasticEnergy'    // stored in machine springs
  | 'maxSpeed'         // fastest part speed so far (m/s)
  | 'maxAcceleration'  // largest COM acceleration so far (m/s²)
  | 'comX' | 'comY' | 'comVx' | 'comVy'
  | 'minX' | 'maxX' | 'minY' | 'maxY'      // machine extents
  | 'uprightness'      // cos of the main body's tilt relative to its built orientation
  | 'brokenJoints'
  | 'activeMotors'
  | 'peakJointForce'   // largest joint reaction force so far (N)
  | 'groundContacts'   // number of machine parts touching terrain
  | 'maxPenetration'   // deepest interpenetration seen (m)
  /** Cumulative net mechanical work done by challenge world-joint drives in scored time (J; loads excluded). */
  | 'driveWork'
  /** Current mechanical power of challenge world-joint drives (W; negative when the machine back-drives them). */
  | 'drivePower';

/** Consumes the probe each step and produces the final score. Implemented in src/challenge. */
export interface ObjectiveTracker {
  /** Called once per fixed step during the scored phase (after stepping). May return a disqualification id to stop early. */
  onStep(probe: WorldProbe): string | null;
  /** Called once at the end. */
  finalize(probe: WorldProbe): ScoreBreakdown;
}

export interface ScoreBreakdown {
  /** Scalar fitness, higher is better: Σ weight×normalised objective − penalties. DISQUALIFIED_FITNESS when disqualified. */
  fitness: number;
  /** Raw objective values by id. */
  objectives: Record<string, number>;
  /** Normalised (0..1, 1 = best) objective values by id — used for Pareto optimisation. */
  normalized: Record<string, number>;
  metrics: Record<string, number>;
  penalties: Record<string, number>;
  success: boolean;
  disqualified: { id: string; label: string } | null;
  /** (src/challenge, optional) Number of NaN/±Infinity intermediate values replaced by 0 while evaluating expressions. >0 hints at a degenerate measurement. */
  nonFiniteValues?: number;
  /**
   * (src/challenge, optional) Status of each top-level term of the success test, in the order of
   * `splitSuccessTerms(spec.success).terms`, judged at the final step. Informational: fitness, success and
   * disqualification never depend on it. Robust results carry the worst variation's conditions.
   */
  conditions?: SuccessCondition[];
  /**
   * (src/challenge, optional) The hold-for requirement of a success test wrapped in heldFor: the longest continuous
   * time (s) all of its terms were true together, against the required time. Absent when the test has no hold.
   */
  hold?: SuccessHold;
}

/**
 * Status of one top-level term of the success test (see ScoreBreakdown.conditions). `met` is the term's OWN truth
 * at the final step of the scored run (not the hold-for test, which is reported separately in ScoreBreakdown.hold).
 */
export interface SuccessCondition {
  /** The term is true at the final step of the scored run. */
  met: boolean;
  /** Measured left-hand value of a comparison term at the final step (finite numbers only). */
  value?: number;
  /** Fraction (0..1) of the scored steps in which the term was true. */
  fraction?: number;
  /** Only for a term that is itself a heldFor: the longest continuous time (s) its own argument was true. */
  heldFor?: number;
}

/** The hold-for requirement of a success test (see ScoreBreakdown.hold). */
export interface SuccessHold {
  /** Required continuous time (s). */
  seconds: number;
  /** Longest continuous time (s) all terms of the test were true together. */
  heldFor: number;
  /** heldFor reached seconds: the test's hold requirement is satisfied. */
  met: boolean;
}

/** Why the physics integrity monitor rejected a candidate. */
export type IntegrityFlag =
  | 'nan' | 'explosion' | 'energy-gain' | 'penetration' | 'teleport' | 'out-of-bounds'
  | 'joint-violation' | 'overspeed' | 'invalid-genome' | 'timeout';

// ───────────────────────────── rendering / replay ─────────────────────────────

export interface SceneBody {
  /** Index into frame transform arrays. */
  index: number;
  id: string;
  /** Optional render hint: gear tooth count. */
  teeth?: number;
  source: 'machine' | 'object' | 'terrain';
  /** For machine parts. */
  partKind?: PartKind;
  shapes: ShapeSpec[];
  layer: number;
  color?: string;
  material?: string;
  dynamic: boolean;
  mass: number;
  label?: string;
  /**
   * Optional render hint (objects): machine parts pass through this body (a sensor, or
   * `collidesWithMachine: false`, e.g. scenery "behind the working plane"). Renderers draw it as
   * background, not as a solid in the machine's planes.
   */
  passThrough?: boolean;
}
export interface SceneJoint {
  index: number;
  id: string;
  source: 'machine' | 'world';
  kind: JointKind;
  /** Body indices; -1 = ground. */
  bodyA: number; bodyB: number;
  anchorA: Vec2; anchorB: Vec2;
  motorised: boolean;
  idealised: boolean;
  /** Optional render hints (emit when known). Prismatic slide axis, unit vector in body A's local frame. */
  axis?: Vec2;
  /** Prismatic travel limits (m) / revolute limits (rad). */
  limits?: [number, number];
  /** Spring rest length / distance-joint length (m). */
  restLength?: number;
  rope?: boolean;
  /** Motor torque/force limit after clamping — normalises power glow. */
  maxTorque?: number;
}
export interface SceneDescription {
  challengeId: string;
  genomeId: string | null;
  bodies: SceneBody[];
  joints: SceneJoint[];
  gears: { jointA: number; jointB: number; ratio: number }[];
  regions: ChallengeSpec['regions'];
  mounts: { id: string; x: number; y: number }[];
  bounds: { min: Vec2; max: Vec2 };
  dt: number;
}

/**
 * One rendered instant. Typed arrays so frames can be transferred from workers.
 *  transforms: [x, y, angle] × bodies
 *  velocities: [vx, vy, omega] × bodies
 *  jointState: [reactionForce (N), motorTorque (N·m|N), motorPower (W), broken(0|1)] × joints
 *  contacts:   [x, y, nx, ny, normalForce] × n  (machine contacts only, capped at 64)
 *  energy:     [kinetic, potential, elastic, actuatorEnergyUsed, actuatorPower]
 */
export interface Frame {
  time: number;
  transforms: Float32Array;
  velocities: Float32Array;
  jointState: Float32Array;
  contacts: Float32Array;
  energy: Float32Array;
  /** Controller outputs / sensor readings for the inspector (may be empty). */
  signals?: Float32Array;
}

/** Compact recording: transforms only by default, sampled every `stride` steps. */
export interface Replay {
  replayFormatVersion: 1;
  scene: SceneDescription;
  /** Seconds between recorded frames. */
  frameDt: number;
  frameCount: number;
  /** frameCount × bodies × 3 */
  transforms: Float32Array;
  /** frameCount × 5 (see Frame.energy) */
  energy: Float32Array;
  /** Optional: frameCount × joints × 4 */
  jointState?: Float32Array;
  seed: number;
  variationIndex: number;
}

// ───────────────────────────── evaluation ─────────────────────────────

export interface PhysicalSummary {
  mass: number;
  partCount: number;
  jointCount: number;
  motorCount: number;
  complexity: number;
  /** J */
  energyUsed: number;
  workDone: number;
  peakPower: number;
  /** Net displacement of the machine COM over the scored phase (m). */
  displacement: Vec2;
  maxSpeed: number;
  maxPenetration: number;
  peakJointForce: number;
  /** Useful-work / energy-used where the challenge defines it; otherwise NaN-free 0. */
  efficiency: number;
  brokenJoints: number;
}

export interface EvalOptions {
  /** Evaluation seed: drives variation sampling and event jitter. */
  seed: number;
  /** Which of the challenge's variations to run: an index, or 'all' to average over variations.count (robust evaluation). Default 0 = nominal (no variation applied). */
  variation?: number | 'all';
  /** Record a replay (only honoured for a single variation). */
  record?: boolean;
  /** Record every Nth step (default: ~30 fps). */
  recordStride?: number;
  /** Difficulty level id to apply. */
  difficulty?: string;
  /** Abort if wall time exceeds this (ms). */
  maxWallMs?: number;
  /**
   * (optional, added 2026-12-12) For a single variation index: validate the genome against the NOMINAL variation's
   * context, exactly as `variation: 'all'` does, instead of the run variation's. Staged robust evaluation runs the
   * variations one by one and needs this to reproduce the 'all' result. Default false.
   */
  validateNominal?: boolean;
}

export interface EvalResult {
  genomeId: string;
  challengeId: string;
  /** false when the genome failed validation or the integrity monitor tripped. */
  valid: boolean;
  integrity: IntegrityFlag[];
  score: ScoreBreakdown;
  /** Convenience copy of score.fitness (mean over variations when variation='all'). */
  fitness: number;
  /** Worst-case fitness across variations (== fitness for a single variation). */
  fitnessWorst: number;
  physical: PhysicalSummary;
  /**
   * Behaviour descriptor for novelty search / MAP-Elites: fixed length
   * BEHAVIOR_DIMS, each component in [0,1]. Computed by the physics module from
   * the trajectory (final COM x/y normalised to world bounds, mean height,
   * path length, mean rotation rate, ground-contact duty, energy, mass…).
   */
  behavior: number[];
  simSteps: number;
  simTime: number;
  wallMs: number;
  replay?: Replay;
}

export const BEHAVIOR_DIMS = 8;
export const BEHAVIOR_LABELS: readonly string[] = [
  'final x', 'final y', 'mean height', 'path length', 'spin', 'ground contact', 'energy use', 'mass',
];

/**
 * A steppable live simulation (used for the main viewport, slow motion, step, and by evaluate()).
 * Created by src/physics `createSimulation`.
 */
export interface Simulation {
  readonly scene: SceneDescription;
  readonly probe: WorldProbe;
  /** Scored time (s). */
  readonly time: number;
  readonly done: boolean;
  readonly integrity: IntegrityFlag[];
  /** Advance one fixed timestep. Returns false once finished or invalidated. */
  step(): boolean;
  /** Capture the current state for rendering. */
  frame(): Frame;
  physicalSummary(): PhysicalSummary;
  behavior(): number[];
  /** Live sensor & controller values for the inspector: id → value. */
  signals(): Record<string, number>;
  /** Free WASM resources. */
  dispose(): void;
}
