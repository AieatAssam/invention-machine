import {
  abs, add, and, box, define, delta, div, gt, iff, integral, jp, js, lt, m, machineOutside, mats, max, min, mul, neg, pose, rig, shaft, v,
} from '../transmission/kit';

const TAU_IN = 15;
const C_OUT = 1.5;
/** Input work: the drive is a constant 15 N·m torque source (its speed target is never reached), so W_in = τ·θ_in. Machine PE loss is added. */
const workIn = add(mul(TAU_IN, max(jp('input'), 0)), max(0, neg(delta(m('potentialEnergy')))));
/** Output work dissipated in the output's viscous brake: ∫ c·ω² dt. */
const workOut = integral(mul(C_OUT, js('output'), js('output')));
const efficiency = iff(lt(abs(jp('output')), 10), 0, min(div(workOut, max(workIn, 1)), 1.2));

const input = shaft({ id: 'input', x: 0, y: 1, radius: 0.12, mass: 4, pin: 0.12, drive: { speed: 60, maxTorque: TAU_IN }, label: 'Input (15 N·m)' });
const output = shaft({ id: 'output', x: 0.6, y: 1, radius: 0.12, mass: 4, pin: 0.12, load: { viscous: C_OUT }, label: 'Output brake' });

/**
 * Maximise transmission efficiency: a constant-torque input and a viscous
 * brake on the output. Efficiency = brake work ÷ input work; friction slip,
 * rattling linkages and energy left spinning in the mechanism all lose.
 */
export const energyTransmissionEfficiency = define({
  id: 'energy-transmission-efficiency',
  title: 'Efficient Transmission',
  summary: 'Deliver as much of a constant-torque input\'s work as possible into a braked output shaft.',
  description:
    'The input shaft is driven by a constant 15 N·m torque (its 60 rad/s speed target is never reached under load, ' +
    'so input work is exactly 15 N·m × input angle). The output shaft, 0.6 m away, is braked by a viscous load ' +
    '(1.5 N·m·s), whose absorbed work ∫c·ω²dt is the useful output. Build a passive transmission (no motors, no ' +
    'idealised gears): coupling rods, friction wheels, linkages. Efficiency = output work ÷ (input work + any ' +
    'potential energy your machine loses), counted once the output has turned 10 rad. Slipping wheels, flexing ' +
    'links and energy stored in a spinning mechanism are losses. Scored on efficiency, on net output rotation (partial credit for any drive at all) and on output power (like efficiency, only once ' +
    'the output has turned 10 rad: a rocking linkage that shakes the brake back and forth delivers no rotation). Solved at ' +
    '≥ 80% efficiency.',
  category: 'energy',
  tags: ['efficiency', 'transmission', 'coupling-rod', 'losses'],
  difficulty: 3,
  visual: { description: 'A torque-motor input shaft and a brake drum output shaft on a dynamometer bench.', camera: { center: v(0.3, 1), width: 3.5 }, accent: '#5a9ad8' },
  world: { bounds: { min: v(-3, -1), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(7, 0.4), pose: pose(0.5, -0.2), material: 'ground' }],
  ...rig(input, output, {
    mounts: [
      { id: 'frame-top', label: 'Frame pivot (top)', on: 'ground', position: v(0.3, 1.5), allowedJoints: ['revolute'], capacity: 2 },
      { id: 'frame-bottom', label: 'Frame pivot (bottom)', on: 'ground', position: v(0.3, 0.5), allowedJoints: ['revolute'], capacity: 2 },
    ],
  }),
  regions: [],
  build: {
    spawn: pose(0.3, 1), envelope: { min: v(-0.6, 0.25), max: v(1.2, 1.8) },
    allowedParts: ['beam', 'plate', 'wheel', 'cam', 'polygon'], allowedJoints: ['revolute', 'weld', 'distance'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 8, maxJoints: 12, maxMass: 20, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [{ path: 'joints[output].load.viscous', distribution: { type: 'uniform', min: 1.0, max: 2.5 } }],
  },
  metrics: {
    workIn: { label: 'Input work', unit: 'J', expr: workIn },
    workOut: { label: 'Output (brake) work', unit: 'J', expr: workOut },
    efficiency: { label: 'Efficiency', expr: efficiency },
    ratio: { label: 'Speed ratio', expr: div(jp('output'), jp('input')) },
  },
  objectives: [
    { id: 'efficiency', label: 'Transmission efficiency', goal: 'maximize', weight: 3, expr: min(efficiency, 1), normalize: { worst: 0, best: 0.9 } },
    { id: 'turned', label: 'Output rotation (partial credit)', unit: 'rad', goal: 'maximize', weight: 1, expr: min(abs(jp('output')), 40), normalize: { worst: 0, best: 40 } },
    { id: 'power', label: 'Mean output power (once turning)', unit: 'W', goal: 'maximize', weight: 1, expr: iff(lt(abs(jp('output')), 10), 0, min(div(workOut, 14), 200)), normalize: { worst: 0, best: 120 } },
  ],
  success: and(gt(efficiency, 0.8)),
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the bench', when: machineOutside(-2.5, -0.5, 3.5, 3.5) }],
  reference: {
    baselineFitness: 0.0149,
    targetFitness: 0.827,
    notes:
      'challenge-lab GA 20x32 (seed 1, 2026-12-10): 0.0149 -> 0.827, solved (robust mean 0.295 - not yet robust across shaft-distance variations). ' +
      'Before the power objective was gated on 10 rad of output rotation, a rocking linkage that never turned the output scored 0.215 at gen 0 from power alone. ' +
      'Reference (reference.test.ts): quartered twin coupling rods between the two cranks transmit full turns, fitness 1.0 in every variation.',
  },
});
