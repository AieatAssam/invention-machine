import { endWall, gated, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, ge, leftWorld, meanOver, progress, round3, slab, spec } from './kit';

/** Floor profile of the winding duct (piecewise linear). */
const PROFILE: [number, number][] = [[-6, 0], [3, 0], [6, 0.8], [8, 0.8], [10.5, 0.1], [12.5, 0.1], [15, 0.9], [30, 0.9]];
function floorAt(x: number): number {
  for (let i = 1; i < PROFILE.length; i++) {
    const [x0, y0] = PROFILE[i - 1], [x1, y1] = PROFILE[i];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return PROFILE[PROFILE.length - 1][1];
}
const SP = 0.25;
const heights = Array.from({ length: 145 }, (_, i) => round3(floorAt(-6 + i * SP)));
/** Ceiling: the floor shifted up by the clearance, from the entrance (x = 2.6) to the exit (x = 19). */
function ceiling(clear: number) {
  const pts = [];
  for (let x = 2.6; x <= 19.001; x += 0.2) pts.push({ x: round3(x), y: round3(floorAt(x) + clear) });
  return pts;
}
const CLEAR = 0.72;

export const locoTunnel = spec({
  id: 'loco-tunnel',
  title: 'Winding Duct',
  summary: 'Squeeze through a 72 cm high duct that climbs, dips and climbs again over 16 m.',
  description:
    'A narrow duct only 72 cm high winds up a 15° ramp, down into a dip and up again. The ceiling follows the floor, so tall ' +
    'machines jam at every change of slope and long rigid machines wedge at the crests and troughs. Score: forward progress of ' +
    'the whole machine (smaller of the advance of the rearmost point and of the centre of mass) plus a small bonus for staying ' +
    'upright (scaled by progress, so standing still earns nothing). Solved when the rearmost point of the machine reaches the final level section (x ≥ 16 m). The build envelope is ' +
    'only 65 cm tall. Variations change floor grip and gravity. Leaving the world disqualifies.',
  category: 'locomotion',
  tags: ['tunnel', 'confined', 'compact', 'terrain'],
  difficulty: 3,
  visual: { description: 'A dark corrugated-metal duct snaking up and down through the ground.', camera: { center: { x: 9, y: 0.8 }, width: 20 }, accent: '#7a8794' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 30, y: 8 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#6a6258' },
    duct: { friction: 0.5, restitution: 0.05, density: 1000, color: '#59636e' },
  },
  terrain: [
    { id: 'duct-floor', shape: { type: 'heightfield', heights, spacing: SP }, pose: { x: -6, y: 0, angle: 0 }, material: 'ground' },
    slab('bedrock', -6, 30, -1.5, 0.5),
    endWall(28, 0.9),
    { id: 'duct-ceiling', label: 'Duct ceiling', shape: { type: 'polyline', points: ceiling(CLEAR) }, pose: { x: 0, y: 0, angle: 0 }, material: 'duct' },
  ],
  regions: [{ id: 'exit', label: 'Final level', role: 'target', shape: { type: 'box', width: 3, height: CLEAR }, pose: { x: 17.5, y: 0.9 + CLEAR / 2, angle: 0 } }],
  build: {
    spawn: { x: 1.2, y: 0.33, angle: 0 },
    envelope: { min: { x: -0.2, y: 0.0 }, max: { x: 2.4, y: 0.65 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 4, maxMotorTorque: 80, maxMotorSpeed: 12, maxPower: 800 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.6 },
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.55, max: 1.0 } },
      { path: 'materials.duct.friction', distribution: { type: 'uniform', min: 0.2, max: 0.8 } },
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -10.5, max: -9.2 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    upright: { label: 'Mean uprightness', expr: meanOver(M('uprightness')) },
    rearX: { label: 'Final rearmost point', unit: 'm', expr: M('minX') },
    energy: { label: 'Actuator energy', unit: 'J', expr: M('energyUsed') },
  },
  objectives: [
    { id: 'distance', label: 'Distance through the duct', unit: 'm', goal: 'maximize', weight: 4, expr: progress, normalize: { worst: 0, best: 16 } },
    { id: 'upright', label: 'Stays upright', goal: 'maximize', weight: 0.4, expr: gated(meanOver(M('uprightness')), 6), normalize: { worst: 0, best: 1 } },
  ],
  success: and(ge(M('minX'), 16), ge(progress, 14)),
  disqualify: [leftWorld(-1.2)],
  difficultyLevels: [
    { id: 'tight', label: 'Tight duct (55 cm)', patch: { terrain: [{ id: 'duct-floor', shape: { type: 'heightfield', heights, spacing: SP }, pose: { x: -6, y: 0, angle: 0 }, material: 'ground' }, slab('bedrock', -6, 30, -1.5, 0.5), endWall(28, 0.9), { id: 'duct-ceiling', label: 'Duct ceiling', shape: { type: 'polyline', points: ceiling(0.55) }, pose: { x: 0, y: 0, angle: 0 }, material: 'duct' }], regions: [{ id: 'exit', label: 'Final level', role: 'target', shape: { type: 'box', width: 3, height: 0.55 }, pose: { x: 17.5, y: 1.175, angle: 0 } }], build: { envelope: { min: { x: -0.2, y: 0 }, max: { x: 2.4, y: 0.5 } }, spawn: { x: 1.2, y: 0.25, angle: 0 } } } },
  ],
  reference: {
    baselineFitness: 0.1213,
    targetFitness: 0.1925,
    notes: "challenge-lab GA 10x24: small low wheel-and-beam crawlers (< 5 kg) get into the duct and stall at the first ramp crest; a 2-wheel cart that fits the 65 cm envelope drives through (fitness 0.88).",
  },
});
