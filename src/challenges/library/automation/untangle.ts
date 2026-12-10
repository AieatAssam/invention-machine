import type { ChallengeSpec, Expr, ObjectSpec, WorldJointSpec } from '../../../core';
import {
  ALL_JOINTS, AUTHOR, MAT, OPEN_LOOP, add, and, broken, dist, div, ge, inRegion, lt, machineOutside, min, outside, speed, tagAll, tagAny,
  tagCount,
} from './kit';

/**
 * Four hooked castings lie in a tangle: each has a hook that is caught in its
 * neighbour's, and the tangle is held together by breakable bonds (burrs /
 * flash) that snap above 45 N. The machine must pull the pieces apart and
 * spread them across the table.
 */
const S = 0.24; // piece pitch
const centres = [
  { x: 2.0 - S / 2, y: 0.13 }, { x: 2.0 + S / 2, y: 0.13 },
  { x: 2.0 - S / 2, y: 0.13 + S + 0.02 }, { x: 2.0 + S / 2, y: 0.13 + S + 0.02 },
];
const pieces: ObjectSpec[] = centres.map((c, i) => ({
  id: `piece${i + 1}`, label: `Casting ${i + 1}`, body: 'dynamic', material: 'casting', mass: 1.2,
  // a block with a hook lip: body + lip offset (all inside the 2×2 tangle footprint)
  shapes: [
    { type: 'box', width: 0.2, height: 0.2 },
    { type: 'box', width: 0.05, height: 0.12, offset: { x: i % 2 === 0 ? 0.1 : -0.1, y: i < 2 ? 0.06 : -0.06, angle: 0 } },
  ],
  pose: { x: c.x, y: c.y, angle: 0 }, tags: ['piece'], fragile: { maxImpulse: 15 }, color: '#a7764a',
}));
const bond = (id: string, a: number, b: number): WorldJointSpec => {
  const pa = centres[a], pb = centres[b];
  const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
  return { id, kind: 'weld', a: pieces[a].id, b: pieces[b].id, anchorA: { x: mid.x - pa.x, y: mid.y - pa.y }, anchorB: { x: mid.x - pb.x, y: mid.y - pb.y }, breakForce: 45 };
};
const bonds = [bond('bond-12', 0, 1), bond('bond-34', 2, 3), bond('bond-13', 0, 2), bond('bond-24', 1, 3), bond('bond-14', 0, 3)];

const ids = pieces.map((p) => `object:${p.id}`);
const pairs: Expr[] = [];
for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.push(dist(ids[i], ids[j]));
const MIN_PAIR = min(...pairs);
const MEAN_PAIR = div(add(...pairs), pairs.length);
const SPREAD_OK = 0.6;
const onTable = and(inRegion('$item', 'table'), lt(speed('$item'), 0.2));
/** Number of pieces that rest on the table and are ≥ 0.6 m from every other piece. */
const isolated = (k: number): Expr => and(...pairs.filter((_, idx) => pairIndex(idx).includes(k)).map((d) => ge(d, SPREAD_OK)));
function pairIndex(idx: number): number[] { let n = 0; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) { if (n === idx) return [i, j]; n++; } return []; }
const ISOLATED = add(...[0, 1, 2, 3].map((k) => ({ op: 'num', args: [and(isolated(k), inRegion(ids[k], 'table'))] } as Expr)));

export const untangle: ChallengeSpec = {
  formatVersion: 1,
  id: 'auto-untangle',
  title: 'Untangle the Castings',
  summary: 'Four hooked castings are caught together in a tangle; pull them apart and spread them out across the table.',
  description:
    'Four 1.2 kg castings lie in a 2×2 tangle on the inspection table: their hook lips nest into one another and casting flash ' +
    'bonds them together (each bond snaps at 45 N). Build a machine that breaks the tangle apart and lays the pieces out so that ' +
    'every piece rests on the table at least 0.6 m from every other piece. The castings are fragile: an impact impulse above 15 N·s ' +
    'cracks a piece (penalty). Scoring: the smallest pairwise distance between pieces (0.24 m when tangled, 0.6 m is the goal), the ' +
    'mean pairwise distance (capped), and the number of pieces lying isolated on the table. Throwing pieces off the table or out of ' +
    'the cell disqualifies. Solved when all four pieces rest on the table, every pair is ≥ 0.6 m apart and none is cracked.',
  category: 'automation',
  tags: ['separation', 'singulation', 'fragile', 'breakable', 'tangle'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A grey inspection table with four bronze hooked castings locked together in the middle; a machine hangs above it.',
    camera: { center: { x: 2, y: 1.1 }, width: 6.5 },
    accent: '#a7764a',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 7, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: MAT.ground, steel: MAT.steel, casting: { friction: 0.5, restitution: 0.1, density: 2000, color: '#a7764a' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 10, height: 1 }, pose: { x: 2, y: -0.5, angle: 0 }, material: 'ground' },
    { id: 'lip-l', shape: { type: 'box', width: 0.08, height: 0.12 }, pose: { x: -0.04, y: 0.06, angle: 0 }, material: 'steel' },
    { id: 'lip-r', shape: { type: 'box', width: 0.08, height: 0.12 }, pose: { x: 4.04, y: 0.06, angle: 0 }, material: 'steel' },
  ],
  objects: pieces,
  joints: bonds,
  regions: [
    { id: 'table', label: 'Inspection table', role: 'target', shape: { type: 'box', width: 4, height: 0.6 }, pose: { x: 2, y: 0.3, angle: 0 } },
  ],
  mounts: [
    { id: 'post-left', label: 'Left post', on: 'ground', position: { x: 1.0, y: 0.9 }, capacity: 2 },
    { id: 'post-right', label: 'Right post', on: 'ground', position: { x: 3.0, y: 0.9 }, capacity: 2 },
    { id: 'gantry', label: 'Overhead pivot', on: 'ground', position: { x: 2.0, y: 1.8 }, capacity: 2 },
  ],
  build: {
    spawn: { x: 2, y: 1.3, angle: 0 },
    envelope: { min: { x: 0.3, y: 0.7 }, max: { x: 3.7, y: 2.3 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: OPEN_LOOP,
    allowMotors: true,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 30, maxMotors: 3, maxMotorTorque: 80, maxMotorSpeed: 6, maxPower: 400, maxSprings: 4 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'joints[bond-12].breakForce', distribution: { type: 'uniform', min: 35, max: 60 } },
      { path: 'joints[bond-13].breakForce', distribution: { type: 'uniform', min: 35, max: 60 } },
      { path: 'joints[bond-14].breakForce', distribution: { type: 'uniform', min: 35, max: 60 } },
      { path: 'materials.casting.friction', distribution: { type: 'uniform', min: 0.35, max: 0.7 } },
    ],
  },
  metrics: {
    minPair: { label: 'Closest pair distance', unit: 'm', expr: MIN_PAIR },
    meanPair: { label: 'Mean pair distance', unit: 'm', expr: MEAN_PAIR },
    isolated: { label: 'Pieces isolated on the table', expr: ISOLATED },
    cracked: { label: 'Cracked pieces', expr: tagCount('piece', broken('$item')) },
  },
  objectives: [
    { id: 'closest', label: 'Closest pair distance', unit: 'm', goal: 'maximize', weight: 2, expr: min(MIN_PAIR, 0.8), normalize: { worst: 0.25, best: 0.6 } },
    { id: 'spread', label: 'Mean pair distance', unit: 'm', goal: 'maximize', weight: 1, expr: min(MEAN_PAIR, 1.6), normalize: { worst: 0.3, best: 1.2 } },
    { id: 'isolated', label: 'Pieces isolated on the table', goal: 'maximize', weight: 2, expr: ISOLATED, normalize: { worst: 0, best: 4 } },
  ],
  success: and(ge(MIN_PAIR, SPREAD_OK), tagAll('piece', onTable), lt(tagCount('piece', broken('$item')), 0.5)),
  penalties: [{ id: 'cracked', label: 'Cracked castings', expr: tagCount('piece', broken('$item')), weight: 0.03 }],
  disqualify: [
    { id: 'piece-lost', label: 'A casting was thrown out of the cell', when: tagAny('piece', outside('$item', -2.5, -1, 6.5, 5.5)) },
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-2.5, -1, 6.5, 5.5) },
  ],
  difficultyLevels: [
    { id: 'strong-bonds', label: 'Strong bonds (90 N)', patch: { joints: bonds.map((b) => ({ ...b, breakForce: 90 })) } },
    { id: 'delicate', label: 'Delicate castings (6 N·s)', patch: { objects: pieces.map((p) => ({ ...p, fragile: { maxImpulse: 6 } })) } },
  ],
  reference: {
    baselineFitness: 0.072,
    targetFitness: 0.43,
    notes:
      'Lab (nominal, 10 gens x 24): partial credit comes from breaking some of the 45 N welds by shaking; champions are motorised levers that hook a lip and pull castings apart without exceeding the 15 N·s crack impulse.',
  },
};
