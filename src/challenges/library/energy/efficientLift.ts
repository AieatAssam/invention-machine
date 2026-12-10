import {
  add, and, box, define, delta, div, gt, heldFor, iff, jp, lt, m, machineOutside, mats, max, maxOver, min, mul, neg, pose, v,
} from '../transmission/kit';

const PAYLOAD = 30;
/** Payload block with a lifting lug on its left side (0.24 m of clearance underneath, so arms can push it up). */
const PAYLOAD_SHAPES = [box(0.35, 0.3), { type: 'box' as const, width: 0.35, height: 0.06, offset: { x: -0.3, y: 0.12, angle: 0 } }];
const lift = jp('hoist');
const useful = mul(PAYLOAD * 9.81, lift);
/** Energy put in: motor energy plus any potential energy the machine itself gave up (falling counterweights are not free). */
const input = add(m('energyUsed'), max(0, neg(delta(m('potentialEnergy')))));
const efficiency = iff(lt(lift, 0.3), 0, min(div(useful, max(input, 10)), 1.5));

/**
 * Minimise energy during lifting: raise a 30 kg payload 1.2 m and keep it
 * there. Efficiency = m·g·h ÷ (motor energy + machine potential energy lost),
 * so dropping a counterweight to do the work is accounted for.
 */
export const energyEfficientLift = define({
  id: 'energy-efficient-lift',
  title: 'Efficient Hoist',
  summary: 'Raise a 30 kg payload 1.2 m in its guide using as little energy as possible.',
  description:
    'A 30 kg payload rests at the bottom of a vertical guide (hook on top, a lifting lug on its left side, 1.4 m of travel). Build a lifting machine ' +
    '(up to 2 motors) on the three anchors and raise the payload at least 1.2 m, then hold it. Efficiency is useful ' +
    'work m·g·h ÷ energy in, where energy in = actuator energy (Σ|τ·Δθ|, so braking and back-driving cost too) + any ' +
    'potential energy your machine loses (a falling counterweight is not free energy, but a balanced counterweight ' +
    'reduces the torque — and the losses — of the lift). Scored on final lift, on the highest lift reached (partial credit), on efficiency (counted once the payload ' +
    'is 0.3 m up), and on holding it. The lug has 0.24 m of clearance underneath, so a plate or arm can push the payload up from below; ' +
    'a lift rig must also hold the payload (a motor that stops lets it sink). Solved when the payload is held above 1.2 m for 2 s with efficiency ≥ 0.55.',
  category: 'energy',
  tags: ['lifting', 'efficiency', 'counterweight', 'hoist'],
  difficulty: 3,
  visual: { description: 'A heavy payload at the foot of a tall guide rail; three anchor plates on the floor beside it.', camera: { center: v(0.4, 1.2), width: 5 }, accent: '#d85ab8' },
  world: { bounds: { min: v(-4, -1), max: v(4, 5) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(8, 0.5), pose: pose(0, -0.25), material: 'ground' }],
  objects: [{ id: 'payload', label: 'Payload (30 kg)', body: 'dynamic', material: 'steel', mass: PAYLOAD, shapes: PAYLOAD_SHAPES, pose: pose(1.2, 0.15), tags: ['load'] }],
  joints: [{ id: 'hoist', kind: 'prismatic', a: 'ground', b: 'payload', anchorA: v(1.2, 0.15), anchorB: v(0, 0), axis: v(0, 1), limits: [0, 1.4], load: { coulomb: 10 } }],
  regions: [],
  mounts: [
    { id: 'hook', label: 'Payload hook', on: 'payload', position: v(0, 0.15), allowedJoints: ['revolute', 'distance', 'spring'], capacity: 2 },
    { id: 'anchor-1', label: 'Anchor 1', on: 'ground', position: v(-0.8, 0.06), allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 3 },
    { id: 'anchor-2', label: 'Anchor 2', on: 'ground', position: v(0, 0.06), allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 3 },
    { id: 'anchor-3', label: 'Anchor 3', on: 'ground', position: v(0.6, 0.06), allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 3 },
  ],
  build: {
    spawn: pose(0.2, 1), envelope: { min: v(-1.4, 0.03), max: v(1.5, 2.2) },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight', 'cam'], allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
    allowedControllers: ['constant', 'oscillator', 'sequence'],
    allowMotors: true, allowSensors: false, allowGears: false,
    limits: { maxParts: 12, maxJoints: 18, maxMass: 60, maxMotors: 2, maxMotorTorque: 600, maxMotorSpeed: 3, maxPower: 500, maxSprings: 3 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [{ path: 'objects[payload].mass', distribution: { type: 'uniform', min: 26, max: 36 } }],
  },
  metrics: {
    lift: { label: 'Final lift', unit: 'm', expr: lift },
    useful: { label: 'Useful work m·g·h', unit: 'J', expr: useful },
    input: { label: 'Energy in (motors + machine PE lost)', unit: 'J', expr: input },
    efficiency: { label: 'Lift efficiency', expr: efficiency },
  },
  objectives: [
    { id: 'lift', label: 'Final lift', unit: 'm', goal: 'maximize', weight: 2, expr: min(lift, 1.3), normalize: { worst: 0, best: 1.25 } },
    { id: 'peak', label: 'Highest lift reached', unit: 'm', goal: 'maximize', weight: 1, expr: min(maxOver(lift), 1.3), normalize: { worst: 0, best: 1.25 } },
    { id: 'efficiency', label: 'Lift efficiency', goal: 'maximize', weight: 2, expr: min(efficiency, 1), normalize: { worst: 0, best: 0.8 } },
    { id: 'hold', label: 'Held above 1.2 m for 2 s', goal: 'maximize', weight: 1, expr: { op: 'num', args: [heldFor(2, gt(lift, 1.2))] }, normalize: { worst: 0, best: 1 } },
  ],
  success: and(heldFor(2, gt(lift, 1.2)), gt(efficiency, 0.55)),
  penalties: [],
  disqualify: [{ id: 'out-of-bounds', label: 'Machine left the site', when: machineOutside(-3.8, -0.5, 3.8, 4.8) }],
  difficultyLevels: [
    { id: 'heavy', label: 'Heavy payload (50 kg)', patch: { objects: [{ id: 'payload', label: 'Payload (50 kg)', body: 'dynamic', material: 'steel', mass: 50, shapes: PAYLOAD_SHAPES, pose: pose(1.2, 0.15), tags: ['load'] }] } },
  ],
  reference: {
    baselineFitness: 0.0053,
    targetFitness: 0.424,
    notes:
      'Redesigned 2026-12-10. Proven by a hand-built reference (references.test.ts): a 6 kg plate on a vertical prismatic joint from anchor 3 ' +
      'pushes the lug up from below; a position servo at 0.933 of the 0–1.5 m slide (speed cap 0.3 m/s) lifts the 30 kg payload to 1.29 m and holds it, ' +
      'efficiency 0.61–0.71 over the three variations. Spec changes: efficiency threshold 0.6 → 0.55 (the simple jack measures 0.61 at worst, too close to 0.6), ' +
      'lug clearance and hold requirement described in the brief. GA 20×32 seed 1: 0.005 → 0.424, no success.',
  },
});
