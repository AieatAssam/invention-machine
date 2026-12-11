import type { ChallengeSpec, Expr } from '../../core';

/**
 * Gap Bridge (redesigned after adversarial report D3/D12).
 *
 * Rigid bodies never bend, so a challenge that a single part can span is
 * solved by any slab. Here the gap (7 m) is wider than any part this
 * challenge allows can reach: beams and plates only (≤ 6 m long; with the
 * 3 m² material budget a plate's diagonal is ≤ 6.02 m), no polygons, and only
 * PIN and STRUT/CABLE joints — no welds. A span therefore needs several parts
 * joined by pins, which is a mechanism unless it is triangulated (truss),
 * hung (chain / cable) or propped from the strut anchors. Anchors exist only
 * on the two abutments.
 *
 * Loads are released by events: a 60 kg wheel rolls down a ramp and must end
 * on the far side; then a 150 kg block is dropped on the span and must end at
 * rest on the deck. A load touching the floor of the gap fails the run (penalty;
 * success impossible) — not a disqualification, which removed all gradient.
 * Scored on wheel progress near deck level, block height, deck sag under the
 * wheel (only counted once the wheel actually crossed — blocking it earns
 * nothing), peak joint force (only once crossed) and mass (only once crossed),
 * plus two small shaping terms (structure held up; structure reaching across
 * the gap) that give random designs a gradient towards anchoring and spanning.
 *
 * Verified (scripts/challenge-lab.ts): the empty machine is invalid, a 13 kg
 * propped 6 m slab scores ≈ 0.3, a post blocking the wheel ≈ −0.21, a 26 kg
 * pinned king-post truss with diagonals solves it (≈ 0.96 over all variations, see
 * seed/references.test.ts; the same truss at 40 kg misses the 30 kg target).
 * (Since the 2026-12-11 contact tightening the block's landing is a one-step
 * impact; the plain king-post without diagonals then exceeds 20 kN.)
 * Since genome generation became mount-aware, random generation-0 trusses of
 * ~40-45 kg carry both loads (fitness ≈ 0.94), so success also requires the
 * 30 kg weight target: evolution has to lighten a working truss.
 */

const crossed: Expr = { op: 'ever', args: [{ op: 'inRegion', ref: 'object:roller', region: 'far-side' }] };

/**
 * Furthest x the wheel reached while still near deck level (centre above y = −1). The ramp is gentle (≈ 1.8 m/s at
 * the edge), so a wheel in free flight drops below −1 within ≈ 0.95 m of the left edge (normalize.worst 1 → no
 * credit); anything further needs support from the structure, and a deck that sags or ends early still earns
 * partial credit (selection gradient). A part that merely blocks the wheel at the edge earns nothing.
 */
const rollerProgress: Expr = {
  op: 'maxOver',
  args: [{ op: 'if', args: [{ op: 'gt', args: [{ op: 'posY', ref: 'object:roller' }, -1] }, { op: 'posX', ref: 'object:roller' }, 0] }],
};

/** Lowest wheel centre while it is over the gap (0.35 = no sag), counted only if the wheel made it across. */
const deckSag: Expr = {
  op: 'if',
  args: [
    crossed,
    { op: 'minOver', args: [{ op: 'if', args: [{ op: 'inRegion', ref: 'object:roller', region: 'span' }, { op: 'posY', ref: 'object:roller' }, 0.35] }] },
    -1,
  ],
};

const loadOnFloor: Expr = { op: 'touching', a: 'tag:load', b: 'object:gap-floor' };
const ALLOWABLE_JOINT_FORCE = 20000;
const MASS_TARGET = 30;

export const bridge: ChallengeSpec = {
  formatVersion: 1,
  id: 'gap-bridge',
  title: 'Gap Bridge',
  summary: 'Span a 7 m gap — wider than any single part — with a pinned structure that carries a rolling 60 kg wheel and a dropped 150 kg block.',
  description:
    'Two cliffs are separated by a 7 m gap, wider than any part you may use can reach. Build a bridge from beams and plates ' +
    'joined only by pins and struts/cables (no welds, no motors), anchored to the four mounts on the two cliff edges (deck ' +
    'level and 2 m lower on the cliff faces). A chain of pinned parts is a mechanism: triangulate it into a truss, prop it ' +
    'from the lower anchors, or hang it. At t = 0.3 s a 60 kg wheel is released down a ramp and must cross to the far ' +
    'side; at t = 9 s a 150 kg block is dropped onto the span and must come to rest on the deck. A load that reaches ' +
    'the floor of the gap fails the design (penalty, no success). Scored on how far the wheel rolls near deck level, how high ' +
    'the block ends, how little the deck sags under the wheel, the peak joint force and the bridge mass (the last three only ' +
    'count once the wheel has crossed), plus small credit for a structure that is held up and reaches across the gap. Solved when the wheel ends on the far side, the block rests on the deck, no load touched the gap floor, ' +
    `no joint carried more than ${ALLOWABLE_JOINT_FORCE / 1000} kN and the bridge weighs at most ${MASS_TARGET} kg.`,
  category: 'civil',
  tags: ['bridge', 'structure', 'truss', 'passive', 'starter'],
  difficulty: 3,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'Two rocky cliffs with a deep 7 m gap between them, a launch ramp on the left, steel anchor plates on both cliff edges and faces, a stop wall on the far side.',
    camera: { center: { x: 2.5, y: -1 }, width: 22 }, accent: '#5aa0d8',
  },
  world: { bounds: { min: { x: -16, y: -10 }, max: { x: 20, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: {
    ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
    rubber: { friction: 1.2, restitution: 0.2, density: 900, color: '#2f2f33' },
    steel: { friction: 0.5, restitution: 0.05, density: 7800, color: '#8d99a6' },
    buffer: { friction: 0.9, restitution: 0, density: 1000, color: '#7a6a58' },
  },
  terrain: [
    { id: 'left-cliff', shape: { type: 'box', width: 16, height: 8 }, pose: { x: -8, y: -4, angle: 0 }, material: 'ground' },
    { id: 'ramp', label: 'Launch ramp', shape: { type: 'polygon', vertices: [{ x: -5, y: 0 }, { x: -1.5, y: 0 }, { x: -5, y: 0.3 }] }, material: 'ground' },
    { id: 'right-cliff', shape: { type: 'box', width: 13, height: 7.5 }, pose: { x: 13.5, y: -4.25, angle: 0 }, material: 'ground' },
    {
      id: 'far-ground', label: 'Run-out', material: 'ground',
      shape: { type: 'polygon', vertices: [{ x: 7, y: -0.5 }, { x: 11, y: -0.5 }, { x: 11, y: -0.45 }, { x: 7.6, y: 0 }, { x: 7, y: 0 }] },
    },
    { id: 'stop-wall', shape: { type: 'box', width: 1, height: 2 }, pose: { x: 11.5, y: 0.5, angle: 0 }, material: 'buffer' },
  ],
  objects: [
    {
      id: 'roller', label: 'Test wheel (60 kg)', body: 'static', material: 'rubber', mass: 60,
      shapes: [{ type: 'circle', radius: 0.35 }], pose: { x: -4.5, y: 0.61, angle: 0 }, tags: ['load'],
    },
    {
      id: 'block', label: 'Drop block (150 kg)', body: 'static', material: 'steel', mass: 150,
      shapes: [{ type: 'box', width: 0.7, height: 0.5 }], pose: { x: 3.5, y: 1.6, angle: 0 }, tags: ['load'],
    },
    {
      id: 'gap-floor', label: 'Gap floor', body: 'static', material: 'ground',
      shapes: [{ type: 'box', width: 7, height: 0.5 }], pose: { x: 3.5, y: -6.25, angle: 0 },
    },
  ],
  joints: [],
  regions: [
    { id: 'far-side', label: 'Far side', role: 'target', shape: { type: 'box', width: 3.4, height: 1.8 }, pose: { x: 9.3, y: 0.3, angle: 0 } },
    { id: 'deck', label: 'Deck (block rests here)', role: 'target', shape: { type: 'box', width: 6.4, height: 1.8 }, pose: { x: 3.5, y: 0.3, angle: 0 } },
    { id: 'span', label: 'Span', role: 'info', shape: { type: 'box', width: 7, height: 3 }, pose: { x: 3.5, y: 0, angle: 0 } },
  ],
  mounts: [
    { id: 'left-top', label: 'Left deck anchor', on: 'ground', position: { x: 0.02, y: 0 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
    { id: 'right-top', label: 'Right deck anchor', on: 'ground', position: { x: 6.98, y: 0 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
    { id: 'left-low', label: 'Left strut anchor', on: 'ground', position: { x: 0.15, y: -2 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
    { id: 'right-low', label: 'Right strut anchor', on: 'ground', position: { x: 6.85, y: -2 }, allowedJoints: ['revolute', 'distance'], capacity: 3 },
  ],
  build: {
    spawn: { x: 3.5, y: 0, angle: 0 },
    // the envelope stops at the cliff faces, so no part can start inside the rock
    envelope: { min: { x: 0, y: -2.6 }, max: { x: 7, y: 0.6 } },
    allowedParts: ['beam', 'plate'],
    allowedJoints: ['revolute', 'distance'],
    allowedControllers: [],
    allowMotors: false,
    allowSensors: false,
    allowGears: false,
    limits: { maxParts: 24, maxJoints: 40, maxMass: 150, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxMaterialArea: 3 },
  },
  simulation: { duration: 14, timestep: 1 / 120, settleTime: 1.5 },
  events: [
    { at: 0.3, type: 'releaseObject', object: 'roller' },
    { at: 9, type: 'releaseObject', object: 'block' },
  ],
  variations: {
    count: 4,
    params: [
      { path: 'objects[roller].mass', distribution: { type: 'uniform', min: 50, max: 75 } },
      { path: 'objects[block].mass', distribution: { type: 'uniform', min: 120, max: 180 } },
      { path: 'objects[block].pose.x', distribution: { type: 'uniform', min: 2.5, max: 4.5 } },
    ],
  },
  metrics: {
    rollerX: { label: 'Wheel final x', unit: 'm', expr: { op: 'posX', ref: 'object:roller' } },
    sag: { label: 'Lowest wheel centre over the span', unit: 'm', expr: { op: 'minOver', args: [{ op: 'if', args: [{ op: 'inRegion', ref: 'object:roller', region: 'span' }, { op: 'posY', ref: 'object:roller' }, 0.35] }] } },
    blockY: { label: 'Block final height', unit: 'm', expr: { op: 'posY', ref: 'object:block' } },
    mass: { label: 'Bridge mass', unit: 'kg', expr: { op: 'measure', name: 'mass' } },
    peakForce: { label: 'Peak joint force', unit: 'N', expr: { op: 'measure', name: 'peakJointForce' } },
  },
  objectives: [
    // Shaping only (small weights, ≤ 0.1 of fitness together, so a structure that carries nothing stays low):
    // first anchor parts so they do not fall to the gap floor (centre-of-mass height), then stretch the structure
    // across the gap without anything dangling deep into it (horizontal extent over the gap while the lowest
    // point stays above y = −3.2) — the first steps towards a bridge.
    {
      id: 'standing', label: 'Structure held up', unit: 'm', goal: 'maximize', weight: 0.3,
      expr: { op: 'meanOver', args: [{ op: 'min', args: [{ op: 'posY', ref: 'machine' }, 0] }] }, normalize: { worst: -5.5, best: -0.3 },
    },
    {
      id: 'reach', label: 'Structure reaching across the gap', unit: 'm', goal: 'maximize', weight: 0.5,
      expr: {
        op: 'meanOver',
        args: [{
          op: 'if',
          args: [
            { op: 'gt', args: [{ op: 'measure', name: 'minY' }, -3.2] },
            { op: 'clamp', args: [{ op: 'sub', args: [{ op: 'min', args: [{ op: 'measure', name: 'maxX' }, 7] }, { op: 'max', args: [{ op: 'measure', name: 'minX' }, 0] }] }, 0, 7] },
            0,
          ],
        }],
      },
      normalize: { worst: 0, best: 6 },
    },
    { id: 'crossing', label: 'Wheel progress', unit: 'm', goal: 'maximize', weight: 3, expr: rollerProgress, normalize: { worst: 1, best: 9 } },
    {
      id: 'block-held', label: 'Block height at the end', unit: 'm', goal: 'maximize', weight: 2,
      // the gap floor is at −6 (block centre −5.75): anything that catches the block earns partial credit
      expr: { op: 'min', args: [{ op: 'posY', ref: 'object:block' }, 0.3] }, normalize: { worst: -5.5, best: 0.2 },
    },
    { id: 'stiffness', label: 'Deck sag under the wheel', unit: 'm', goal: 'maximize', weight: 1, expr: deckSag, normalize: { worst: -0.5, best: 0.3 } },
    {
      id: 'strength', label: 'Peak joint force', unit: 'N', goal: 'minimize', weight: 1,
      expr: { op: 'if', args: [crossed, { op: 'measure', name: 'peakJointForce' }, 1e6] }, normalize: { worst: 40000, best: 4000 },
    },
    {
      // normalised over the range that matters for the 30 kg target (80 kg and up = 0): with worst 150 / weight 0.5,
      // lightening a working 44 kg truss to 30 kg was worth < 0.01 fitness and evolution never did it
      id: 'economy', label: 'Bridge mass', unit: 'kg', goal: 'minimize', weight: 1,
      expr: { op: 'if', args: [crossed, { op: 'measure', name: 'mass' }, 150] }, normalize: { worst: 80, best: 20 },
    },
  ],
  success: {
    op: 'and',
    args: [
      { op: 'inRegion', ref: 'object:roller', region: 'far-side' },
      { op: 'inRegion', ref: 'object:block', region: 'deck' },
      { op: 'lt', args: [{ op: 'speed', ref: 'object:block' }, 0.2] },
      { op: 'not', args: [{ op: 'ever', args: [loadOnFloor] }] },
      { op: 'lt', args: [{ op: 'measure', name: 'peakJointForce' }, ALLOWABLE_JOINT_FORCE] },
      // Weight target. Since genome generation became mount-aware (random trusses / arches between two anchors), a
      // generation-0 truss of ~40-45 kg already carried both loads, so "it stands" alone was met by random search.
      { op: 'le', args: [{ op: 'measure', name: 'mass' }, MASS_TARGET] },
    ],
  },
  penalties: [
    // A load on the gap floor is a hard failure (success is impossible and the crossing / block objectives read ~0),
    // charged as a penalty rather than a disqualification: as a DQ rule it disqualified 100 % of random designs for
    // 12 generations (no selection gradient at all).
    { id: 'load-on-floor', label: 'A load fell to the floor of the gap', expr: { op: 'num', args: [{ op: 'ever', args: [loadOnFloor] }] }, weight: 0.25 },
    {
      id: 'overstress', label: `Joints overstressed (per ${ALLOWABLE_JOINT_FORCE / 1000} kN above ${ALLOWABLE_JOINT_FORCE / 1000} kN)`,
      // only once the wheel crossed (a collapsing random structure has huge impact forces; that is not "overstress"
      // of a working bridge and would drown every other signal), and capped
      expr: {
        op: 'if',
        args: [crossed, { op: 'clamp', args: [{ op: 'div', args: [{ op: 'sub', args: [{ op: 'measure', name: 'peakJointForce' }, ALLOWABLE_JOINT_FORCE] }, ALLOWABLE_JOINT_FORCE] }, 0, 2] }, 0],
      },
      weight: 0.2,
    },
  ],
  disqualify: [
    {
      id: 'out-of-bounds', label: 'Structure left the world',
      when: { op: 'or', args: [{ op: 'lt', args: [{ op: 'measure', name: 'minY' }, -9.5] }, { op: 'gt', args: [{ op: 'measure', name: 'maxY' }, 11] }] },
    },
  ],
  difficultyLevels: [
    { id: 'lean', label: 'Lean budget (60 kg, 1.5 m² of material)', patch: { build: { limits: { maxMass: 60, maxMaterialArea: 1.5 } } } },
    { id: 'few-parts', label: 'Few parts (12 parts, 20 joints)', patch: { build: { limits: { maxParts: 12, maxJoints: 20 } } } },
  ],
  reference: {
    notes:
      'No single part reaches across, and pins carry no moment, so a deck chain needs triangulation: a pinned Warren/Pratt ' +
      'truss between the deck anchors with diagonals down to the strut anchors, a king-post with struts from the lower ' +
      'anchors to mid-span, or a shallow hanging chain/cable. ~30–60 kg of beams.',
  },
};
