import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, always, and, ge, gt, inRegion, launched, leftWorld, meanOver, mul, num, posY, slab, spec, sub, time, timeWhere } from '../locomotion/kit';

/** Deck plate with a 12 cm coaming (lip) on each side: a foot as wide as the deck can brace against the lips. */
const DECK_SHAPES = [{ type: 'box' as const, width: 1.0, height: 0.12 }, { type: 'box' as const, width: 0.06, height: 0.12, offset: { x: -0.47, y: 0.12, angle: 0 } }, { type: 'box' as const, width: 0.06, height: 0.12, offset: { x: 0.47, y: 0.12, angle: 0 } }];
/** Machine COM inside the deck zone that rides on the platform, and its height above the deck plate's centre line. */
const onDeck = inRegion('machine', 'deck-zone');
const height = sub(M('comY'), posY('object:platform'));
const balanced = and(onDeck, gt(height, 0.5), gt(M('uprightness'), 0.85));
/** Stepping stone: on deck and roughly upright with the COM at least 35 cm up. */
const steady = and(onDeck, gt(height, 0.35), gt(M('uprightness'), 0.7));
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
    'line) and its main (heaviest) body upright. A flat pancake is stable but scores nothing. A tall, narrow machine slides and tips over within seconds. ' +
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
    limits: { maxParts: 14, maxJoints: 20, maxMass: 50, maxMotors: 4, maxMotorTorque: 100, maxMotorSpeed: 10, maxPower: 1000 },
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
  },
  objectives: [
    { id: 'balanced', label: 'Time balanced', unit: 's', goal: 'maximize', weight: 3, expr: timeWhere(balanced), normalize: { worst: 0, best: 18 } },
    { id: 'steady', label: 'Time steady (COM ≥ 35 cm, uprightness ≥ 0.7)', unit: 's', goal: 'maximize', weight: 1, expr: timeWhere(steady), normalize: { worst: 0, best: 18 } },
    { id: 'height', label: 'Mean COM height on deck', unit: 'm', goal: 'maximize', weight: 1, expr: meanOver(mul(height, num(onDeck))), normalize: { worst: 0, best: 1.0 } },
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
    baselineFitness: 0.038,
    targetFitness: 0.776,
    notes: "Redesign 2026-12-10: balanced height 70 → 50 cm (COM above the deck). Evolution, 20 gens (pop 32, seed 1): 0.038 → 0.776 with 14.8 s balanced and the machine on the deck for all 18 s, but the final-step balance check (the success test requires balanced at the last step) was not met, so not solved. Hand build: an inverted pendulum on a motorised ankle (base plate on the deck, 0.7 m beam, tilt sensor → neuron gain 4 → ankle velocity motor 100 N·m, 10 rad/s) stays on the deck for 18 s nominal with uprightness 0.96, but its COM is 0.47 m above the deck (below the 50 cm mark), and in the four variations and the rough-sea level it slides or tips within 2–10 s. Taller beams (1.0–1.3 m) fall within 1–2 s. Not proven.",
  },
});
