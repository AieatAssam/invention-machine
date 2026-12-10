/**
 * CHALLENGE SPECIFICATION — format version 1.
 *
 * A challenge is pure, declarative JSON: world, objects, build rules,
 * objectives. It never contains code. Objectives are written in the safe
 * expression language (see `Expr`, implemented in src/challenge/).
 * The published JSON Schema lives at public/schema/challenge.schema.json.
 */
import type { ControllerKind, Genome, JointKind, PartKind, Pose, Vec2 } from './genome';

export const CHALLENGE_FORMAT_VERSION = 1 as const;

export type ChallengeCategory =
  | 'locomotion' | 'handling' | 'transmission' | 'civil' | 'energy'
  | 'dexterity' | 'robotics' | 'automation' | 'precision' | 'experimental';
export const CHALLENGE_CATEGORIES: readonly ChallengeCategory[] = [
  'locomotion', 'handling', 'transmission', 'civil', 'energy',
  'dexterity', 'robotics', 'automation', 'precision', 'experimental',
];

export interface MaterialSpec { friction: number; restitution: number; /** kg/m² */ density: number; color?: string }

/** Collision shapes, in the owning body's local frame. */
export type ShapeSpec =
  | { type: 'box'; width: number; height: number; offset?: Pose }
  | { type: 'circle'; radius: number; offset?: Vec2 }
  /** Convex polygon (≤ 12 vertices, CCW). */
  | { type: 'polygon'; vertices: Vec2[] }
  /** Open chain of segments — static terrain only. */
  | { type: 'polyline'; points: Vec2[] }
  /** Evenly spaced height samples starting at local x=0 — static terrain only. */
  | { type: 'heightfield'; heights: number[]; spacing: number };

/** Immovable scenery. */
export interface TerrainSpec {
  id: string;
  shape: ShapeSpec;
  pose?: Pose;
  material: string;
  label?: string;
}

/** Scripted motion for kinematic objects (moving platforms, conveyors, shakers). */
export type MotionSpec =
  /** pose(t) = pose0 + amplitude·sin(2π·frequency·t + phase) along `axis`. */
  | { type: 'oscillate'; axis: Vec2; amplitude: number; frequency: number; phase?: number }
  /** Constant linear velocity (optionally wrapping back after `wrapDistance`). */
  | { type: 'linear'; velocity: Vec2; wrapDistance?: number }
  /** Constant angular velocity about the body origin (rad/s). */
  | { type: 'rotate'; angularVelocity: number }
  /** Piecewise-linear waypoints, visited at `speed` m/s; loops when `loop`. */
  | { type: 'path'; points: Vec2[]; speed: number; loop?: boolean };

/** A body the challenge places in the world (cargo, door, platform, ball…). */
export interface ObjectSpec {
  id: string;
  label?: string;
  body: 'dynamic' | 'kinematic' | 'static';
  shapes: ShapeSpec[];
  pose: Pose;
  material: string;
  /** Overrides material density: total mass in kg (dynamic only). */
  mass?: number;
  motion?: MotionSpec;
  /** Initial velocity for dynamic bodies. */
  velocity?: { x: number; y: number; angular?: number };
  /** Free-form tags used by objectives, e.g. "cargo", "small", "heavy". Expressions can aggregate over a tag. */
  tags?: string[];
  /** Fragile cargo: object is flagged "broken" once its acceleration exceeds maxAcceleration (m/s²) or an impact impulse exceeds maxImpulse (N·s). */
  fragile?: { maxAcceleration?: number; maxImpulse?: number };
  /** If true the shape is a trigger volume only (no collision response). */
  sensor?: boolean;
  /** Collision filter: false → does not collide with the machine. Default true. */
  collidesWithMachine?: boolean;
  color?: string;
}

/** Joints the challenge itself defines between its objects / the ground (doors, sliders, input shafts…). */
export interface WorldJointSpec {
  id: string;
  kind: JointKind;
  /** Object id, or 'ground'. */
  a: string;
  b: string;
  anchorA: Vec2;
  anchorB: Vec2;
  axis?: Vec2;
  limits?: [number, number];
  stiffness?: number; damping?: number; rest?: number;
  length?: number; rope?: boolean;
  /** Challenge-driven input: constant target speed with bounded torque (e.g. an input shaft the invention must use). */
  drive?: { speed: number; maxTorque: number; /** optional on/off duty cycle in seconds */ onTime?: number; offTime?: number };
  /** Passive resistance torque/force (a load to work against): torque = -coefficient·ω - coulomb·sign(ω). */
  load?: { viscous?: number; coulomb?: number };
  breakForce?: number;
}

/** Named area for start/target/forbidden zones and for objective queries. */
export interface RegionSpec {
  id: string;
  label?: string;
  role: 'start' | 'target' | 'forbidden' | 'checkpoint' | 'info';
  shape: { type: 'box'; width: number; height: number } | { type: 'circle'; radius: number };
  pose: Pose;
  /** If set, the region rides along with this object (pose becomes object-local). */
  attachedTo?: string;
}

/** A validated attachment point the invention may joint onto (see BodyRef.mount). */
export interface MountSpec {
  id: string;
  label?: string;
  /** 'ground' (world-fixed) or an object id. */
  on: string;
  /** World coordinates for ground mounts; object-local for object mounts. */
  position: Vec2;
  allowedJoints?: JointKind[];
  /** Max number of genome joints that may use this mount (default 2). */
  capacity?: number;
}

export interface BuildSpec {
  /** Where the machine build frame's origin is placed in the world. */
  spawn: Pose;
  /** Construction boundary in WORLD coordinates: every part must start inside. */
  envelope: { min: Vec2; max: Vec2 };
  allowedParts: PartKind[];
  allowedJoints: JointKind[];
  allowedControllers: ControllerKind[];
  allowMotors: boolean;
  allowSensors: boolean;
  allowGears: boolean;
  limits: {
    maxParts: number;
    maxJoints: number;
    /** kg */
    maxMass: number;
    minMass?: number;
    maxMotors: number;
    /** N·m (N for prismatic). */
    maxMotorTorque: number;
    /** rad/s (m/s for prismatic). */
    maxMotorSpeed: number;
    /** Instantaneous total actuator power cap, W. Motors are throttled to respect it. */
    maxPower?: number;
    /** Total actuator energy budget, J. Motors cut out when exhausted. */
    energyBudget?: number;
    maxSprings?: number;
    maxSpringStiffness?: number;
    /** Springs may be pre-loaded (restLength ≠ built length) only if true. Stored energy counts against energyBudget. */
    allowPreload?: boolean;
    /** Total material area budget, m². */
    maxMaterialArea?: number;
  };
}

/** Scheduled perturbations & world changes (disturbances, actuator loss, damage, terrain change). */
export type EventSpec =
  | { at: number; type: 'impulse'; target: string; impulse: Vec2; /** random direction jitter (rad) drawn from the evaluation seed */ jitter?: number }
  | { at: number; type: 'force'; target: string; force: Vec2; duration: number }
  | { at: number; type: 'disableMotor'; /** index into the machine's motors sorted by joint id, or 'random' */ motor: number | 'random' }
  | { at: number; type: 'breakJoint'; joint: number | 'random' }
  | { at: number; type: 'setGravity'; gravity: Vec2 }
  | { at: number; type: 'setWind'; wind: Vec2 }
  | { at: number; type: 'removeObject'; object: string }
  | { at: number; type: 'releaseObject'; object: string } // static → dynamic
  | { at: number; type: 'setMotion'; object: string; motion: MotionSpec | null };

/** Randomised environmental variation, resolved deterministically from (challenge, seed, variationIndex). */
export interface VariationSpec {
  /** Path into the spec, dot/bracket form, e.g. "objects[0].pose.x", "world.gravity.y", "materials.ice.friction". */
  path: string;
  distribution:
    | { type: 'uniform'; min: number; max: number }
    | { type: 'normal'; mean: number; sd: number; min?: number; max?: number }
    | { type: 'choice'; values: number[] };
  /** Additive offset instead of replacement. */
  relative?: boolean;
}

/**
 * Safe declarative expression. A number, a boolean, or an operator node.
 * The full operator set, strict typing, limits (depth/size) and semantics are
 * defined and documented by src/challenge/expr (docs/CHALLENGE_FORMAT.md).
 * Never evaluated with eval/Function.
 */
export type Expr = number | boolean | ExprNode;
export interface ExprNode { op: string; args?: Expr[]; [key: string]: unknown }

export interface ObjectiveSpec {
  id: string;
  label: string;
  expr: Expr;
  goal: 'maximize' | 'minimize';
  weight: number;
  unit?: string;
  /** Value range mapped to [0,1] before weighting (clamped). worst → 0, best → 1. */
  normalize: { worst: number; best: number };
}

export interface ChallengeSpec {
  formatVersion: typeof CHALLENGE_FORMAT_VERSION;
  id: string;
  title: string;
  /** One sentence. */
  summary: string;
  /** Full brief: what must be achieved, what is constrained, how it is scored. */
  description: string;
  category: ChallengeCategory;
  tags: string[];
  /** 1 (introductory) .. 5 (research-grade). */
  difficulty: number;
  author?: string;
  license?: string;
  visual: {
    /** Human description of the scene. */
    description: string;
    camera?: { center: Vec2; width: number };
    accent?: string;
  };
  world: {
    bounds: { min: Vec2; max: Vec2 };
    gravity: Vec2;
    /** Linear velocity damping applied to all dynamic bodies (1/s). */
    airDrag?: number;
    wind?: Vec2;
  };
  materials: Record<string, MaterialSpec>;
  terrain: TerrainSpec[];
  objects: ObjectSpec[];
  joints: WorldJointSpec[];
  regions: RegionSpec[];
  mounts: MountSpec[];
  build: BuildSpec;
  simulation: {
    /** Seconds of scored simulation. ≤ 60. */
    duration: number;
    /** Fixed timestep, s. Allowed: 1/60, 1/120, 1/240. */
    timestep: number;
    /** Unscored seconds at the start with motors off, letting the build settle. */
    settleTime: number;
  };
  events: EventSpec[];
  variations: { count: number; params: VariationSpec[] };
  /** Named measurements shown in the UI and exported to CSV. */
  metrics: Record<string, { label: string; unit?: string; expr: Expr }>;
  objectives: ObjectiveSpec[];
  /** Boolean expression: is the challenge solved? */
  success: Expr;
  /** Subtracted from fitness: weight × max(0, expr). */
  penalties: { id: string; label: string; expr: Expr; weight: number }[];
  /** If `when` is ever true the candidate is disqualified (fitness = DISQUALIFIED_FITNESS). */
  disqualify: { id: string; label: string; when: Expr }[];
  difficultyLevels?: { id: string; label: string; /** RFC 7386 JSON merge patch applied to this spec */ patch: Record<string, unknown> }[];
  reference?: { notes?: string; genomes?: Genome[]; baselineFitness?: number; targetFitness?: number };
}

export const DISQUALIFIED_FITNESS = -1e6;

/** Portable bundle of challenges. */
export interface ChallengePack {
  packFormatVersion: 1;
  id: string;
  title: string;
  description?: string;
  author?: string;
  challenges: ChallengeSpec[];
}

/** Resource limits enforced on every imported challenge. */
export const CHALLENGE_LIMITS = {
  maxJsonBytes: 512 * 1024,
  maxTerrain: 200,
  maxObjects: 120,
  maxJoints: 120,
  maxRegions: 40,
  maxMounts: 40,
  maxShapesPerObject: 8,
  maxPolylinePoints: 400,
  maxHeightfieldSamples: 400,
  maxEvents: 40,
  maxVariationParams: 24,
  maxVariationCount: 8,
  maxObjectives: 12,
  maxMetrics: 24,
  maxExprNodes: 200,
  maxExprDepth: 16,
  /**
   * Static evaluation-cost budget, summed over ALL expressions of a challenge
   * (1 cost unit ≈ 0.01 µs of evaluation; model in src/challenge/expr/cost.ts).
   * Keeps expression evaluation at ≈ 0.2 ms per physics step in the worst case.
   */
  maxExprCost: 18000,
  maxDuration: 60,
  maxWorldExtent: 400,
  maxStringLength: 4000,
  maxPackChallenges: 300,
} as const;
