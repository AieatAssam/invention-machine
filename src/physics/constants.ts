/** Tunables of the physics module. Documented in PHYSICS_INFO (info.ts). */

/**
 * Rapier solver iterations per step: max(SOLVER_ITERATIONS, ⌈SOLVER_SUBSTEP_RATE·dt⌉) — 28 at 1/60 s, 14 at 1/120 s,
 * 7 at 1/240 s. Rapier's iterations are substeps of its soft-constraint solver; contacts stiffer than about
 * 0.055 × the substep rate make jointed structures resting on a contact chatter (docs/PHYSICS.md §9), so the rate is
 * fixed in physical units together with CONTACT_FREQUENCY. (Before 2026-12-11: always 6, Rapier's default is 4.)
 */
export const SOLVER_ITERATIONS = 6;
export const SOLVER_SUBSTEP_RATE = 1680; // Hz
/**
 * Contact natural frequency (Hz; Rapier's default 30). A contact is a spring-damper: a load F on effective mass m
 * sinks in by ≈ F / (m·(2π·f)²)-ish, so 90 Hz instead of 30 cuts sustained penetration under load ≈ 9×. Applies to
 * contacts with dynamic AND kinematic bodies; static scenery is therefore built as kinematic (see simulation.ts).
 */
export const CONTACT_FREQUENCY = 90;
/** Speculative-contact (prediction) distance per step: SAFETY × the two largest body surface sweeps
 *  (|v| + |ω|·r)·dt, clamped to [MIN, MAX] m (Rapier's default is a fixed 0.02 m). */
export const PREDICTION_SAFETY = 1.25;
export const PREDICTION_MIN = 0.02;
export const PREDICTION_MAX = 0.5;
/** Every dynamic body has continuous collision detection (before 2026-12-11: only those thinner than 0.25 m). */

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
/** Gauss-Seidel passes over all gear couplings per step (gear trains sharing joints). */
export const GEAR_PASSES = 3;
/** Rigid distance joints: mass of the link body = FRAC × the lighter dynamic end, clamped (kg). */
export const LINK_MASS_FRAC = 0.02;
export const LINK_MASS_MIN = 1e-3;
export const LINK_MASS_MAX = 0.5;
/** Actuator throttle: a step may use at most this fraction of the remaining energy budget (predicted). */
export const BUDGET_STEP_FRACTION = 0.5;
/** Motors cut out once the remaining budget is below this fraction of energyBudget. */
export const BUDGET_CUTOUT_FRAC = 2e-3;
/** Power-prediction safety factor: per-step relaxation towards 1, and its maximum. */
export const POWER_TRUST_DECAY = 0.97;
export const POWER_TRUST_MAX = 20;
/** Max corrective gear impulse per step expressed as torque (N·m). */
export const GEAR_MAX_TORQUE = 1e5;
/** Wind: F = WIND_COEF·|w|·S·(w − v), S = body diameter (2 × bounding radius), unit depth. */
export const WIND_COEF = 0.6;

/** Contacts closer than this count as touching (m). */
export const TOUCH_DIST = 0.005;
/** Rapier motor force used for idealised joint springs (effectively unbounded). */
export const SPRING_MAX_FORCE = 1e9;
/**
 * Joint Coulomb friction row: Rapier velocity motor (ForceBased, stiffness 0, force bounded by the Coulomb
 * load) with this damping: constraint softness 1/(dt·c) ≈ 1e-7 at 120 Hz, i.e. effectively rigid.
 */
export const JOINT_FRICTION_DAMPING = 1e9;
/** Fraction of a stuck joint's offset from its stick anchor that the friction row removes per step. */
export const FRICTION_RETURN = 0.5;
/** A joint further than this (m or rad) from its friction stick anchor is slipping: the anchor jumps to it. */
export const FRICTION_SLIP = 1e-3;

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
/** Windowed energy check: the unexplained energy may not rise above its minimum over the last ENERGY_WINDOW s. */
export const ENERGY_WINDOW = 0.5;          // s
/** …where the baseline is the running max over this time, so a dip shorter than that (a hard impact that
 *  kills velocities for a few steps before the contact solver hands part of it back) is not credit. */
export const ENERGY_DIP_TIME = 0.1;        // s (≥ 2 steps)
/**
 * A machine part starting deeper than this (m) inside terrain or a solid object → invalid-genome. A part held there
 * by a joint or motor stays that deep for the whole run, so this is also the largest sustained penetration a design
 * can build in (before 2026-12-11: max(0.01 m, 0.2 × the part's smallest dimension), i.e. up to 5 cm).
 */
export const INITIAL_OVERLAP_MAX = 0.005;
/** Same-layer parts of directly jointed rigid bodies (one a weld cluster) overlapping deeper than this (m) at build never collide. */
export const BUILT_OVERLAP_TOL = 1e-3;
/** Tolerance (m) on the build envelope. */
export const ENVELOPE_TOL = 1e-3;

/**
 * EXPERIMENTAL, OFF by default — stricter machine self-collision, for evaluation only (docs/PHYSICS.md §"Self-collision
 * experiments"; every challenge reference machine is tuned to the default rules). Read once per simulation, when it
 * is created. Not exposed in the UI or the challenge format.
 *  - `singlePlane`: collision layers are ignored — all machine parts collide on one plane. Pairs that are not jointed
 *    but overlap as built (> BUILT_OVERLAP_TOL) are exempt, as jointed ones already are.
 *  - `jointedAnchorRadius` (> 0 enables, m): directly jointed machine parts DO collide, except while their deepest
 *    contact lies within max(radius, 0.6 × the larger part's smallest dimension) of one of that joint's anchors
 *    (evaluated per step, pair-level: Rapier's JS hooks cannot filter single contact points).
 */
export const EXPERIMENTAL_SELF_COLLISION: { singlePlane: boolean; jointedAnchorRadius: number } = { singlePlane: false, jointedAnchorRadius: 0 };
