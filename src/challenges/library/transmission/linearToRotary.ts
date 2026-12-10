import {
  abs, box, define, div, fractionWhere, gt, jp, js, machineOutside, mats, min, mul, passiveBuild, pose, rig, shaft, sign, v,
} from './kit';

const out = jp('output');
const net = abs(out);
/** Fraction of the run the flywheel turns in its net direction at > 0.3 rad/s. */
const forward = mul(fractionWhere(gt(mul(js('output'), sign(out)), 0.3)), min(1, div(net, 25)));
const flywheel = shaft({ id: 'output', x: 0, y: 1, radius: 0.2, mass: 6, pin: 0.15, load: { viscous: 0.6, coulomb: 1.5 }, label: 'Flywheel' });

/**
 * Linear → rotary (the steam-engine problem). A piston is driven back and forth
 * by the challenge; the invention must turn it into continuous one-way
 * rotation of a loaded flywheel. Rocking the flywheel back and forth earns
 * nothing: the score is the NET rotation.
 */
export const transLinearToRotary = define({
  id: 'trans-linear-to-rotary',
  title: 'Piston to Flywheel',
  summary: 'Turn a reciprocating piston into continuous one-way rotation of a loaded flywheel.',
  description:
    'A piston on the right is driven back and forth by the challenge (±0.22 m at 0.6 Hz, unstoppable). A 6 kg ' +
    'flywheel on a fixed axle on the left carries a friction and viscous load. Build a passive linkage (no motors) — ' +
    'typically a connecting rod from the piston pin to a crank on the flywheel — that makes the flywheel turn ' +
    'continuously in ONE direction. Back-and-forth rocking cancels out: the score is the net rotation of the flywheel ' +
    '(either direction), plus the fraction of time it turns steadily in that direction. Dead centres are the main ' +
    'difficulty: crank length, rod length and flywheel inertia all matter. Solved with 8 net revolutions and steady ' +
    'forward rotation for 70% of the run.',
  category: 'transmission',
  tags: ['slider-crank', 'linear-to-rotary', 'flywheel', 'steam-engine'],
  difficulty: 3,
  visual: {
    description: 'A heavy steel flywheel on the left, a piston sliding in a cylinder on the right, both on a cast base.',
    camera: { center: v(0.6, 1), width: 4.5 },
    accent: '#c96a3a',
  },
  world: { bounds: { min: v(-3, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(7, 0.4), pose: pose(0.5, -0.2), material: 'ground' }],
  ...rig(flywheel, {
    objects: [{
      id: 'piston', label: 'Driven piston', body: 'kinematic', material: 'steel', shapes: [box(0.3, 0.2)], pose: pose(1.1, 1),
      motion: { type: 'oscillate', axis: v(1, 0), amplitude: 0.22, frequency: 0.6 },
    }],
    mounts: [{ id: 'piston-pin', label: 'Piston wrist pin', on: 'piston', position: v(-0.15, 0), allowedJoints: ['revolute', 'distance'], capacity: 2 }],
  }),
  regions: [],
  build: passiveBuild({ spawn: pose(0.3, 1), envelope: { min: v(-0.6, 0.3), max: v(1.0, 1.7) }, maxParts: 8, maxMass: 25 }),
  simulation: { duration: 16, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'objects[piston].motion.frequency', distribution: { type: 'uniform', min: 0.5, max: 0.75 } },
      { path: 'joints[output].load.coulomb', distribution: { type: 'uniform', min: 0.8, max: 2.5 } },
    ],
  },
  metrics: {
    revs: { label: 'Net flywheel revolutions', unit: 'rev', expr: div(net, 6.2832) },
    forward: { label: 'Steady forward fraction (× net rotation progress up to 25 rad)', expr: forward },
    perStroke: { label: 'Revolutions per piston cycle', expr: div(div(net, 6.2832), 9.6) },
  },
  objectives: [
    { id: 'net', label: 'Net flywheel rotation', unit: 'rad', goal: 'maximize', weight: 3, expr: min(net, 70), normalize: { worst: 0, best: 55 } },
    { id: 'steady', label: 'Steady forward rotation', goal: 'maximize', weight: 1, expr: forward, normalize: { worst: 0, best: 0.85 } },
  ],
  success: { op: 'and', args: [gt(net, 50.3), gt(forward, 0.7)] },
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 3.5, 3.5) }],
  reference: {
    baselineFitness: 0.036,
    targetFitness: 1.0,
    notes:
      'challenge-lab 20 gens x 32 (seed 1, 2026-12-10): 0.036 -> 0.975, solved at generation 8 (72% valid at gen 0). A hand-built slider-crank (0.22 m crank welded to the hub = half the piston stroke, 0.95 m rod to the wrist pin) scores 1.0 on every variation (references.test.ts).',
  },
});
