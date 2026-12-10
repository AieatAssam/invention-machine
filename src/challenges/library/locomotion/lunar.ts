import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, fractionWhere, ge, launched, leftWorld, lt, meanOver, progress, round3, slab, spec } from './kit';

const SP = 0.25, X0 = -6;
const CRATERS: [number, number, number][] = [[7, 1.6, 0.45], [13.5, 2.2, 0.6], [21, 1.4, 0.4], [27, 2.6, 0.7]];
/** Regolith plain with bowl-shaped craters and raised rims. */
function regolith(scale: number): number[] {
  const hs: number[] = [];
  for (let i = 0; i < 200; i++) {
    const x = X0 + i * SP;
    let h = 0;
    for (const [cx, r, d] of CRATERS) {
      const u = Math.abs(x - cx) / r;
      if (u < 1) h += -d * (1 - u * u) + 0.25 * d * u * u * u * u; // bowl, rising to a rim
      else if (u < 1.5) h += 0.25 * d * (1 - (u - 1) / 0.5) ** 2; // outer rim slope
    }
    hs.push(round3(h * scale));
  }
  return hs;
}

export const locoLunar = spec({
  id: 'loco-lunar',
  title: 'Lunar Rover',
  summary: 'Travel as far as possible across a cratered plain in lunar gravity (1.62 m/s²).',
  description:
    'Gravity is one sixth of Earth\'s, so wheels have little normal force to push against and every bump becomes a long ballistic ' +
    'hop. The regolith plain is broken by four craters up to 70 cm deep with raised rims. Bounding and hopping gaits that ' +
    'exploit the long flight time can beat rolling — but launching too high disqualifies (lowest point more than 4 m up), and ' +
    'a machine that tumbles loses the uprightness bonus. Score: forward progress of the whole machine (smaller of the advance ' +
    'of the rearmost point and of the centre of mass) and staying upright (scaled by progress, so standing still earns nothing). Solved when the machine advances 16 m in 18 s. ' +
    'Variations change gravity between 1.3 and 1.9 m/s² and the regolith grip.',
  category: 'locomotion',
  tags: ['low-gravity', 'moon', 'hopping', 'craters'],
  difficulty: 2,
  visual: { description: 'A grey, dusty lunar plain with crisp-rimmed craters under a black sky.', camera: { center: { x: 10, y: 1.5 }, width: 26 }, accent: '#c9c9c9' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 44, y: 16 } }, gravity: { x: 0, y: -1.62 } },
  materials: { regolith: { friction: 0.7, restitution: 0.1, density: 1500, color: '#9b9b98' } },
  terrain: [
    { id: 'plain', label: 'Regolith', shape: { type: 'heightfield', heights: regolith(1), spacing: SP }, pose: { x: X0, y: 0, angle: 0 }, material: 'regolith' },
    slab('bedrock', -6, 44, -1.5, 0.5, 'regolith'),
    endWall(42, 0, 'regolith'),
  ],
  build: {
    spawn: { x: 1.4, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 2.8, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 80, maxMotors: 4, maxMotorTorque: 60, maxMotorSpeed: 12, maxPower: 600 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 1.5 },
  variations: {
    count: 4,
    params: [
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -1.9, max: -1.3 } },
      { path: 'materials.regolith.friction', distribution: { type: 'uniform', min: 0.5, max: 0.9 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    airborne: { label: 'Fraction of time fully airborne', expr: fractionWhere(lt(M('groundContacts'), 1)) },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    peakHeight: { label: 'Highest lowest-point (hop height)', unit: 'm', expr: { op: 'maxOver', args: [M('minY')] } },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 28 } },
    { id: 'upright', label: 'Stays upright', goal: 'maximize', weight: 0.6, expr: gated(meanOver(M('uprightness')), 6), normalize: { worst: 0, best: 1 } },
  ],
  success: ge(progress, 16),
  disqualify: [leftWorld(-1.2), launched(4)],
  difficultyLevels: [
    { id: 'deep-craters', label: 'Deep craters (×1.8)', patch: { terrain: [{ id: 'plain', label: 'Regolith', shape: { type: 'heightfield', heights: regolith(1.8), spacing: SP }, pose: { x: X0, y: 0, angle: 0 }, material: 'regolith' }, slab('bedrock', -6, 44, -1.8, 0.5, 'regolith'), endWall(42, 0, 'regolith')] } },
    { id: 'asteroid', label: 'Asteroid (g = 0.6 m/s²)', patch: { world: { gravity: { x: 0, y: -0.6 } } } },
  ],
  reference: {
    baselineFitness: 0.2123,
    targetFitness: 0.2867,
    notes: "challenge-lab GA 10x24: bouncy multi-part crawlers cover ~9 m in low gravity but end inverted (upright bonus ~0); a low 2-wheel cart drives across (success).",
  },
});
