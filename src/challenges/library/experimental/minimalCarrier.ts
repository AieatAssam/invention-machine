import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, clamp, div, ge, gt, iff, initial, le, leftWorld, launched, maxOver, min, mul, not, posX, slab, spec, sub, timeWhere, touching } from '../locomotion/kit';

/** The crate counts as carried only while it is off the ground. */
const riding = not(touching('object:crate', 'terrain'));
const carried = min(
  sub(posX('object:crate'), initial(posX('object:crate'))),
  sub(maxOver(iff(riding, posX('object:crate'), -1000)), initial(posX('object:crate'))),
);
const carriedEnd = iff(riding, carried, 0);
/** Material economy, earned in proportion to how far the crate has been carried (0..1 of 8 m). */
const economy = mul(clamp(div(sub(1.5, M('materialArea')), 1.4), 0, 1), clamp(div(carried, 8), 0, 1));

export const expMinimalCarrier = spec({
  id: 'exp-minimal-carrier',
  title: 'Featherweight Carrier',
  summary: 'Carry a 15 kg crate 8 m using as little material as possible — every square metre of structure costs.',
  description:
    'A 15 kg crate is dropped onto the machine during the settling phase. Carry it at least 8 m to the right without letting ' +
    'it touch the ground. Then optimise: the second objective rewards a small total material area (sum of part areas, from ' +
    '1.5 m² down to 0.1 m²), but only in proportion to the distance the crate has actually been carried — so an empty ' +
    'stick scores nothing. Score: crate distance carried (the smaller of its total advance and its best position while ' +
    'still off the ground), time the crate is held off the ground, and material economy. Solved when the crate ends ≥ 8 m ahead, off ' +
    'the ground, and the machine uses ≤ 0.35 m² of material. Variations change the crate mass and friction.',
  category: 'experimental',
  tags: ['minimal-material', 'optimisation', 'carrying', 'lightweight'],
  difficulty: 4,
  visual: { description: 'A flat warehouse floor; a cardboard crate balanced on a delicate-looking machine.', camera: { center: { x: 6, y: 1 }, width: 18 }, accent: '#c9a66b' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 30, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#7d776d' },
    cargo: { friction: 0.7, restitution: 0.05, density: 300, color: '#c9a66b' },
  },
  terrain: [slab('floor', -6, 30, 0), endWall(28)],
  objects: [{ id: 'crate', label: 'Crate (15 kg)', body: 'dynamic', material: 'cargo', mass: 15, shapes: [{ type: 'box', width: 0.5, height: 0.4 }], pose: { x: 1.5, y: 1.75, angle: 0 }, tags: ['cargo'] }],
  build: {
    spawn: { x: 1.5, y: 0.6, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: 1.45 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 14, maxJoints: 20, maxMass: 60, maxMotors: 3, maxMotorTorque: 100, maxMotorSpeed: 10, maxPower: 800, maxMaterialArea: 1.5 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 1.2 },
  variations: {
    count: 4,
    params: [
      { path: 'objects[crate].mass', distribution: { type: 'uniform', min: 10, max: 22 } },
      { path: 'materials.cargo.friction', distribution: { type: 'uniform', min: 0.4, max: 0.9 } },
    ],
  },
  metrics: {
    carried: { label: 'Crate carried', unit: 'm', expr: carriedEnd },
    area: { label: 'Material area', unit: 'm²', expr: M('materialArea') },
    mass: { label: 'Machine mass', unit: 'kg', expr: M('mass') },
    payloadRatio: { label: 'Payload / machine mass', expr: div({ op: 'mass', ref: 'object:crate' }, M('mass')) },
  },
  objectives: [
    { id: 'carried', label: 'Crate carried (while off the ground)', unit: 'm', goal: 'maximize', weight: 3, expr: carried, normalize: { worst: 0, best: 12 } },
    { id: 'aloft', label: 'Time the crate is held off the ground', unit: 's', goal: 'maximize', weight: 0.5, expr: timeWhere(riding), normalize: { worst: 0, best: 15 } },
    { id: 'economy', label: 'Material economy (× carry fraction)', goal: 'maximize', weight: 2, expr: economy, normalize: { worst: 0, best: 1 } },
  ],
  success: and(riding, ge(carriedEnd, 8), le(M('materialArea'), 0.35)),
  disqualify: [leftWorld(-0.8), launched(2), { id: 'crate-lost', label: 'Crate left the world', when: gt({ op: 'abs', args: [sub(posX('object:crate'), 10)] }, 19) }],
  difficultyLevels: [
    { id: 'ultralight', label: 'Ultralight (≤ 0.2 m² to succeed)', patch: { success: and(riding, ge(carriedEnd, 8), le(M('materialArea'), 0.2)) } },
  ],
  reference: {
    baselineFitness: 0.1735,
    targetFitness: 0.6841,
    notes: "challenge-lab GA 30x40 (stopped at gen 10): wheeled carriers move the crate ~8 m but use more material than the 0.35 m² success limit; a plain cart scores 0.73 without success. Trimming material while carrying is the open problem.",
  },
});
