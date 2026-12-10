import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, always, and, clamp, div, ge, gt, inRegion, launched, leftWorld, meanOver, mul, num, posY, slab, spec, sub, time, timeWhere } from '../locomotion/kit';

/** Deck plate with a 12 cm coaming (lip) on each side: a foot as wide as the deck can brace against the lips. */
const DECK_SHAPES = [{ type: 'box' as const, width: 1.0, height: 0.12 }, { type: 'box' as const, width: 0.06, height: 0.12, offset: { x: -0.47, y: 0.12, angle: 0 } }, { type: 'box' as const, width: 0.06, height: 0.12, offset: { x: 0.47, y: 0.12, angle: 0 } }];
/** Machine COM inside the deck zone that rides on the platform, and its height above the deck plate's centre line. */
const onDeck = inRegion('machine', 'deck-zone');
const height = sub(M('comY'), posY('object:platform'));
const balanced = and(onDeck, gt(height, 0.5), gt(M('uprightness'), 0.85));
/** Stepping stone: on deck and roughly upright with the COM at least 35 cm up. */
const steady = and(onDeck, gt(height, 0.35), gt(M('uprightness'), 0.7));
/** COM height above the deck while on it, scaled from 0 (uprightness ≤ 0.5) to full (uprightness ≥ 0.85): a smooth stepping stone. */
const uprightHeight = meanOver(mul(height, num(onDeck), clamp(div(sub(M('uprightness'), 0.5), 0.35), 0, 1)));
/** Seconds balanced during the last (diagonal) phase, t ≥ 12 s. */
const lastPhase = timeWhere(and(balanced, ge(time, 12)));

export const roboBalancePlatform = spec({
  id: 'robo-balance-platform',
  title: 'Ship Deck Balance',
  summary: 'Stay standing — tall and upright — on a small deck that sways, heaves and then swings diagonally.',
  description:
    'A narrow 1.0 m kinematic deck hangs over a pit. It has a rubber-coated surface and a 12 cm coaming (lip) on each side. It sways sideways ' +
    '(±0.3 m, 0.6 Hz, peak ~0.45 g), at t = 6 s switches to heaving up and down (±0.12 m, 1.2 Hz, ~0.7 g), and at t = 12 s to a diagonal ' +
    'sway (±0.25 m, 0.72 Hz, ~0.5 g). The machine must stay on the deck with its centre of mass held high (≥ 50 cm above the deck plate\'s centre ' +
    'line) and its main (heaviest) body upright. A flat pancake is stable but scores nothing, and a tall, narrow machine slides and tips over within seconds. ' +
    'The material budget is 0.3 m² of part area, so a solid block that is both tall and wide cannot be built: the height has to come from a frame. ' +
    'Ways to survive: brace a foot against both lips, carry the height on a light mast rather than a heavy top, or balance actively ' +
    '(tilt, speed and joint-angle sensors feed neurons and servos). ' +
    'Score: seconds balanced (on deck, COM ≥ 50 cm up, uprightness ≥ 0.85), seconds steady (on deck, uprightness ≥ 0.7, COM ' +
    'only ≥ 35 cm up — a stepping stone) and mean COM height while on deck. Solved when the machine never leaves the deck, is balanced for at ' +
    'least 14 of the 18 s, and is balanced for at least 5 of the 6 s of the last (diagonal) phase. ' +
    'Variations change the three motion amplitudes and the deck grip. Falling off the deck into the pit ends the run with fitness for ' +
    'the time balanced so far; leaving the world disqualifies.',
  category: 'robotics',
  tags: ['balance', 'moving-platform', 'stabilisation', 'disturbance'],
  difficulty: 5,
  visual: { description: 'A steel deck plate swinging over a dark pit on hidden actuators, like a ship deck in a swell.', camera: { center: { x: 0, y: 1.5 }, width: 10 }, accent: '#3d7fb8' },
  world: { bounds: { min: { x: -8, y: -4 }, max: { x: 8, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.8, restitution: 0.05, density: 1000, color: '#3e3a36' },
    deck: { friction: 0.9, restitution: 0.05, density: 7800, color: '#7a8a99' },
  },
  terrain: [slab('pit-floor', -8, 8, -3)],
  objects: [{
    id: 'platform', label: 'Swaying deck', body: 'kinematic', material: 'deck',
    shapes: DECK_SHAPES,
    pose: { x: 0, y: 0.94, angle: 0 },
    motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 0.3, frequency: 0.6 },
  }],
  regions: [{ id: 'deck-zone', label: 'Above the deck', role: 'target', attachedTo: 'platform', shape: { type: 'box', width: 1.0, height: 3 }, pose: { x: 0, y: 1.5, angle: 0 } }],
  build: {
    spawn: { x: 0, y: 1.5, angle: 0 },
    envelope: { min: { x: -0.44, y: 1.02 }, max: { x: 0.44, y: 2.8 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 50, maxMaterialArea: 0.3, maxMotors: 4, maxMotorTorque: 100, maxMotorSpeed: 10, maxPower: 1000 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.5 },
  events: [
    { at: 6, type: 'setMotion', object: 'platform', motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.12, frequency: 1.2 } },
    { at: 12, type: 'setMotion', object: 'platform', motion: { type: 'oscillate', axis: { x: 0.8, y: 0.6 }, amplitude: 0.25, frequency: 0.72 } },
  ],
  variations: {
    count: 4,
    params: [
      { path: 'objects[platform].motion.amplitude', distribution: { type: 'uniform', min: 0.24, max: 0.36 } },
      { path: 'events[0].motion.amplitude', distribution: { type: 'uniform', min: 0.08, max: 0.16 } },
      { path: 'events[1].motion.amplitude', distribution: { type: 'uniform', min: 0.21, max: 0.29 } },
      { path: 'materials.deck.friction', distribution: { type: 'uniform', min: 0.7, max: 1.1 } },
    ],
  },
  metrics: {
    balancedTime: { label: 'Time balanced', unit: 's', expr: timeWhere(balanced) },
    onDeckTime: { label: 'Time on the deck', unit: 's', expr: timeWhere(onDeck) },
    lastPhaseTime: { label: 'Time balanced in the last phase (t ≥ 12 s)', unit: 's', expr: lastPhase },
    height: { label: 'Mean COM height above the deck (on deck)', unit: 'm', expr: meanOver(mul(height, num(onDeck))) },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    uprightHeight: { label: 'Mean upright COM height on deck', unit: 'm', expr: uprightHeight },
  },
  objectives: [
    { id: 'balanced', label: 'Time balanced', unit: 's', goal: 'maximize', weight: 3, expr: timeWhere(balanced), normalize: { worst: 0, best: 18 } },
    { id: 'steady', label: 'Time steady (COM ≥ 35 cm, uprightness ≥ 0.7)', unit: 's', goal: 'maximize', weight: 1, expr: timeWhere(steady), normalize: { worst: 0, best: 18 } },
    { id: 'height', label: 'Mean upright COM height on deck', unit: 'm', goal: 'maximize', weight: 1, expr: uprightHeight, normalize: { worst: 0, best: 0.8 } },
  ],
  success: and(always(onDeck), ge(timeWhere(balanced), 14), ge(lastPhase, 5)),
  disqualify: [leftWorld(-3.5), launched(4)],
  difficultyLevels: [
    { id: 'rough-sea', label: 'Rough sea (first-phase sway ±0.45 m at 0.7 Hz)', patch: { objects: [{
      id: 'platform', label: 'Swaying deck', body: 'kinematic', material: 'deck',
      shapes: DECK_SHAPES,
      pose: { x: 0, y: 0.94, angle: 0 }, motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 0.45, frequency: 0.7 },
    }] } },
  ],
  reference: {
    baselineFitness: 0.048,
    targetFitness: 0.964,
    notes: "Proven 2026-12-10 (robotics Part 6) by a hand-built braced tower (robotics/reference.test.ts): a 0.86 m × 6 cm foot plate (2 kg) filling the 0.88 m gap between the deck lips, a 1 m mast and a 3 kg top plate, all welded, parameters rounded to 3 decimals, no motors. Nominal and variations 1-4: balanced 18 of 18 s, 6 s of the last phase, mean COM 0.66 m above the deck centre line, fitness 0.964-0.965, all succeed. Rough-sea level not met (falls after 2 s). Rejected: the same tower on a 30 cm or 70 cm foot (tips within 2 s), and a squat 0.4 m version (COM 0.32 m). Spec changes in this pass: deck friction 0.7 → 0.9 (variation 0.45-0.9 → 0.7-1.1); lips 8 → 12 cm high, so a foot braced on both sides cannot slide out or hop over them; last phase ±0.35 m at 0.85 Hz (~1 g, effective gravity tilted 65°, which no upright machine survives) → ±0.25 m at 0.72 Hz (~0.5 g; variation 0.21-0.29 m); first-phase variation 0.22-0.4 → 0.24-0.36 m; success 'balanced at the final step' → 'balanced ≥ 5 of the 6 s of the last phase' (plus ≥ 14 s balanced in all and never off the deck, as before); the height objective now counts COM height only while upright (scaled from uprightness 0.5 to 0.85) and is normalised to 0.8 m. Balanced threshold stays at 50 cm (60 cm was tried: passive towers still pass at 0.66 m, but evolution went flat). Material budget maxMaterialArea 0.3 m² added after the adversarial heavy-block probe (a 0.79 × 1.07 m, 50 kg slab) solved the softened deck with fitness 0.949. With the cap that probe is a 0.46 × 0.62 m block: fitness 0.293, not solved. A deck-wide 0.86 × 0.34 m slab is too low. The reference uses 0.13 m². GA after the cap, 20 gens (pop 32, seed 1): 0.048 → 0.299. Not tested: an active (sensor-driven) balancer. A position-servo ankle on a light foot was too soft to hold a 1.2 m mast. Evolution, 20 gens (pop 32, seed 1): 0.048 → 0.317, not solved (seed 2 before the height-objective change: 0.056 → 0.375).",
  },
});
