import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, clamp, div, ge, inRegion, launched, leftWorld, lt, min, progress, slab, spec } from '../locomotion/kit';

const STEP_X = 11, STEP_H = 0.35;
const crateParked = and(inRegion('object:crate', 'bay'), lt({ op: 'speed', ref: 'object:crate' }, 0.2));
const onStep = and(ge(M('minY'), STEP_H - 0.03), ge(M('minX'), STEP_X + 0.05));
const crateGap = { op: 'distanceToRegion', ref: 'object:crate', region: 'bay' };

export const expMultitask = spec({
  id: 'exp-multitask',
  title: 'Two Jobs, One Machine',
  summary: 'Push a 20 kg crate into a loading bay, then climb a 35 cm step — one design must do both.',
  description:
    'Two unrelated tasks share one machine and one run. First, a 20 kg crate sits 1 m ahead: push it into the loading bay ' +
    '(x = 6.5–8.5 m) and leave it there. Second, drive on past the bay and climb onto a 35 cm high step at x = 11 m, ending ' +
    'with the whole machine on top. In the plane the parked crate blocks the lane, so the machine has to get over it (it is 0.5 m tall) ' +
    'without shoving it out of the bay. A good pusher (low, heavy, grippy) is a poor climber and vice versa, so evolution has to ' +
    'compromise or find a mechanism that does both. Score: final distance of the crate from the bay (0 inside), height ' +
    'gained by the whole machine (lowest point), and progress towards the step. Solved when, at the end, the crate rests in ' +
    'the bay and the whole machine is on the step. Pushing the crate past the bay or onto the step counts against you. ' +
    'Variations change the crate mass and the floor grip.',
  category: 'experimental',
  tags: ['multi-objective', 'pushing', 'climbing', 'generalist'],
  difficulty: 4,
  visual: { description: 'A yard with a wooden crate, a painted loading bay and a concrete step beyond it.', camera: { center: { x: 7, y: 1 }, width: 18 }, accent: '#d2a03c' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 26, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#7a7266' },
    concrete: { friction: 0.85, restitution: 0.05, density: 2400, color: '#9a9a96' },
    cargo: { friction: 0.5, restitution: 0.05, density: 300, color: '#c9933c' },
  },
  terrain: [slab('floor', -6, 26, 0), slab('step', STEP_X, 26, STEP_H, STEP_H + 1, 'concrete'), endWall(24, STEP_H)],
  objects: [{ id: 'crate', label: 'Crate (20 kg)', body: 'dynamic', material: 'cargo', mass: 20, shapes: [{ type: 'box', width: 0.6, height: 0.5 }], pose: { x: 4, y: 0.25, angle: 0 }, tags: ['cargo'] }],
  regions: [
    { id: 'bay', label: 'Loading bay', role: 'target', shape: { type: 'box', width: 2, height: 1 }, pose: { x: 7.5, y: 0.5, angle: 0 } },
    { id: 'step-top', label: 'Step', role: 'target', shape: { type: 'box', width: 8, height: 2 }, pose: { x: 15, y: STEP_H + 1, angle: 0 } },
  ],
  build: {
    spawn: { x: 1.4, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 2.9, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 80, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 10, maxPower: 1200 },
  },
  simulation: { duration: 18, timestep: 1 / 120, settleTime: 0.6 },
  variations: {
    count: 4,
    params: [
      { path: 'objects[crate].mass', distribution: { type: 'uniform', min: 14, max: 28 } },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    crateGap: { label: 'Crate distance from the bay', unit: 'm', expr: crateGap },
    crateX: { label: 'Crate final x', unit: 'm', expr: { op: 'posX', ref: 'object:crate' } },
    climb: { label: 'Height gained (lowest point)', unit: 'm', expr: M('minY') },
    distance: { label: 'Progress (whole machine)', unit: 'm', expr: progress },
  },
  objectives: [
    { id: 'crate', label: 'Crate in the bay', unit: 'm', goal: 'minimize', weight: 2, expr: crateGap, normalize: { worst: 3, best: 0 } },
    { id: 'climb', label: 'Whole machine on the step', goal: 'maximize', weight: 2, expr: clamp(div(M('minY'), STEP_H), 0, 1), normalize: { worst: 0, best: 1 } },
    { id: 'approach', label: 'Progress towards the step', unit: 'm', goal: 'maximize', weight: 1, expr: min(progress, 11), normalize: { worst: 0, best: 11 } },
  ],
  success: and(crateParked, onStep),
  disqualify: [leftWorld(-0.8), launched(2.5)],
  difficultyLevels: [
    { id: 'tall-step', label: 'Taller step (50 cm)', patch: {
      terrain: [slab('floor', -6, 26, 0), slab('step', STEP_X, 26, 0.5, 1.5, 'concrete'), endWall(24, 0.5)],
      success: and(crateParked, and(ge(M('minY'), 0.47), ge(M('minX'), STEP_X + 0.05))),
    } },
  ],
  reference: {
    baselineFitness: 0.1239,
    targetFitness: 0.3214,
    notes: "challenge-lab GA 10x24: heavy wheeled pushers shove the crate to ~1 m short of the bay and stop; none yet climbs the step afterwards — the generalist trade-off shows. Hand-built reference (experimental/reference.test.ts): a 0.45 m-wheel cart rams the crate twice (push, back off, push again), then climbs over it and onto the step.",
  },
});
