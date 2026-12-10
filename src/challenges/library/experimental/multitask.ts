import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, clamp, div, ge, inRegion, launched, leftWorld, lt, min, progress, slab, spec } from '../locomotion/kit';

/**
 * Layout (v2): the step comes FIRST and the crate waits on the upper deck. In v1 the crate stood on the floor between the
 * machine and the step and the bay lay before the step, so after parking the crate a planar machine had to climb OVER a
 * 0.5 m, 20 kg crate to reach the step (no way round it in 2D); a heavy big-wheeled cart only stalls against the crate.
 * The two jobs and the pusher-vs-climber trade-off are unchanged.
 */
const STEP_X = 3.5, STEP_H = 0.35, CRATE_X = 6.5, BAY_X = 10.5;
const crateParked = and(inRegion('object:crate', 'bay'), lt({ op: 'speed', ref: 'object:crate' }, 0.2));
const onStep = and(ge(M('minY'), STEP_H - 0.03), ge(M('minX'), STEP_X + 0.05));
const crateGap = { op: 'distanceToRegion', ref: 'object:crate', region: 'bay' };

export const expMultitask = spec({
  id: 'exp-multitask',
  title: 'Two Jobs, One Machine',
  summary: 'Climb a 35 cm step, then push a 20 kg crate into a loading bay on the upper deck — one design must do both.',
  description:
    'Two unrelated tasks share one machine and one run. First, climb onto the 35 cm high loading dock that starts 0.6 m ahead ' +
    '(x = 3.5 m), ending with the whole machine on top. Second, a 20 kg crate waits on the dock at x = 6.5 m: push it into the ' +
    'loading bay (x = 9.5–11.5 m) and leave it there — stop in time, the dock goes on to a far wall. A good pusher (low, heavy, ' +
    'grippy) is a poor climber and vice versa, so evolution has to compromise or find a mechanism that does both. Score: final ' +
    'distance of the crate from the bay (0 inside), height gained by the whole machine (lowest point) and progress along the ' +
    'course. Solved when, at the end, the crate rests in the bay and the whole machine is on the dock. Pushing the crate past ' +
    'the bay counts against you. Variations change the crate mass and the floor grip.',
  category: 'experimental',
  tags: ['multi-objective', 'pushing', 'climbing', 'generalist'],
  difficulty: 4,
  visual: { description: 'A yard with a concrete loading dock; on the dock a wooden crate and a painted loading bay beyond it.', camera: { center: { x: 7, y: 1 }, width: 18 }, accent: '#d2a03c' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 26, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#7a7266' },
    concrete: { friction: 0.85, restitution: 0.05, density: 2400, color: '#9a9a96' },
    cargo: { friction: 0.5, restitution: 0.05, density: 300, color: '#c9933c' },
  },
  terrain: [slab('floor', -6, 26, 0), slab('step', STEP_X, 26, STEP_H, STEP_H + 1, 'concrete'), endWall(24, STEP_H)],
  objects: [{ id: 'crate', label: 'Crate (20 kg)', body: 'dynamic', material: 'cargo', mass: 20, shapes: [{ type: 'box', width: 0.6, height: 0.5 }], pose: { x: CRATE_X, y: STEP_H + 0.25, angle: 0 }, tags: ['cargo'] }],
  regions: [
    { id: 'bay', label: 'Loading bay', role: 'target', shape: { type: 'box', width: 2, height: 1 }, pose: { x: BAY_X, y: STEP_H + 0.5, angle: 0 } },
    { id: 'step-top', label: 'Dock', role: 'target', shape: { type: 'box', width: 20, height: 2 }, pose: { x: STEP_X + 10, y: STEP_H + 1, angle: 0 } },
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
    climb: { label: 'Height of the lowest point', unit: 'm', expr: M('minY') },
    distance: { label: 'Progress (whole machine)', unit: 'm', expr: progress },
  },
  objectives: [
    { id: 'crate', label: 'Crate in the bay', unit: 'm', goal: 'minimize', weight: 2, expr: crateGap, normalize: { worst: 3, best: 0 } },
    { id: 'climb', label: 'Whole machine on the dock', goal: 'maximize', weight: 2, expr: clamp(div(M('minY'), STEP_H), 0, 1), normalize: { worst: 0, best: 1 } },
    { id: 'approach', label: 'Progress along the course (up to the bay)', unit: 'm', goal: 'maximize', weight: 1, expr: min(progress, 7), normalize: { worst: 0, best: 7 } },
  ],
  success: and(crateParked, onStep),
  disqualify: [leftWorld(-0.8), launched(2.5)],
  difficultyLevels: [
    { id: 'tall-step', label: 'Taller dock (50 cm)', patch: {
      terrain: [slab('floor', -6, 26, 0), slab('step', STEP_X, 26, 0.5, 1.5, 'concrete'), endWall(24, 0.5)],
      objects: [{ id: 'crate', label: 'Crate (20 kg)', body: 'dynamic', material: 'cargo', mass: 20, shapes: [{ type: 'box', width: 0.6, height: 0.5 }], pose: { x: CRATE_X, y: 0.75, angle: 0 }, tags: ['cargo'] }],
      regions: [
        { id: 'bay', label: 'Loading bay', role: 'target', shape: { type: 'box', width: 2, height: 1 }, pose: { x: BAY_X, y: 1.0, angle: 0 } },
        { id: 'step-top', label: 'Dock', role: 'target', shape: { type: 'box', width: 20, height: 2 }, pose: { x: STEP_X + 10, y: 1.5, angle: 0 } },
      ],
      objectives: [
        { id: 'crate', label: 'Crate in the bay', unit: 'm', goal: 'minimize', weight: 2, expr: crateGap, normalize: { worst: 3, best: 0 } },
        { id: 'climb', label: 'Whole machine on the dock', goal: 'maximize', weight: 2, expr: clamp(div(M('minY'), 0.5), 0, 1), normalize: { worst: 0, best: 1 } },
        { id: 'approach', label: 'Progress along the course (up to the bay)', unit: 'm', goal: 'maximize', weight: 1, expr: min(progress, 7), normalize: { worst: 0, best: 7 } },
      ],
      success: and(crateParked, and(ge(M('minY'), 0.47), ge(M('minX'), STEP_X + 0.05))),
    } },
  ],
  reference: {
    baselineFitness: 0.1239,
    targetFitness: 0.3214,
    notes: "challenge-lab GA 10x24: heavy wheeled pushers shove the crate to ~1 m short of the bay and stop; none yet climbs the step afterwards — the generalist trade-off shows.",
  },
});
