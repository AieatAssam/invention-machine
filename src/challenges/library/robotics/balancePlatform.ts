import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, always, and, ge, gt, inRegion, launched, leftWorld, meanOver, mul, num, posY, slab, spec, sub, timeWhere } from '../locomotion/kit';

/** Machine COM inside the deck zone that rides on the platform, and its height above the deck. */
const onDeck = inRegion('machine', 'deck-zone');
const height = sub(M('comY'), posY('object:platform'));
const balanced = and(onDeck, gt(height, 0.7), gt(M('uprightness'), 0.85));
/** Stepping stone: on deck and roughly upright with the COM at least 35 cm up. */
const steady = and(onDeck, gt(height, 0.35), gt(M('uprightness'), 0.7));

export const roboBalancePlatform = spec({
  id: 'robo-balance-platform',
  title: 'Ship Deck Balance',
  summary: 'Stay standing — tall and upright — on a small platform that sways, heaves and then does both, faster.',
  description:
    'A narrow 1.0 m kinematic platform hangs over a pit. It sways sideways (±0.3 m, 0.6 Hz, peak ~0.45 g), at t = 6 s switches to ' +
    'heaving up and down (±0.12 m, 1.2 Hz), and at t = 12 s to a violent diagonal sway (±0.35 m, 0.85 Hz, ~1 g). The machine must stay on the deck with its ' +
    'centre of mass held high (≥ 70 cm above the deck) and its main body upright. A flat pancake would be stable but scores ' +
    'nothing, and a passive tall block on this narrow deck tips over at about 0.6 g, so it survives the first phase but not the last: the machine has to actively ' +
    'balance — swinging a counter-mass, leaning into the motion or bracing against the deck lips. ' +
    'Score: seconds balanced (on deck, COM ≥ 70 cm above it, uprightness ≥ 0.85), seconds steady (on deck, uprightness ≥ 0.7, COM ' +
    'only ≥ 35 cm up — a stepping stone), mean COM height while on deck and, with a small weight, plain seconds on the deck (a pancake that merely stays aboard earns a little, never a solve). Solved when the machine is never off the deck and stays balanced for at least 14 of the 18 s, including at the very end. ' +
    'Variations change the motion amplitudes and deck grip. Falling off the deck into the pit ends the run with fitness for ' +
    'the time balanced so far; leaving the world disqualifies.',
  category: 'robotics',
  tags: ['balance', 'moving-platform', 'stabilisation', 'disturbance'],
  difficulty: 5,
  visual: { description: 'A steel deck plate swinging over a dark pit on hidden actuators, like a ship deck in a swell.', camera: { center: { x: 0, y: 1.5 }, width: 10 }, accent: '#3d7fb8' },
  world: { bounds: { min: { x: -8, y: -4 }, max: { x: 8, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.8, restitution: 0.05, density: 1000, color: '#3e3a36' },
    deck: { friction: 0.7, restitution: 0.05, density: 7800, color: '#7a8a99' },
  },
  terrain: [slab('pit-floor', -8, 8, -3)],
  objects: [{
    id: 'platform', label: 'Swaying deck', body: 'kinematic', material: 'deck',
    shapes: [{ type: 'box', width: 1.0, height: 0.12 }, { type: 'box', width: 0.06, height: 0.08, offset: { x: -0.47, y: 0.1, angle: 0 } }, { type: 'box', width: 0.06, height: 0.08, offset: { x: 0.47, y: 0.1, angle: 0 } }],
    pose: { x: 0, y: 0.94, angle: 0 },
    motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 0.3, frequency: 0.6 },
  }],
  regions: [{ id: 'deck-zone', label: 'Above the deck', role: 'target', attachedTo: 'platform', shape: { type: 'box', width: 1.0, height: 3 }, pose: { x: 0, y: 1.5, angle: 0 } }],
  build: {
    spawn: { x: 0, y: 1.5, angle: 0 },
    envelope: { min: { x: -0.44, y: 1.02 }, max: { x: 0.44, y: 2.8 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 50, maxMotors: 4, maxMotorTorque: 100, maxMotorSpeed: 10, maxPower: 1000 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.5 },
  events: [
    { at: 6, type: 'setMotion', object: 'platform', motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.12, frequency: 1.2 } },
    { at: 12, type: 'setMotion', object: 'platform', motion: { type: 'oscillate', axis: { x: 0.8, y: 0.6 }, amplitude: 0.35, frequency: 0.85 } },
  ],
  variations: {
    count: 4,
    params: [
      { path: 'objects[platform].motion.amplitude', distribution: { type: 'uniform', min: 0.22, max: 0.4 } },
      { path: 'events[0].motion.amplitude', distribution: { type: 'uniform', min: 0.08, max: 0.16 } },
      { path: 'events[1].motion.amplitude', distribution: { type: 'uniform', min: 0.3, max: 0.45 } },
      { path: 'materials.deck.friction', distribution: { type: 'uniform', min: 0.45, max: 0.9 } },
    ],
  },
  metrics: {
    balancedTime: { label: 'Time balanced', unit: 's', expr: timeWhere(balanced) },
    onDeckTime: { label: 'Time on the deck', unit: 's', expr: timeWhere(onDeck) },
    height: { label: 'Mean COM height above the deck (on deck)', unit: 'm', expr: meanOver(mul(height, num(onDeck))) },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
  },
  objectives: [
    { id: 'balanced', label: 'Time balanced', unit: 's', goal: 'maximize', weight: 3, expr: timeWhere(balanced), normalize: { worst: 0, best: 18 } },
    { id: 'steady', label: 'Time steady (COM ≥ 35 cm, uprightness ≥ 0.7)', unit: 's', goal: 'maximize', weight: 1, expr: timeWhere(steady), normalize: { worst: 0, best: 18 } },
    { id: 'height', label: 'Mean COM height on deck', unit: 'm', goal: 'maximize', weight: 1, expr: meanOver(mul(height, num(onDeck))), normalize: { worst: 0, best: 1.0 } },
    { id: 'on-deck', label: 'Time on the deck (first stepping stone)', unit: 's', goal: 'maximize', weight: 0.5, expr: timeWhere(onDeck), normalize: { worst: 0, best: 18 } },
  ],
  success: and(always(onDeck), ge(timeWhere(balanced), 14), balanced),
  disqualify: [leftWorld(-3.5), launched(4)],
  difficultyLevels: [
    { id: 'rough-sea', label: 'Rough sea (first-phase sway ±0.45 m at 0.7 Hz)', patch: { objects: [{
      id: 'platform', label: 'Swaying deck', body: 'kinematic', material: 'deck',
      shapes: [{ type: 'box', width: 1.0, height: 0.12 }, { type: 'box', width: 0.06, height: 0.08, offset: { x: -0.47, y: 0.1, angle: 0 } }, { type: 'box', width: 0.06, height: 0.08, offset: { x: 0.47, y: 0.1, angle: 0 } }],
      pose: { x: 0, y: 0.94, angle: 0 }, motion: { type: 'oscillate', axis: { x: 1, y: 0 }, amplitude: 0.45, frequency: 0.7 },
    }] } },
  ],
  reference: {
    baselineFitness: 0.0379,
    targetFitness: 0.0833,
    notes: "challenge-lab GA 20x32 (seed 1, 2026-12-10): 0.038 -> 0.083, 868 ms/eval. Earlier: GA 10x24 (and 30x40 on an earlier version: 0.036 -> 0.067): random machines fall off or slump; none holds the COM 70 cm up through the heave phase. A passive heavy block scores ~0.31 (steady/height only, never 'balanced'). Genuinely hard: needs an actively controlled, tall, upright body.",
  },
});
