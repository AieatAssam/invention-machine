import {
  add, and, box, define, div, eventCount, gt, iff, jp, lt, machineOutside, mats, max, min, passiveBuild, pose, rig, shaft, std, v,
} from './kit';

const A = jp('piston-a');
const B = jp('piston-b');
const amp = min(std(A), std(B));
/** std(A + B) relative to the pistons' own motion: 0 = perfect anti-phase, ≈ 1 = in phase. Needs real motion. */
const phaseError = iff(lt(amp, 0.02), 1.5, div(std(add(A, B)), max(add(std(A), std(B)), 0.01), 1.5));
const strokes = min(eventCount(gt(A, 0.08)), eventCount(gt(B, 0.08)));

const input = shaft({ id: 'input', x: 0, y: 0.7, radius: 0.12, mass: 3, pin: 0.15, drive: { speed: 3, maxTorque: 120 }, label: 'Input' });
const piston = (id: string, x: number) => ({
  object: { id, label: `Piston ${id.slice(-1).toUpperCase()} (4 kg)`, body: 'dynamic' as const, material: 'steel', mass: 4, shapes: [box(0.22, 0.24)], pose: pose(x, 1.55), tags: ['piston'] },
  joint: { id, kind: 'prismatic' as const, a: 'ground', b: id, anchorA: v(x, 1.55), anchorB: v(0, 0), axis: v(0, 1), limits: [-0.2, 0.25] as [number, number], load: { viscous: 25 } },
  mount: { id: `${id}-pin`, label: `Piston ${id.slice(-1).toUpperCase()} pin`, on: id, position: v(0, -0.14), allowedJoints: ['revolute', 'distance'] as ('revolute' | 'distance')[], capacity: 2 },
});
const pa = piston('piston-a', -0.5);
const pb = piston('piston-b', 0.5);

/**
 * Synchronise two outputs in a fixed phase: two vertical pistons must stroke
 * in ANTI-phase (a boxer / walking-beam pattern) driven by one input shaft.
 * A rigid bar moving both together scores badly (in phase); independent
 * motions score middling.
 */
export const transTwinPistons = define({
  id: 'trans-twin-pistons',
  title: 'Anti-Phase Twin Pistons',
  summary: 'Drive two pistons from one shaft so that one rises exactly while the other falls, once per turn.',
  description:
    'One input shaft (3 rad/s, at most 120 N·m) sits below two vertical pistons 1 m apart (4 kg each, viscous load, ' +
    '±0.2 m travel). Build a passive mechanism (no motors) that strokes both pistons once per input turn in ' +
    'ANTI-phase: piston A up while piston B down. A walking beam on the central pivot, a two-throw crank, or a ' +
    'cam that lifts them alternately all work. Scored on the number of full strokes of the less active piston, the ' +
    'smaller of the two stroke amplitudes (std), and the phase error std(A + B) ÷ (std A + std B) — 0 for perfect ' +
    'anti-phase, about 1 when they move together. Solved with 6 strokes each, amplitude ≥ 5 cm and phase error < 0.25.',
  category: 'transmission',
  tags: ['synchronisation', 'walking-beam', 'phase', 'linkage'],
  difficulty: 3,
  visual: { description: 'Two steel pistons in vertical cylinders above a single drive shaft, with a rocking-beam pivot between them.', camera: { center: v(0, 1.2), width: 4 }, accent: '#d8a03a' },
  world: { bounds: { min: v(-3, -1), max: v(3, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'steel'),
  terrain: [{ id: 'floor', shape: box(6, 0.4), pose: pose(0, -0.2), material: 'ground' }],
  ...rig(input, {
    objects: [pa.object, pb.object],
    joints: [pa.joint, pb.joint],
    mounts: [
      pa.mount, pb.mount,
      { id: 'beam-pivot', label: 'Walking-beam pivot', on: 'ground', position: v(0, 1.2), allowedJoints: ['revolute'], capacity: 2 },
    ],
  }),
  regions: [],
  build: passiveBuild({ spawn: pose(0, 1), envelope: { min: v(-0.9, 0.2), max: v(0.9, 1.45) }, maxParts: 10, maxMass: 25 }),
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 3,
    params: [
      { path: 'objects[piston-a].mass', distribution: { type: 'uniform', min: 3, max: 6 } },
      { path: 'objects[piston-b].mass', distribution: { type: 'uniform', min: 3, max: 6 } },
      { path: 'joints[input].drive.speed', distribution: { type: 'uniform', min: 2.5, max: 3.5 } },
    ],
  },
  metrics: {
    strokes: { label: 'Strokes (less active piston)', expr: strokes },
    ampA: { label: 'Piston A std', unit: 'm', expr: std(A) },
    ampB: { label: 'Piston B std', unit: 'm', expr: std(B) },
    phaseError: { label: 'Phase error (0 = anti-phase)', expr: phaseError },
  },
  objectives: [
    { id: 'strokes', label: 'Full strokes (both pistons)', goal: 'maximize', weight: 2, expr: min(strokes, 8), normalize: { worst: 0, best: 7 } },
    { id: 'amplitude', label: 'Smaller stroke amplitude', unit: 'm', goal: 'maximize', weight: 1, expr: amp, normalize: { worst: 0, best: 0.08 } },
    { id: 'phase', label: 'Phase error', goal: 'minimize', weight: 2, expr: phaseError, normalize: { worst: 1.2, best: 0.1 } },
  ],
  success: and({ op: 'ge', args: [strokes, 6] }, gt(amp, 0.05), lt(phaseError, 0.25)),
  penalties: [],
  disqualify: [{ id: 'out-of-rig', label: 'Mechanism left the rig', when: machineOutside(-2.5, -0.5, 2.5, 3.5) }],
  reference: {
    baselineFitness: 0.0,
    targetFitness: 0.236,
    notes:
      'challenge-lab 10x24: 0.000 -> 0.236 (phase objective found first, strokes not yet). Clear gradient; no success in 10 generations.',
  },
});
