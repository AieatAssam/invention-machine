import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, ge, iff, inRegion, launched, leftWorld, maxOver, minOver, progress, slab, spec } from '../locomotion/kit';

/**
 * A hanging flap blocks the way. Three mechanically distinct routes past it:
 *  UNDER   — the 28 cm slot beneath the flap (low, compact machines),
 *  THROUGH — shove the 25 kg sprung flap open (strong pushers),
 *  OVER    — climb/vault over its top edge at 1.45 m (tall climbers / jumpers).
 */
const PIVOT = { x: 8, y: 1.45 };
const crossing = inRegion('machine', 'crossing-zone');
const FINISH = 12;

export const expThreeRoutes = spec({
  id: 'exp-three-routes',
  title: 'Under, Through or Over',
  summary: 'Get past a hanging sprung flap by any of three mechanically different routes: under it, through it, or over it.',
  description:
    'A 1.17 m steel flap hangs from a pivot 1.45 m up, leaving a 28 cm slot beneath it; a torsional spring holds it closed. ' +
    'There are three distinct ways past: crawl UNDER through the slot (needs a machine lower than 28 cm), push THROUGH by ' +
    'swinging the 25 kg flap open against its spring (needs force and grip), or go OVER the top of the flap (needs height ' +
    'or a jump). The objectives only measure getting past — forward progress of the whole machine (smaller of the advance of ' +
    'the rearmost point and of the centre of mass) and reaching the finish quickly — so all three routes score equally. ' +
    'The metrics record which route was taken (COM height while crossing, how far the flap was swung) — use them, or the ' +
    'novelty / MAP-Elites algorithms, to discover several mechanically distinct solutions. Solved when the rearmost part ' +
    'passes x = 12 m. Variations change the flap spring and grip.',
  category: 'experimental',
  tags: ['multiple-solutions', 'diversity', 'map-elites', 'novelty'],
  difficulty: 2,
  visual: { description: 'A heavy steel flap hanging from an overhead pivot across a corridor, with a dark gap beneath it.', camera: { center: { x: 7, y: 1.2 }, width: 16 }, accent: '#4fa0c8' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 24, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#726c62' },
    steel: { friction: 0.4, restitution: 0.05, density: 7800, color: '#6f8fa8' },
  },
  terrain: [slab('floor', -6, 24, 0), endWall(22)],
  objects: [{ id: 'flap', label: 'Sprung flap (25 kg)', body: 'dynamic', material: 'steel', mass: 25, shapes: [{ type: 'box', width: 0.08, height: 1.17, offset: { x: 0, y: -0.585, angle: 0 } }], pose: { x: PIVOT.x, y: PIVOT.y, angle: 0 } }],
  joints: [{ id: 'hinge', kind: 'revolute', a: 'ground', b: 'flap', anchorA: PIVOT, anchorB: { x: 0, y: 0 }, limits: [-1.3, 1.3], stiffness: 120, damping: 10 }],
  regions: [
    { id: 'crossing-zone', label: 'Crossing', role: 'info', shape: { type: 'box', width: 1.2, height: 6 }, pose: { x: 8, y: 3, angle: 0 } },
    { id: 'finish', label: 'Finish', role: 'target', shape: { type: 'box', width: 3, height: 3 }, pose: { x: FINISH + 1.5, y: 1.5, angle: 0 } },
  ],
  build: {
    spawn: { x: 1.6, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3.2, y: 1.6 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 80, maxMotors: 4, maxMotorTorque: 150, maxMotorSpeed: 12, maxPower: 1500 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.6 },
  variations: {
    count: 4,
    params: [
      { path: 'joints[hinge].stiffness', distribution: { type: 'uniform', min: 70, max: 200 } },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    distance: { label: 'Distance (whole machine)', unit: 'm', expr: progress },
    crossHeight: { label: 'Route: lowest COM height while crossing', unit: 'm', expr: minOver(iff(crossing, M('comY'), 5)) },
    crossTop: { label: 'Route: highest machine top while crossing', unit: 'm', expr: maxOver(iff(crossing, M('maxY'), 0)) },
    flapSwing: { label: 'Route: max flap swing', unit: 'rad', expr: maxOver({ op: 'abs', args: [{ op: 'jointPosition', joint: 'hinge' }] }) },
    finishTime: { label: 'Finish time', unit: 's', expr: { op: 'firstTime', args: [ge(M('minX'), FINISH)] } },
  },
  objectives: [
    { id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 3, expr: progress, normalize: { worst: 0, best: 12 } },
    { id: 'speed', label: 'Time to the finish', unit: 's', goal: 'minimize', weight: 1, expr: { op: 'firstTime', args: [ge(M('minX'), FINISH)] }, normalize: { worst: 15, best: 4 } },
  ],
  success: and(ge(M('minX'), FINISH)),
  disqualify: [leftWorld(-0.8), launched(3)],
  difficultyLevels: [
    { id: 'heavy-flap', label: 'Stiff flap (spring ×3) — through is harder', patch: { joints: [{ id: 'hinge', kind: 'revolute', a: 'ground', b: 'flap', anchorA: PIVOT, anchorB: { x: 0, y: 0 }, limits: [-1.3, 1.3], stiffness: 360, damping: 10 }] } },
  ],
  reference: {
    baselineFitness: 0.5859,
    targetFitness: 0.7964,
    notes: "challenge-lab GA 10x24: GA converges on the UNDER route (low wheeled crawlers, COM ~13 cm while crossing, flap barely touched). A plain 2-wheel cart pushes THROUGH the flap; OVER needs a jumper — use novelty / MAP-Elites to populate the other routes.",
  },
});
