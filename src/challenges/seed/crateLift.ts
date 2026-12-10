import type { ChallengeSpec, Expr } from '../../core';

const crateOnDeck: Expr = {
  op: 'and',
  args: [
    { op: 'inRegion', ref: 'object:crate', region: 'deck' },
    { op: 'touching', a: 'object:crate', b: 'object:platform' },
    { op: 'lt', args: [{ op: 'speed', ref: 'object:crate' }, 0.3] },
  ],
};

/** clamp((v − from) / span, 0, 1) */
const frac = (v: Expr, from: number, span: number): Expr => ({ op: 'clamp', args: [{ op: 'div', args: [{ op: 'sub', args: [v, from] }, span] }, 0, 1] });

const CRATE = 0.6; // crate edge (m)
const CRATE_X = 4.4;
/**
 * Crane mast between the crate and the platform, with a pivot anchor on top. It stands behind the working plane
 * (a sensor that collides with nothing), so a jib and its counterweight can swing past it.
 */
const POST = { x: 5.15, top: 1.3, width: 0.12 };
/** Motor torque limit (N·m) of the default level. */
const MOTOR_TORQUE = 200;
/** Pivot / eye centres stand this far proud of the post top and the crate lid (clearance for a member's thickness). */
const LUG = 0.05;

/**
 * The parts of the spec that depend on the platform height H, its centre x (2.4 m wide) and the crate mass (default
 * level and difficulty patches).
 */
function setup(H: number, PLATFORM_X: number, mass: number, poseVariation: boolean) {
  const y0 = CRATE / 2, deckY = H + y0;
  /**
   * Best (height fraction × horizontal fraction of the way to the deck) ever reached: 0 while the crate is pushed
   * along the ground, 1 once it is up at deck height above the platform.
   */
  const carryProgress: Expr = {
    op: 'maxOver',
    args: [{ op: 'mul', args: [frac({ op: 'posY', ref: 'object:crate' }, y0, H), frac({ op: 'posX', ref: 'object:crate' }, CRATE_X, PLATFORM_X - 0.2 - CRATE_X)] }],
  };
  return {
    objects: [
      {
        id: 'platform', label: 'Platform', body: 'static' as const, material: 'concrete',
        shapes: [{ type: 'box' as const, width: 2.4, height: H }], pose: { x: PLATFORM_X, y: H / 2, angle: 0 }, tags: ['structure'],
      },
      {
        id: 'crate', label: `Crate (${mass} kg)`, body: 'dynamic' as const, material: 'cargo', mass,
        shapes: [{ type: 'box' as const, width: CRATE, height: CRATE }], pose: { x: CRATE_X, y: y0, angle: 0 },
        tags: ['cargo'], fragile: { maxImpulse: 220 },
      },
      {
        id: 'mast', label: 'Crane mast (behind the working plane)', body: 'static' as const, material: 'concrete', sensor: true, collidesWithMachine: false,
        shapes: [{ type: 'box' as const, width: POST.width, height: POST.top }], pose: { x: POST.x, y: POST.top / 2, angle: 0 },
      },
    ],
    regions: [
      { id: 'deck', label: 'Deck', role: 'target' as const, shape: { type: 'box' as const, width: 2.4, height: 0.8 }, pose: { x: PLATFORM_X, y: H + 0.4, angle: 0 } },
    ],
    variations: {
      count: 4,
      params: [
        { path: 'objects[crate].mass', distribution: { type: 'uniform' as const, min: mass * 0.8, max: mass * 1.2 } },
        // (default level: no crate-position variation, a machine pinned to the lifting eye is built around the nominal
        // crate pose and a shifted crate would tear the joint apart at t = 0)
        ...(poseVariation ? [{ path: 'objects[crate].pose.x', distribution: { type: 'uniform' as const, min: -0.2, max: 0.3 }, relative: true }] : []),
        { path: 'materials.cargo.friction', distribution: { type: 'uniform' as const, min: 0.4, max: 0.8 } },
      ],
    },
    // A ladder of objectives, so evolution has a gradient at every stage (the old ones paid ≈ 0.23 for leaving the
    // crate alone, half of all runs stalled there and none solved it):
    //   touch the crate → raise it → carry it over the platform (horizontal progress gated on height)
    //   → leave it at rest on the deck. Doing nothing scores ≈ 0.
    objectives: [
      {
        // touching it, or (slung from the lifting eye, where joined bodies do not collide) raising it 3 cm
        id: 'engage', label: 'Machine reaches the crate', goal: 'maximize' as const, weight: 0.5,
        expr: {
          op: 'num',
          args: [{ op: 'ever', args: [{ op: 'or', args: [{ op: 'touching', a: 'machine', b: 'object:crate' }, { op: 'gt', args: [{ op: 'posY', ref: 'object:crate' }, y0 + 0.03] }] }] }],
        },
        normalize: { worst: 0, best: 1 },
      },
      {
        id: 'lift', label: 'Highest crate position', unit: 'm', goal: 'maximize' as const, weight: 1.5,
        expr: { op: 'maxOver', args: [{ op: 'min', args: [{ op: 'posY', ref: 'object:crate' }, deckY + 0.4] }] }, normalize: { worst: y0 + 0.02, best: deckY + 0.05 },
      },
      {
        id: 'carry', label: 'Raised and carried towards the deck', goal: 'maximize' as const, weight: 2,
        expr: carryProgress, normalize: { worst: 0, best: 1 },
      },
      {
        id: 'resting', label: 'Time resting on the deck', unit: 's', goal: 'maximize' as const, weight: 3,
        expr: { op: 'timeWhere', args: [crateOnDeck] }, normalize: { worst: 0, best: 10 },
      },
      {
        // FINAL distance (tossing the crate past the deck is not rewarded); worst = where an untouched crate ends
        id: 'proximity', label: 'Crate ends near the deck', unit: 'm', goal: 'minimize' as const, weight: 1,
        expr: { op: 'distanceToRegion', ref: 'object:crate', region: 'deck' },
        normalize: { worst: +Math.hypot(PLATFORM_X - 1.2 - CRATE_X, H - y0 + 0.01).toFixed(2), best: 0 },
      },
    ],
  };
}

/** Default level: sized so evolution from scratch can reach the deck. */
const DEFAULT = setup(0.7, 6.8, 20, false);
/** The original brief, kept as a difficulty level. */
const TALL = setup(1.5, 7.2, 40, true);


/**
 * Lift a crate onto a platform. Anti-exploit design:
 *  - "on the platform" requires the crate to be inside the deck region AND
 *    touching the platform AND nearly at rest, so holding it in the air or
 *    bouncing it through the region does not count;
 *  - shaping objectives form a ladder (touch / raise → raise higher → carry over
 *    the platform → rest on the deck); the carry term multiplies height by
 *    horizontal progress, so shoving the crate along the ground earns nothing,
 *    and the "near the deck" term is the FINAL distance (tossing it past is not
 *    rewarded);
 *  - the crate is fragile: hard impacts break it (penalty), throwing it out of
 *    the world disqualifies.
 *
 * Redesign (2026-12-10): the old brief gave the machine nothing to grip (a bare
 * box 0.2 m outside the envelope) and no anchor, and no run in the lab ever
 * solved it (0.14 → 0.20 in 20 generations: machines nudged the crate). Like a
 * real loading bay it now has a LIFTING EYE on top of the crate (pin or sling)
 * and a CRANE MAST between the crate and the platform with a pivot anchor on
 * top, and the build envelope reaches both. A motorised jib on the mast slung
 * from the eye swings the crate over onto the deck — but only if it turns the
 * right way, gets the load past level with motors limited to 200 N·m (a bare
 * 1.03 m jib needs ≈ 210 N·m: counterbalance, lighten or gear it) and stops or
 * presses the crate onto the deck instead of swinging it on. Anchors are
 * optional: carts, scoops and free-standing cranes remain possible. The old
 * brief (higher platform, heavier crate further away, out of the jib's reach,
 * 600 N·m) is the `tall-platform` level.
 */
export const crateLift: ChallengeSpec = {
  formatVersion: 1,
  id: 'crate-lift',
  title: 'Crate Lift',
  summary: 'Lift a 20 kg crate onto a 0.7 m high platform and leave it there.',
  description:
    'A 20 kg crate sits on the ground next to a 0.7 m high platform. It has a lifting eye on top (pin or sling), and a ' +
    'crane mast with a pivot anchor on top stands between the crate and the platform (behind the working plane: nothing ' +
    'collides with it). Motors are limited to 200 N·m, less than a bare jib needs to hold the crate out level, so ' +
    'counterbalance, lighten or gear the crane. Build a machine that lifts, swings ' +
    'or pushes the crate up and sets it down on the platform deck. The crate counts as delivered only while it rests on ' +
    'the deck (inside the deck zone, touching the platform, nearly still). Scored step by step: reaching or raising the ' +
    'crate, how high it gets, how far it is carried towards the deck while raised, how long it rests on the deck and how ' +
    'close it ends to the deck; dropping it hard breaks it (penalty). Solved when the crate rests on the deck for 2 ' +
    'continuous seconds. The "Tall platform" level is the original brief: a 40 kg crate onto a 1.5 m platform further ' +
    'away, beyond the reach of a jib on the mast.',
  category: 'handling',
  tags: ['lifting', 'cargo', 'starter'],
  difficulty: 2,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: { description: 'A wooden crate with a steel lifting eye on the ground beside a concrete loading platform, a crane mast with a pivot on top between them.', camera: { center: { x: 4, y: 1.5 }, width: 12 }, accent: '#d9a441' },
  world: { bounds: { min: { x: -4, y: -3 }, max: { x: 14, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
    concrete: { friction: 0.8, restitution: 0.05, density: 2400, color: '#9a9a96' },
    cargo: { friction: 0.6, restitution: 0.1, density: 300, color: '#d9a441' },
  },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 18, height: 1 }, pose: { x: 5, y: -0.5, angle: 0 }, material: 'ground' },
  ],
  objects: DEFAULT.objects,
  joints: [],
  regions: DEFAULT.regions,
  mounts: [
    { id: 'post-pivot', label: 'Crane mast pivot', on: 'ground', position: { x: POST.x, y: POST.top + LUG }, allowedJoints: ['revolute'], capacity: 2 },
    { id: 'crate-eye', label: 'Lifting eye', on: 'crate', position: { x: 0, y: CRATE / 2 + LUG }, allowedJoints: ['revolute', 'distance'], capacity: 2 },
  ],
  build: {
    spawn: { x: 2, y: 0.8, angle: 0 },
    // reaches past the crate (scenery keep-out for generated parts) and the mast; stops short of the platform
    envelope: { min: { x: -0.5, y: 0 }, max: { x: 5.5, y: 3 } },
    allowedParts: ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'],
    allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'],
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    // 200 N·m: less than the 20 kg crate plus a jib need on the 1.03 m arm from the mast pivot to the eye held out level
    // (≈ 210 N·m), so a bare motorised jib stalls short of level; the crane has to be counterbalanced, lightened or geared
    limits: { maxParts: 20, maxJoints: 28, maxMass: 150, maxMotors: 5, maxMotorTorque: MOTOR_TORQUE, maxMotorSpeed: 8, maxPower: 2500 },
  },
  simulation: { duration: 25, timestep: 1 / 60, settleTime: 1 },
  events: [],
  variations: DEFAULT.variations,
  metrics: {
    crateHeight: { label: 'Final crate height', unit: 'm', expr: { op: 'posY', ref: 'object:crate' } },
    peakHeight: { label: 'Peak crate height', unit: 'm', expr: { op: 'maxOver', args: [{ op: 'posY', ref: 'object:crate' }] } },
    timeOnDeck: { label: 'Time resting on deck', unit: 's', expr: { op: 'timeWhere', args: [crateOnDeck] } },
    firstDelivery: { label: 'First delivered at', unit: 's', expr: { op: 'firstTime', args: [crateOnDeck] } },
  },
  objectives: DEFAULT.objectives,
  success: { op: 'heldFor', seconds: 2, args: [crateOnDeck] },
  penalties: [
    { id: 'broken', label: 'Crate smashed', expr: { op: 'num', args: [{ op: 'broken', ref: 'object:crate' }] }, weight: 0.3 },
  ],
  disqualify: [
    {
      id: 'crate-lost', label: 'Crate thrown out of the world',
      when: {
        op: 'or', args: [
          { op: 'lt', args: [{ op: 'posY', ref: 'object:crate' }, -2] },
          { op: 'not', args: [{ op: 'between', args: [{ op: 'posX', ref: 'object:crate' }, -3.5, 13.5] }] },
          { op: 'gt', args: [{ op: 'posY', ref: 'object:crate' }, 10] },
        ],
      },
    },
    {
      id: 'machine-lost', label: 'Machine left the world',
      when: { op: 'or', args: [{ op: 'lt', args: [{ op: 'measure', name: 'minY' }, -2] }, { op: 'gt', args: [{ op: 'measure', name: 'minY' }, 10] }] },
    },
  ],
  difficultyLevels: [
    // the original brief (no evolutionary run solved it from scratch); arrays in a merge patch are replaced whole
    {
      id: 'tall-platform', label: 'Tall platform (1.5 m, 40 kg crate, 1.3 m away)',
      patch: { objects: TALL.objects, regions: TALL.regions, variations: TALL.variations, objectives: TALL.objectives, build: { limits: { maxMotorTorque: 600 } } },
    },
    { id: 'weak-motors', label: 'Weak motors (60 N·m, 1 kW)', patch: { build: { limits: { maxMotorTorque: 60, maxPower: 1000 } } } },
    { id: 'high-gravity', label: 'Heavy world (g = 14 m/s²)', patch: { world: { gravity: { x: 0, y: -14 } } } },
  ],
  reference: {
    baselineFitness: 0.24,
    targetFitness: 0.95,
    notes:
      'Typical solutions: a counterbalanced or lightened jib on the mast pivot slung from the lifting eye (a bare 1.03 m ' +
      'arm stalls: it needs ≈ 210 N·m against the 200 N·m motor limit), a motorised lever with a scoop, a wedge on a driven ' +
      'cart. Reference (seed/references.test.ts): jib + 25 kg counterweight 0.3 m behind the pivot, 0.95 on every variation. ' +
      'challenge-lab GA 20 gens x 32 (2026-12-10, redesigned spec): seed 1 0.242 -> 0.988, solved at gen 10 (light jib on ' +
      'the pivot, sling to the eye, sensor-switched motor); seed 2 0.291 -> 0.995, solved at gen 15. 96 random genomes: none ' +
      'solved, best 0.51.',
  },
};
