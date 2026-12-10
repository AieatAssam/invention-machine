import type { TerrainSpec } from '../locomotion/kit';
import { ALL_JOINTS, M, NO_WHEEL_PARTS, and, clamp, div, ge, le, launched, leftWorld, meanOver, mul, progress, spec, sub } from '../locomotion/kit';

/** A long straight incline descending to the right at `deg`, its surface passing through (0, 0). */
function incline(deg: number): TerrainSpec[] {
  const th = (deg * Math.PI) / 180, W = 44, H = 1, xm = 15;
  const cx = xm - Math.sin(th) * H / 2, cy = -xm * Math.tan(th) - Math.cos(th) * H / 2;
  return [
    { id: 'incline', label: `${deg}° incline`, shape: { type: 'box', width: W / Math.cos(th), height: H }, pose: { x: Math.round(cx * 1000) / 1000, y: Math.round(cy * 1000) / 1000, angle: -th }, material: 'ground' },
    { id: 'end-wall', shape: { type: 'box', width: 1, height: 10 }, pose: { x: 35, y: -36 * Math.tan(th), angle: 0 }, material: 'ground' },
  ];
}
const upright = meanOver(M('uprightness'));
/** Distance that only counts while the main body stays steady: tumbling / rolling bodies earn nothing here. */
/** Steps: rising edges of "exactly one part on the ground" (double → single support). A rigid slider or roller never changes support. */
const steps = { op: 'eventCount', args: [{ op: 'eq', args: [M('groundContacts'), 1], tol: 0.1 }] };
const walked = mul(progress, clamp(div(sub(upright, 0.2), 0.5), 0, 1), clamp(div(steps, 12), 0, 1));

export const roboPassiveWalker = spec({
  id: 'robo-passive-walker',
  title: 'Passive Dynamic Walker',
  summary: 'With no motors at all, walk 4 m down a gentle 4° slope on legs, powered only by gravity.',
  description:
    'Passive dynamic walkers (McGeer, 1990) walk down shallow slopes with no motors or control: gravity supplies the energy, ' +
    'and the swing of the legs is set purely by their geometry and mass distribution. The simplest is the rimless wheel: a hub with ' +
    'a ring of spoke legs that vaults from one leg to the next, which keeps a steady torso if the torso hangs from the hub. Build one: motors and round parts ' +
    'are forbidden (beams, plates, polygons; hinges, sliders, welds, springs and links allowed). The slope is 4° — too ' +
    'shallow for anything to slide, so the machine has to rock and step. A gentle 20 N·s nudge starts it moving at t = 0. ' +
    'Score: distance travelled down the slope by the whole machine (smaller of the advance of the rearmost point and of the ' +
    'centre of mass), distance covered with a steady torso while actually stepping (zero for a body that tumbles, rolls or slides without ' +
    'changing its ground support; full credit needs ≥ 12 steps, counted as changes from several to exactly one part on the ground), and how upright the main ' +
    '(heaviest) body stays, scaled by the fraction of 4 m covered so that standing still earns nothing. The machine must weigh at least 10 kg so ' +
    'the start nudge cannot simply launch it, and no part may ever exceed 4 m/s (no runaway rolling). Solved after 4 m with the main ' +
    'body averaging uprightness ≥ 0.6, at least 12 steps and no part faster than 4 m/s. Variations change the slope friction and the size of the nudge.',
  category: 'robotics',
  tags: ['passive', 'walking', 'no-motors', 'gravity'],
  difficulty: 4,
  visual: { description: 'A long, smooth ramp descending gently to the right, marked every metre.', camera: { center: { x: 8, y: -0.3 }, width: 18 }, accent: '#6aa36f' },
  world: { bounds: { min: { x: -6, y: -6 }, max: { x: 36, y: 8 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.8, restitution: 0.02, density: 1000, color: '#6f7d5c' } },
  terrain: incline(4),
  build: {
    spawn: { x: 1.4, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: -0.3 }, max: { x: 2.8, y: 1.6 } },
    allowedParts: NO_WHEEL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, minMass: 10, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 6, maxSpringStiffness: 5000 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.5 },
  events: [{ at: 0, type: 'impulse', target: 'machine', impulse: { x: 20, y: 0 } }],
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
      { path: 'events[0].impulse.x', distribution: { type: 'uniform', min: 12, max: 30 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance down the slope', unit: 'm', expr: progress },
    upright: { label: 'Mean uprightness of the main body', expr: upright },
    meanSpeed: { label: 'Mean speed', unit: 'm/s', expr: div(progress, { op: 'const', name: 'duration' }) },
    steps: { label: 'Steps (double → single support)', expr: steps },
    maxSpeed: { label: 'Fastest part speed', unit: 'm/s', expr: M('maxSpeed') },
    descent: { label: 'Height lost', unit: 'm', expr: { op: 'neg', args: [{ op: 'delta', args: [M('comY')] }] } },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 1.5, expr: progress, normalize: { worst: 0, best: 8 } },
    { id: 'walked', label: 'Distance with a steady torso', unit: 'm', goal: 'maximize', weight: 2, expr: walked, normalize: { worst: 0, best: 6 } },
    { id: 'posture', label: 'Steady torso (× fraction of 4 m)', goal: 'maximize', weight: 1.5, expr: mul(upright, clamp(div(progress, 4), 0, 1)), normalize: { worst: 0, best: 1 } },
  ],
  success: and(ge(progress, 4), ge(upright, 0.6), ge(steps, 12), le(M('maxSpeed'), 4)),
  disqualify: [leftWorld(), launched(2)],
  difficultyLevels: [
    { id: 'shallow', label: 'Shallower slope (2.5°)', patch: { terrain: incline(2.5) } },
    { id: 'rigid', label: 'No springs', patch: { build: { allowedJoints: ['revolute', 'prismatic', 'weld', 'distance'], limits: { maxSprings: 0 } } } },
  ],
  reference: {
    baselineFitness: 0.08,
    targetFitness: 0.999,
    notes: "Proven 2026-12-10 (robotics Part 6) by a hand-built rimless wheel with a hanging torso (robotics/reference.test.ts): 10 welded 40 cm spoke legs on a 1 kg hub, a 9 kg torso plate pinned at the hub, 19.6 kg in all, parameters rounded to 3 decimals. Nominal: 15.9 m, 64 steps, uprightness 0.998, top speed 1.96 m/s, fitness 0.999. Variations 1-4: 16.2-16.8 m, 65-68 steps, all succeed (robust worst fitness 0.998). Shallow (2.5°) level 10.9 m, rigid level 15.9 m, both succeed. With 8 spokes the vault-over margin is knife-edge (it stalls after 2.8 m once rounded); 10-12 spokes are robust. Spec history: success 8 m → 1.5 m (earlier pass, when no walker was known) → 4 m with ≥ 12 steps (was ≥ 10), so that a few stumbling steps no longer pass; distance normalisation 0-4 → 0-8 m, walked 0-3 → 0-6 m with steps scaled by 12, posture scaled by the fraction of 4 m; the description now names the rimless wheel. Build envelope floor y = −0.3 m (fixed earlier: the slope lies below y = 0). Rejected: a single octagon polygon wheel with the same torso (0.3 m, no steps) and the bare rimless wheel without a torso (the hub tumbles, uprightness ≈ 0). Evolution, 20 gens (pop 32, seed 1): 0.080 → 0.336, not solved.",
  },
});
