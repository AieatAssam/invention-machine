/** Tunables of the physics module. Documented in PHYSICS_INFO (info.ts). */

/** Rapier solver iterations per step (Rapier default is 4). */
export const SOLVER_ITERATIONS = 6;
/** Bodies with a smallest dimension below this (m) get continuous collision detection. */
export const CCD_MIN_DIM = 0.25;

/** Collision-group bits. */
export const ENV_BIT = 0x0001;
export const NOMACHINE_BIT = 0x0020;
export const layerBit = (layer: number) => 1 << (1 + layer);
export const groups = (membership: number, filter: number) => (((membership & 0xffff) << 16) | (filter & 0xffff)) >>> 0;

/** Motor servo: τ = clamp(K·(ω* − ω)), K = SERVO_GAIN·I_eff/dt, I_eff = constrained effective inertia across the joint (lower bound). */
export const SERVO_GAIN = 0.6;
/** Servo integral time constant (s): removes steady-state droop under constant loads. */
export const SERVO_TI = 0.25;
/** Position-mode outer loop: ω* = clamp(POS_LOOP_RATE·(q* − q), ±maxSpeed) (1/s). */
export const POS_LOOP_RATE = 15;
/** Gear coupling: fraction of the velocity-coupling error removed per step, and phase-drift correction rate per step. */
export const GEAR_GAIN = 0.9;
export const GEAR_PHASE_GAIN = 0.05;
/** Max corrective gear impulse per step expressed as torque (N·m). */
export const GEAR_MAX_TORQUE = 1e5;
/** Wind: F = WIND_COEF·|w|·S·(w − v), S = body diameter (2 × bounding radius), unit depth. */
export const WIND_COEF = 0.6;

/** Contacts closer than this count as touching (m). */
export const TOUCH_DIST = 0.005;
/** Rapier motor force used for idealised joint springs (effectively unbounded). */
export const SPRING_MAX_FORCE = 1e9;

// ── integrity monitor ──
export const MAX_SPEED = 150;              // m/s (COM speed + |ω|·bounding radius)
export const EXPLOSION_DV = 60;            // m/s velocity jump in one step
export const TELEPORT_SLACK = 0.25;        // m
export const OOB_MARGIN_MIN = 2;           // m
export const PENETRATION_MIN = 0.04;       // m
export const PENETRATION_MAX = 0.25;       // m
export const PENETRATION_STEPS = 4;
export const JOINT_VIOLATION_TOL = 0.1;    // m (+10% of length for distance joints)
export const JOINT_VIOLATION_STEPS = 4;
export const ENERGY_REL_TOL = 0.15;
export const ENERGY_ABS_TOL = 2;           // J
export const ENERGY_STEPS = 10;
export const ENERGY_HEIGHT_SCALE = 0.5;    // m — adds Σm|g|·0.5 m to the energy scale
/** Initial overlap deeper than max(INITIAL_OVERLAP_MIN, INITIAL_OVERLAP_FRAC·minDim) with terrain/objects → invalid-genome. */
export const INITIAL_OVERLAP_MIN = 0.01;
export const INITIAL_OVERLAP_FRAC = 0.2;
/** Tolerance (m) on the build envelope. */
export const ENVELOPE_TOL = 1e-3;
