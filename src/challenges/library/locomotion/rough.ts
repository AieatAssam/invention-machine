import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, ge, hash01, launched, leftWorld, meanOver, progress, round3, slab, spec } from './kit';

const SPACING = 0.2;
const X0 = -6;
/** Rolling hills + hash rubble, flat for the first ~9 m so every build starts level. */
function roughHeights(amp: number, seed: number): number[] {
  const hs: number[] = [];
  for (let i = 0; i < 260; i++) {
    const x = X0 + i * SPACING;
    if (x < 3.6) { hs.push(0); continue; }
    const ramp = Math.min(1, (x - 3.6) / 3); // fade the roughness in
    const h = 0.55 * Math.sin(x * 0.9 + seed) + 0.3 * Math.sin(x * 2.3 + 2 * seed) + 0.35 * (hash01(i, seed) - 0.5);
    hs.push(round3(amp * ramp * h));
  }
  return hs;
}

export const locoRough = spec({
  id: 'loco-rough',
  title: 'Rough Terrain Traverse',
  summary: 'Cross 40 m of rolling, rubble-strewn ground as far as possible in 16 seconds.',
  description:
    'The track is a heightfield of rolling bumps overlaid with short, sharp rubble (±25 cm). Wheels bounce and lose contact, ' +
    'legs can stumble on edges, and long rigid frames ground out on crests. Score: forward progress of the whole machine ' +
    '(the smaller of the advance of its rearmost point and of its centre of mass), with a small bonus for staying upright (scaled by progress, so standing still earns nothing). ' +
    'Solved when the machine advances 14 m. Variations shift the bump pattern under the start and change the grip, so a ' +
    'gait tuned to one exact bump sequence does not generalise. Leaving the world or launching disqualifies.',
  category: 'locomotion',
  tags: ['rough', 'heightfield', 'terrain', 'robustness'],
  difficulty: 2,
  visual: { description: 'A long strip of uneven brown ground with rolling humps and scattered rubble.', camera: { center: { x: 8, y: 1 }, width: 22 }, accent: '#8f6d3f' },
  world: { bounds: { min: { x: -6, y: -4 }, max: { x: 48, y: 14 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#6e5a40' } },
  terrain: [
    { id: 'rough', label: 'Rough ground', shape: { type: 'heightfield', heights: roughHeights(0.45, 1.3), spacing: SPACING }, pose: { x: X0, y: 0, angle: 0 }, material: 'ground' },
    slab('bedrock', -6, 48, -1.2, 0.5),
    endWall(46),
  ],
  build: {
    spawn: { x: 1.5, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0.02 }, max: { x: 3.2, y: 1.6 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 100, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 12, maxPower: 1200 },
  },
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.7 },
  variations: {
    count: 5,
    params: [
      { path: 'terrain[rough].pose.x', distribution: { type: 'uniform', min: -0.9, max: 0.9 }, relative: true },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.55, max: 1.0 } },
      { path: 'materials.ground.restitution', distribution: { type: 'uniform', min: 0, max: 0.3 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    peakAccel: { label: 'Peak COM acceleration', unit: 'm/s²', expr: M('maxAcceleration') },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 25 } },
    { id: 'upright', label: 'Stays upright', goal: 'maximize', weight: 0.5, expr: gated(meanOver(M('uprightness')), 6), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(progress, 14),
  disqualify: [leftWorld(-1.5), launched(4)],
  difficultyLevels: [
    { id: 'boulder-field', label: 'Boulder field (±40 cm)', patch: { terrain: [{ id: 'rough', label: 'Rough ground', shape: { type: 'heightfield', heights: roughHeights(0.75, 1.3), spacing: SPACING }, pose: { x: X0, y: 0, angle: 0 }, material: 'ground' }, slab('bedrock', -6, 48, -1.2, 0.5), endWall(46)] } },
    { id: 'small', label: 'Compact class (≤ 25 kg, 2 motors)', patch: { build: { limits: { maxMass: 25, maxMotors: 2, maxMotorTorque: 50 } } } },
  ],
  reference: {
    baselineFitness: 0.1009,
    targetFitness: 0.1965,
    notes: "challenge-lab GA 10x24: cam/wheel crawlers cover ~5 m of the rough ground but tumble (upright bonus ~0.1); a 2-wheel cart with 0.3 m wheels, or a base with a fast-spinning arm (cartwheeling), crosses the field (success).",
  },
});
