/**
 * MECHANICAL GENOME — format version 1.
 *
 * Conventions (shared by the whole code base):
 *  - Planar mechanics. x → right, y → up. SI units: metres, kilograms, seconds,
 *    radians, newtons, N·m, joules, watts.
 *  - Part poses are expressed in the *machine build frame*; the challenge's
 *    `build.spawn` pose places that frame in the world.
 *  - Density is areal (kg/m²): planar bodies have mass = density × area.
 *  - A genome is plain JSON. No functions, no class instances, no NaN/Infinity.
 *
 * Fidelity classes (surfaced in the UI and docs):
 *  - PHYSICAL: beam, plate, wheel, cam, weight, polygon bodies; revolute,
 *    prismatic, weld joints; contacts; motors with torque/speed limits.
 *  - IDEALISED: `gear` meshing (a kinematic velocity coupling — GearCoupling —
 *    rather than tooth contact), `spring` and `distance` joints (massless),
 *    torsional joint springs, sensors (noise-free) and controllers.
 */
export const GENOME_FORMAT_VERSION = 1 as const;

export interface Vec2 { x: number; y: number }
export interface Pose { x: number; y: number; angle: number }

export type PartKind = 'beam' | 'plate' | 'wheel' | 'gear' | 'cam' | 'weight' | 'polygon';
export const PART_KINDS: readonly PartKind[] = ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'];

interface PartBase {
  id: string;
  kind: PartKind;
  /** Pose of the part's local origin (its centroid) in the machine build frame. */
  x: number; y: number; angle: number;
  /** Areal density, kg/m². */
  density: number;
  friction: number;
  restitution: number;
  /**
   * Collision layer 0..3. Parts collide with the environment always; two
   * machine parts collide with each other only when they share a layer AND are
   * not directly connected by a joint. Lets linkages cross over like real
   * planar mechanisms built on offset planes.
   */
  layer: number;
}
/** Slender rod / beam / lever arm. Local x axis runs along its length. */
export interface BeamPart extends PartBase { kind: 'beam'; length: number; thickness: number }
/** Rectangular plate / chassis / frame panel. */
export interface PlatePart extends PartBase { kind: 'plate'; width: number; height: number }
export interface WheelPart extends PartBase { kind: 'wheel'; radius: number }
/** Idealised gear: collides as a disc of pitch `radius`; meshing is via GearCoupling. */
export interface GearPart extends PartBase { kind: 'gear'; radius: number; teeth: number }
/** Physical cam: a base circle with an eccentric lobe (collider = base circle + offset lobe circle). */
export interface CamPart extends PartBase { kind: 'cam'; baseRadius: number; lobeRadius: number; eccentricity: number }
/** Counterweight: compact dense disc. */
export interface WeightPart extends PartBase { kind: 'weight'; radius: number }
/** Convex polygon, 3..8 vertices, counter-clockwise, in local coordinates about the centroid. */
export interface PolygonPart extends PartBase { kind: 'polygon'; vertices: Vec2[] }

export type PartGene = BeamPart | PlatePart | WheelPart | GearPart | CamPart | WeightPart | PolygonPart;

export type JointKind = 'revolute' | 'prismatic' | 'weld' | 'spring' | 'distance';
export const JOINT_KINDS: readonly JointKind[] = ['revolute', 'prismatic', 'weld', 'spring', 'distance'];

/** A joint endpoint: one of the machine's parts, or a challenge-provided mount. */
export type BodyRef = { part: string } | { mount: string };

export type ControllerKind = 'constant' | 'oscillator' | 'neuron' | 'threshold' | 'sequence';
export const CONTROLLER_KINDS: readonly ControllerKind[] = ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'];

export interface MotorGene {
  /** velocity: target speed = signal × maxSpeed. position: target = lerp(limits, (signal+1)/2). */
  mode: 'velocity' | 'position';
  /** N·m for revolute, N for prismatic. Always clamped by the challenge's limits. */
  maxTorque: number;
  /** rad/s for revolute, m/s for prismatic. */
  maxSpeed: number;
  /** Controller id providing the command signal in [-1, 1]. */
  controller: string;
}

interface JointBase {
  id: string;
  kind: JointKind;
  a: BodyRef;
  b: BodyRef;
  /** Anchor in body a's local frame (for a mount: offset from the mount point, normally 0,0). */
  anchorA: Vec2;
  anchorB: Vec2;
  /** Optional structural strength: joint breaks when reaction force exceeds this (N). null/undefined = unbreakable within integrity limits. */
  breakForce?: number | null;
}
/** Hinge / axle / pivot. Optional limits, motor and torsional spring-damper. */
export interface RevoluteJoint extends JointBase {
  kind: 'revolute';
  limits?: [number, number] | null;
  motor?: MotorGene | null;
  /** Torsional spring N·m/rad toward restAngle (idealised). */
  stiffness?: number; damping?: number; restAngle?: number;
}
/** Slider along `axis` (unit vector in body a's local frame). */
export interface PrismaticJoint extends JointBase {
  kind: 'prismatic';
  axis: Vec2;
  limits: [number, number];
  motor?: MotorGene | null;
  stiffness?: number; damping?: number; restPosition?: number;
}
/** Rigid weld (structural frame connection). */
export interface WeldJoint extends JointBase { kind: 'weld' }
/** Idealised massless linear spring-damper between the two anchors. stiffness 0 = pure damper. */
export interface SpringJoint extends JointBase { kind: 'spring'; restLength: number; stiffness: number; damping: number }
/** Idealised massless link. rope=true → only a maximum length (cable); otherwise a rigid rod. */
export interface DistanceJoint extends JointBase { kind: 'distance'; length: number; rope?: boolean }

export type JointGene = RevoluteJoint | PrismaticJoint | WeldJoint | SpringJoint | DistanceJoint;

/** Idealised gear mesh between two revolute joints: ω(jointB) = ratio × ω(jointA). Negative ratio = external mesh (reversal). */
export interface GearCoupling { id: string; jointA: string; jointB: string; ratio: number }

export type SensorKind = 'contact' | 'distance' | 'jointAngle' | 'tilt' | 'speed';
export type SensorGene =
  /** 1 while `part` touches anything that is not the machine itself, else 0. */
  | { id: string; kind: 'contact'; part: string }
  /** Ray from `origin` (part-local) at `direction` (part-local angle). Output = hitDistance/range in [0,1] (1 = nothing in range). */
  | { id: string; kind: 'distance'; part: string; origin: Vec2; direction: number; range: number }
  /** Joint coordinate normalised to [-1,1] (by limits when present, otherwise angle wrapped /π). */
  | { id: string; kind: 'jointAngle'; joint: string }
  /** Part world angle wrapped to [-π,π] and divided by π. */
  | { id: string; kind: 'tilt'; part: string }
  /** Part horizontal velocity / 10 m/s clamped to [-1,1]. */
  | { id: string; kind: 'speed'; part: string };

/** Simple bounded controllers. Every output is clamped to [-1, 1]. */
export type ControllerGene =
  | { id: string; kind: 'constant'; value: number }
  | { id: string; kind: 'oscillator'; waveform: 'sine' | 'square' | 'triangle'; amplitude: number; frequency: number; phase: number; offset: number }
  /** tanh(bias + Σ weight·sensor), optional first-order low-pass with time constant tau (s). */
  | { id: string; kind: 'neuron'; inputs: { sensor: string; weight: number }[]; bias: number; tau?: number }
  /** Schmitt trigger on one sensor. */
  | { id: string; kind: 'threshold'; sensor: string; threshold: number; hysteresis: number; low: number; high: number }
  | { id: string; kind: 'sequence'; steps: { duration: number; value: number }[]; loop: boolean };

export interface Lineage {
  parents: string[];
  generation: number;
  /** Name of the operator that produced this genome, e.g. "random", "mutate:addPart", "crossover:subgraph", "manual". */
  operator: string;
  /** Experiment / branch that produced it, when known. */
  experiment?: string;
}

export interface Genome {
  formatVersion: typeof GENOME_FORMAT_VERSION;
  id: string;
  name?: string;
  parts: PartGene[];
  joints: JointGene[];
  gears: GearCoupling[];
  sensors: SensorGene[];
  controllers: ControllerGene[];
  lineage: Lineage;
  /** Free-form, JSON-only annotations (never interpreted by the simulator). */
  meta?: Record<string, string | number | boolean>;
}

/** Hard global bounds, independent of any challenge. Validation rejects / repair clamps to these. */
export const GENOME_LIMITS = {
  maxParts: 40,
  maxJoints: 80,
  maxGears: 16,
  maxSensors: 16,
  maxControllers: 16,
  minDimension: 0.03,      // m — smallest length/radius/thickness
  maxDimension: 6,         // m
  minDensity: 20,          // kg/m²
  maxDensity: 8000,        // kg/m²
  maxFriction: 2,
  maxRestitution: 0.9,
  maxMotorTorque: 5000,    // N·m (or N)
  maxMotorSpeed: 40,       // rad/s (or m/s)
  maxSpringStiffness: 200000, // N/m
  maxSpringDamping: 20000,
  maxFrequency: 5,         // Hz, oscillator
  maxLayers: 4,
  maxPolygonVertices: 8,
  maxSequenceSteps: 12,
  maxNeuronInputs: 6,
  maxGearRatio: 12,
} as const;
