import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, ge, heldFor, iff, launched, leftWorld, maxOver, min, progress, slab, spec, timeWhere } from '../locomotion/kit';

const EXIT = 6.6; // rear of the machine must be past the passage (ends at x = 6.5)
const HIGH = 1.7;
const past = ge(M('minX'), EXIT);
const tall = and(past, ge(M('maxY'), HIGH));
/** Stepping stone: the highest the machine top ever got while the whole machine was past the passage (a raised arm counts even if it does not stay up). */
const peakReach = maxOver(iff(past, M('maxY'), 0));

export const roboShapeShifter = spec({
  id: 'robo-shape-shifter',
  title: 'Shape-Shifter',
  summary: 'Squeeze under a 50 cm passage, then unfold to reach a mark 1.7 m high on the other side and hold it.',
  description:
    'The machine is built inside a low 45 cm envelope and must first crawl or drive through a 2.5 m long passage only 50 cm ' +
    'high. Beyond it, the task is to reach up: the top of the machine has to stand at least 1.7 m above the floor — nearly four ' +
    'times its built height — while the whole machine is past the passage. That needs a mechanism that changes shape: a ' +
    'scissor lift, a telescoping prismatic mast, an unfolding arm or a linkage that erects itself. Score: progress through the ' +
    'passage (whole machine), the final height of the machine top once past the passage, the highest it ever reached there (a ' +
    'stepping stone: a raised arm counts even if it falls back), and the time spent standing tall there. ' +
    'Solved when the machine stands ≥ 1.7 m tall past the passage for 2 continuous seconds. Jumping does not help: the lowest ' +
    'point may never be more than 1 m above the floor. Variations change grip and gravity.',
  category: 'robotics',
  tags: ['reconfigurable', 'shape-changing', 'folding', 'multi-phase'],
  difficulty: 4,
  visual: { description: 'A low concrete culvert opening onto a yard with a bright target mark painted high on a post.', camera: { center: { x: 5.5, y: 1.2 }, width: 14 }, accent: '#7f5fbf' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 20, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#776f64' },
    concrete: { friction: 0.7, restitution: 0.05, density: 2400, color: '#9a9a96' },
  },
  terrain: [
    slab('floor', -6, 20, 0),
    { id: 'passage-roof', label: 'Passage roof (50 cm clearance)', shape: { type: 'box', width: 2.5, height: 2.5 }, pose: { x: 5.25, y: 0.5 + 1.25, angle: 0 }, material: 'concrete' },
    endWall(18),
  ],
  regions: [
    { id: 'mark', label: 'High mark', role: 'target', shape: { type: 'box', width: 4, height: 0.6 }, pose: { x: 9, y: HIGH + 0.3, angle: 0 } },
    { id: 'passage', label: 'Passage', role: 'info', shape: { type: 'box', width: 2.5, height: 0.5 }, pose: { x: 5.25, y: 0.25, angle: 0 } },
  ],
  build: {
    spawn: { x: 1.5, y: 0.22, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3.0, y: 0.45 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 60, maxMotors: 5, maxMotorTorque: 150, maxMotorSpeed: 8, maxPower: 1200 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.5 },
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
      { path: 'world.gravity.y', distribution: { type: 'uniform', min: -10.5, max: -9.2 } },
    ],
  },
  metrics: {
    distance: { label: 'Progress (whole machine)', unit: 'm', expr: progress },
    finalTop: { label: 'Final height of the machine top', unit: 'm', expr: M('maxY') },
    tallTime: { label: 'Time standing tall past the passage', unit: 's', expr: timeWhere(tall) },
    peakReach: { label: 'Highest reach past the passage', unit: 'm', expr: peakReach },
    firstTall: { label: 'First stood tall at', unit: 's', expr: { op: 'firstTime', args: [tall] } },
  },
  objectives: [
    { id: 'through', label: 'Through the passage', unit: 'm', goal: 'maximize', weight: 2, expr: min(progress, 6), normalize: { worst: 0, best: 5.5 } },
    { id: 'reach', label: 'Height reached past the passage', unit: 'm', goal: 'maximize', weight: 2, expr: iff(past, M('maxY'), 0), normalize: { worst: 0.3, best: HIGH } },
    { id: 'peak', label: 'Highest reach past the passage (shaping)', unit: 'm', goal: 'maximize', weight: 1, expr: min(peakReach, HIGH), normalize: { worst: 0.45, best: HIGH } },
    { id: 'hold', label: 'Time standing tall', unit: 's', goal: 'maximize', weight: 1, expr: timeWhere(tall), normalize: { worst: 0, best: 6 } },
  ],
  success: heldFor(2, tall),
  disqualify: [leftWorld(-0.8), launched(1)],
  difficultyLevels: [
    { id: 'higher', label: 'Higher mark (2.2 m)', patch: { success: heldFor(2, and(past, ge(M('maxY'), 2.2))) } },
    { id: 'lean', label: 'Lean build (≤ 25 kg, 3 motors)', patch: { build: { limits: { maxMass: 25, maxMotors: 3 } } } },
  ],
  reference: {
    baselineFitness: 0.288,
    targetFitness: 1.0,
    notes: "challenge-lab GA 20x32 (seed 1): 0.346 -> 0.418 before / 0.288 -> 0.363 after adding the peak-reach stepping stone (2026-12-10): low wheeled crawlers get through the 50 cm passage and the best swing a part up to 0.56 m, but none erects a mast in 20 generations. Reference (reference.test.ts): a cart with a 1.6 m mast folded on a position-controlled hinge, sequenced to drive 8 s and then raise it, stands 1.83 m tall (fitness 1.0 in every variation) - the problem is solvable, the timing/reconfiguration step is what evolution has to find.",
  },
});
