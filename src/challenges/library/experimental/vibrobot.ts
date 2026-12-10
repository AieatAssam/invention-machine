import { ALL_JOINTS, M, and, ge, launched, leftWorld, meanOver, progress, slab, spec } from '../locomotion/kit';

export const expVibrobot = spec({
  id: 'exp-vibrobot',
  title: 'Vibrobot (passive joints only)',
  summary: 'No motors: turn the buzzing of a vibrating floor into directed travel with springs, hinges and slanted legs.',
  description:
    'The floor is a long steel shaker table that vibrates up and down at 8 Hz with ±1.2 cm amplitude (peak acceleration ' +
    'about 3 g). The machine may not have any motors or controllers, and no round parts (nothing that can simply roll) — only beams, plates and polygons joined by hinges, sliders, welds, springs and links. ' +
    'Like a bristlebot or a vibratory parts feeder, it must rectify the vibration into motion to the right: slanted stiff ' +
    'legs, sprung masses that resonate, or asymmetric friction feet. Score: forward progress of the whole machine (smaller ' +
    'of the advance of the rearmost point and of the centre of mass) and staying upright. Solved after 3.5 m with the main body averaging uprightness ≥ 0.7 (no tumbling). Variations change ' +
    'the shaker frequency and amplitude and the table grip.',
  category: 'experimental',
  tags: ['passive', 'vibration', 'no-motors', 'resonance'],
  difficulty: 4,
  visual: { description: 'A long brushed-steel shaker table humming and blurring with vibration.', camera: { center: { x: 3, y: 0.6 }, width: 10 }, accent: '#9aa7b5' },
  world: { bounds: { min: { x: -8, y: -3 }, max: { x: 16, y: 8 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.8, restitution: 0.02, density: 1000, color: '#4a4a48' },
    table: { friction: 0.7, restitution: 0.05, density: 7800, color: '#9aa7b5' },
  },
  terrain: [slab('floor', -8, 16, -0.6)],
  objects: [{
    id: 'shaker', label: 'Shaker table', body: 'kinematic', material: 'table',
    shapes: [{ type: 'box', width: 22, height: 0.2 }, { type: 'box', width: 0.2, height: 1.5, offset: { x: -10.9, y: 0.85, angle: 0 } }, { type: 'box', width: 0.2, height: 1.5, offset: { x: 10.9, y: 0.85, angle: 0 } }],
    pose: { x: 4, y: -0.1, angle: 0 },
    motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.012, frequency: 8 },
  }],
  build: {
    spawn: { x: 0, y: 0.5, angle: 0 },
    envelope: { min: { x: -1, y: 0.01 }, max: { x: 1, y: 1.0 } },
    allowedParts: ['beam', 'plate', 'polygon'], allowedJoints: ALL_JOINTS, allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 20, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 6, maxSpringStiffness: 20000 },
  },
  simulation: { duration: 12, timestep: 1 / 240, settleTime: 0.3 },
  variations: {
    count: 4,
    params: [
      { path: 'objects[shaker].motion.frequency', distribution: { type: 'uniform', min: 6.5, max: 9.5 } },
      { path: 'objects[shaker].motion.amplitude', distribution: { type: 'uniform', min: 0.009, max: 0.015 } },
      { path: 'materials.table.friction', distribution: { type: 'uniform', min: 0.5, max: 0.9 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    speed: { label: 'Mean speed', unit: 'm/s', expr: { op: 'div', args: [progress, { op: 'const', name: 'duration' }] } },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    hop: { label: 'Highest lowest-point', unit: 'm', expr: { op: 'maxOver', args: [M('minY')] } },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 5 } },
    { id: 'upright', label: 'Stays upright (× progress)', goal: 'maximize', weight: 1.5, expr: { op: 'mul', args: [meanOver(M('uprightness')), { op: 'clamp', args: [{ op: 'div', args: [progress, 3] }, 0, 1] }] }, normalize: { worst: 0, best: 1 } },
  ],
  success: and(ge(progress, 3.5), ge(meanOver(M('uprightness')), 0.7)),
  disqualify: [leftWorld(-0.5), launched(1.5)],
  difficultyLevels: [
    { id: 'gentle', label: 'Gentle hum (±0.6 cm)', patch: { objects: [{
      id: 'shaker', label: 'Shaker table', body: 'kinematic', material: 'table',
      shapes: [{ type: 'box', width: 22, height: 0.2 }, { type: 'box', width: 0.2, height: 1.5, offset: { x: -10.9, y: 0.85, angle: 0 } }, { type: 'box', width: 0.2, height: 1.5, offset: { x: 10.9, y: 0.85, angle: 0 } }],
      pose: { x: 4, y: -0.1, angle: 0 }, motion: { type: 'oscillate', axis: { x: 0, y: 1 }, amplitude: 0.006, frequency: 8 },
    }] } },
  ],
  reference: {
    baselineFitness: 0.3473,
    targetFitness: 0.6452,
    notes: "challenge-lab GA 10x24 (no round parts): springy beam/polygon frames with a prismatic or spring element ratchet 4+ m on the shaker but flip upside down early (uprightness -0.95), so the no-tumbling success condition is not yet met.",
  },
});
