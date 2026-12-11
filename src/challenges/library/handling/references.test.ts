/**
 * Reference solutions: hand-built machines proving that the handling challenges are solvable under the real physics
 * stack, each paired with a do-nothing / naive machine that must NOT succeed. Every reference genome is rounded to
 * 3 decimals before it is evaluated (`r3`), so the proofs do not depend on unrepresentable precision.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, Genome, JointGene } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { beam, genome, pin, plate, rod, weld, wheel } from '../transmission/refkit';
import { irregularLift, pickPlace, pitExtract, platformTransfer, retrieveAlcove, sortMass, stack, steadyHold } from './index';

type Pt = { x: number; y: number };
/** Deep copy with every number rounded to 3 decimals. */
const r3 = <T>(v: T): T => JSON.parse(JSON.stringify(v), (_k, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x));
/** World point → build-frame point. */
const local = (spec: ChallengeSpec, p: Pt): Pt => ({ x: p.x - spec.build.spawn.x, y: p.y - spec.build.spawn.y });
const positionServo = (maxTorque: number, maxSpeed: number, controller = 'c') => ({ motor: { mode: 'position', maxTorque, maxSpeed, controller } });
const prismatic = (id: string, mount: string, part: string, anchorB: Pt, axis: Pt, limits: [number, number], motor: object): JointGene =>
  ({ id, kind: 'prismatic', a: { mount }, b: { part }, anchorA: { x: 0, y: 0 }, anchorB, axis, limits, ...motor } as JointGene);
/** A single free plate dropped at the spawn point: the "do nothing" machine. */
const inert = (): Genome => genome([plate('idle', 0, 0, 0.2, 0.1)]);

/**
 * Swing arm for pick-and-place and stacking: a beam from the pivot P to a tip T straight above the load's eye, a rope
 * (slightly slack) from T to the eye, and a position servo that swings the arm over the top until the load hangs at
 * x = targetX. The servo target is a hair past that point, so the load is set down and the rope goes slack.
 */
function swingArm(spec: ChallengeSpec, mount: string, P: Pt, T: Pt, rope: number, targetX: number, maxTorque: number): Genome {
  const L = Math.hypot(T.x - P.x, T.y - P.y), a0 = Math.atan2(T.y - P.y, T.x - P.x);
  const a1 = Math.atan2(Math.sqrt(L * L - (targetX - P.x) ** 2), targetX - P.x);
  const c = local(spec, { x: (P.x + T.x) / 2, y: (P.y + T.y) / 2 });
  return genome([beam('arm', c.x, c.y, L, 0.06, { angle: a0, density: 40 })], [
    pin('shoulder', `mount:${mount}`, 'arm', { x: 0, y: 0 }, { x: -L / 2, y: 0 }, { limits: [0, a1 - a0 + 0.02], ...positionServo(maxTorque, 0.8) }),
    rod('hook', 'arm', 'mount:eye', { x: L / 2, y: 0 }, { x: 0, y: 0 }, rope, { rope: true }),
  ], { controllers: [{ id: 'c', kind: 'sequence', loop: false, steps: [{ duration: 0.5, value: -1 }, { duration: 30, value: 1 }] }] });
}

/** Pedestal arm on the box's lifting eye: swings the box over the pedestal and lowers it into the tray. */
const pickPlaceArm = (): Genome => swingArm(pickPlace, 'base', { x: 0, y: 0.63 }, { x: 1.15, y: 1.1 }, 0.34, -1.15, 300);

/**
 * Pillar arm on block 2's eye: swings it over the pillar onto block 1. The arm starts level (tip at y 0.83, rope 0.55 m),
 * resting flush on the pillar top. (Until 2026-12-11 the tip was at y 0.8 with a 0.52 m rope, which tilted the arm 5 mm
 * into the pillar's top edge; the build-overlap rule now rejects anything 5 mm or more inside the scenery.)
 */
const stackArm = (): Genome => swingArm(stack, 'pillar-top', { x: 0, y: 0.83 }, { x: 0.9, y: 0.83 }, 0.55, -0.85, 250);

/**
 * Vertical hoist: a carriage on a prismatic slider on the pillar mount carries a boom pinned to BOTH lifting lugs, so
 * the ingot is held rigidly (no pendulum). A position servo lifts it 0.92 m into the hold zone and holds it there.
 */
function hoist(): Genome {
  const c = local(steadyHold, { x: 0, y: 0.55 }), b = local(steadyHold, { x: 0.7, y: 0.6 });
  return genome([
    plate('carriage', c.x, c.y, 0.2, 0.24, { density: 60 }),
    beam('boom', b.x, b.y, 1.2, 0.06, { density: 60 }),
  ], [
    prismatic('lift', 'pillar-top', 'carriage', { x: 0, y: -0.12 }, { x: 0, y: 1 }, [0, 1], positionServo(300, 0.8)),
    weld('carriage-boom', 'carriage', 'boom', { x: 0.1, y: 0.05 }, { x: -0.6, y: 0 }),
    pin('lug-l', 'boom', 'mount:lug-left', { x: 0.25, y: 0 }),
    pin('lug-r', 'boom', 'mount:lug-right', { x: 0.55, y: 0 }),
  ], { controllers: [{ id: 'c', kind: 'constant', value: 0.84 }] });
}

/** A flat probe on a prismatic slider, roped to the puck's pull ring, drawn back 1.6 m out of the slot. */
function puller(): Genome {
  const x0 = -0.65, x1 = 2.05, y = 0.645, L = x1 - x0, c = local(retrieveAlcove, { x: (x0 + x1) / 2, y });
  return genome([beam('probe', c.x, c.y, L, 0.05, { density: 40, friction: 0.3 })], [
    prismatic('slide', 'base', 'probe', { x: -0.6 - (x0 + x1) / 2, y: -0.025 }, { x: 1, y: 0 }, [-1.8, 0], positionServo(250, 0.6)),
    rod('cord', 'probe', 'mount:ring', { x: L / 2, y: 0 }, { x: 0, y: 0 }, Math.hypot(2.36 - x1, 0.72 - y), { rope: true }),
  ], { controllers: [{ id: 'c', kind: 'constant', value: -0.778 }] });
}

/**
 * Passive weigh gate: a light plate pivoted at the chute end, continuing the chute across the gap. A torsional spring
 * (k = 10 N·m/rad) pre-loaded 1.3 rad past its stop (limit 0) holds it shut with about 13 N·m, minus the plate's own
 * weight: a light parcel never opens it, a heavy one does once it is ~0.3 m out. With `rigid`, the same plate is
 * welded shut instead (a mass-blind bridge). Hinge damping is 2 N·m·s/rad (1 until 2026-12-11: with the tightened
 * contacts the faster-snapping gate flung a heavy parcel onto the top of the heavy bin's far wall in variation 3,
 * measured; damping 1.5-2.5, k 9-11 and pre-load 1.2-1.4 all sort every variation).
 */
function weighGate(rigid = false): Genome {
  const ang = (-20 * Math.PI) / 180, L = 0.97, P = { x: 0, y: 1.475 };
  const c = local(sortMass, { x: P.x + (Math.cos(ang) * L) / 2, y: P.y + (Math.sin(ang) * L) / 2 });
  const hinge: JointGene = rigid
    ? weld('hinge', 'mount:chute-end', 'gate', { x: 0, y: 0 }, { x: -L / 2, y: 0 })
    : pin('hinge', 'mount:chute-end', 'gate', { x: 0, y: 0 }, { x: -L / 2, y: 0 }, { limits: [-1.3, 0], stiffness: 10, damping: 2, restAngle: 1.3 });
  return genome([beam('gate', c.x, c.y, L, 0.04, { angle: ang, density: 20, friction: 0.3 })], [hinge]);
}

/**
 * Bridge and ram: a plank pinned across the gap (each end a little below the deck it leaves, so items only ever step
 * down) and a pusher on a 0.8 m ram with 2.1 m of prismatic travel from the rear anchor that shoves the three items over in one train,
 * then backs off 0.25 m so nothing touches them.
 */
function bridgeAndRam(withBridge = true): Genome {
  const ramL = 0.8, travel = 2.0, hi = travel + 0.1;
  const ram = local(platformTransfer, { x: -3.12 + ramL / 2, y: 1.1 }), pusher = local(platformTransfer, { x: -3.12 + ramL + 0.03, y: 1.17 });
  const br = local(platformTransfer, { x: -0.7, y: 0.95 });
  const parts = [
    beam('ram', ram.x, ram.y, ramL, 0.06, { density: 30, friction: 0.2 }),
    plate('pusher', pusher.x, pusher.y, 0.06, 0.24, { density: 30, friction: 0.2 }),
  ];
  const joints: JointGene[] = [
    prismatic('slide', 'a-back', 'ram', { x: -ramL / 2 + 0.02, y: 0 }, { x: 1, y: 0 }, [0, hi], positionServo(250, 0.5)),
    weld('ram-pusher', 'ram', 'pusher', { x: ramL / 2, y: 0 }, { x: -0.03, y: -0.07 }),
  ];
  if (withBridge) {
    parts.push(beam('bridge', br.x, br.y, 0.59, 0.04, { density: 60, friction: 0.2, angle: Math.atan2(-0.02, 0.59) }));
    joints.push(pin('lip-a', 'mount:lip-a', 'bridge', { x: 0, y: 0 }, { x: -0.295, y: 0 }), pin('lip-b', 'mount:lip-b', 'bridge', { x: 0, y: 0 }, { x: 0.295, y: 0 }));
  }
  return genome(parts, joints, {
    controllers: [{ id: 'c', kind: 'sequence', loop: false, steps: [{ duration: 6, value: (2 * travel) / hi - 1 }, { duration: 30, value: (2 * (travel - 0.25)) / hi - 1 }] }],
  });
}

/**
 * Pusher cart: a 1 m chassis on two driven 0.18 m wheels with a 0.36 m front bumper raked forward 0.2 rad (its foot
 * trails, its top leads). It drives down the near ramp, shoves the sack across the pit floor and up the far ramp onto
 * the rim for 7 s, then backs off for 1.5 s. (Until 2026-12-11 the bumper was 0.44 m tall and upright: the nose-down
 * cart then pushed the sack's front corner into the foot of the far ramp, where, with the tightened contacts, it jams
 * at x = 0.77 on the nominal run, measured. Rakes of -0.1 to -0.35 rad with this bumper solve every variation.)
 */
function pusherCart(seconds = 7): Genome {
  const R = 0.18, W = 1.0, cx = -2.2;
  const rake = -0.2, bH = 0.36, bA = { x: -0.03, y: 0.06 }; // bumper anchor (its own frame) welded to the chassis nose
  const nose = { x: cx + W / 2, y: R + 0.12 };
  const ch = local(pitExtract, { x: cx, y: R + 0.12 });
  const bump = local(pitExtract, {
    x: nose.x - (Math.cos(rake) * bA.x - Math.sin(rake) * bA.y), y: nose.y - (Math.sin(rake) * bA.x + Math.cos(rake) * bA.y),
  });
  const wl = local(pitExtract, { x: cx - W / 2 + R, y: R + 0.005 }), wr = local(pitExtract, { x: cx + W / 2 - R, y: R + 0.005 });
  const drive = { motor: { mode: 'velocity', maxTorque: 250, maxSpeed: 8, controller: 'drive' } };
  return genome([
    plate('chassis', ch.x, ch.y, W, 0.2, { density: 120, layer: 1 }),
    plate('bumper', bump.x, bump.y, 0.06, bH, { angle: rake, density: 60, friction: 0.3, layer: 1 }),
    wheel('wl', wl.x, wl.y, R, { density: 100, friction: 2 }),
    wheel('wr', wr.x, wr.y, R, { density: 100, friction: 2 }),
  ], [
    weld('chassis-bumper', 'chassis', 'bumper', { x: W / 2, y: 0 }, bA),
    pin('axle-l', 'chassis', 'wl', { x: -W / 2 + R, y: -0.115 }, { x: 0, y: 0 }, drive),
    pin('axle-r', 'chassis', 'wr', { x: W / 2 - R, y: -0.115 }, { x: 0, y: 0 }, drive),
  ], { controllers: [{ id: 'drive', kind: 'sequence', loop: false, steps: [{ duration: seconds, value: -0.5 }, { duration: 1.5, value: 0.4 }, { duration: 30, value: 0 }] }] });
}

/**
 * The generation-0 random machine (challenge-lab seed 1, pop 32) that solved the first pick-and-place redesign: a
 * motorised link pinned to the eye catapults the box into the tray at 8 m/s, where it lands tumbled. It must not
 * succeed now (gentle-carry rule: box never faster than 2.5 m/s nor tipped past 0.8 rad).
 */
const PICK_PLACE_CATAPULT: Genome = {"formatVersion": 1, "id": "g1-6", "parts": [{"id": "p-cfc0f833", "x": 0.11230682222658278, "y": -0.47770665532567463, "angle": 0.68789086215896, "density": 385.7410057046732, "friction": 0.6685154275037348, "restitution": 0.13040084042586386, "layer": 1, "kind": "beam", "length": 0.29072931596113305, "thickness": 0.044997311671275526}, {"id": "p-327b4f13", "x": 0.6873068222265828, "y": -0.3642780411411485, "angle": -0.015761504739756616, "density": 187.44311309480787, "friction": 0.78476123358123, "restitution": 0.1917356763733551, "layer": 2, "kind": "beam", "length": 0.925501312013336, "thickness": 0.04886329767653953}], "joints": [{"id": "j-8dbe65ef", "a": {"mount": "base"}, "b": {"part": "p-cfc0f833"}, "anchorA": {"x": 0, "y": 0}, "anchorB": {"x": -0.14536465798056653, "y": 0}, "kind": "weld"}, {"id": "j-b6329cc7", "a": {"part": "p-cfc0f833"}, "b": {"part": "p-327b4f13"}, "anchorA": {"x": 0.14536465798056653, "y": 0}, "anchorB": {"x": -0.4623025968215112, "y": -0.028425083067939085}, "kind": "revolute", "limits": null, "motor": {"mode": "velocity", "maxTorque": 145.48430431634188, "maxSpeed": 4, "controller": "c-3bd7704f"}}, {"id": "j-feffebf6", "a": {"mount": "eye"}, "b": {"part": "p-327b4f13"}, "anchorA": {"x": 0, "y": 2.7755575615628914e-17}, "anchorB": {"x": 0.4631987151918248, "y": -0.028425083067939085}, "kind": "revolute", "limits": null, "motor": null}], "gears": [], "sensors": [], "controllers": [{"id": "c-3bd7704f", "kind": "neuron", "inputs": [], "bias": 0.5460382346063852}], "lineage": {"parents": [], "generation": 0, "operator": "random"}};

function evaluate(spec: ChallengeSpec, g: Genome, variation: number | 'all' = 'all') {
  const v = validateChallenge(spec);
  expect(v.ok).toBe(true);
  expect(realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error')).toEqual([]);
  return evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation });
}

/**
 * A motorised arm on the pillar anchor carries a spreader bar at its tip; two rods sling the spreader to both lifting
 * eyes. The shoulder turns +0.7 rad/s for 1.5 s while the wrist counter-rotates, so the spreader (and the bracket)
 * stays level; both servos then hold.
 */
function spreaderHoist(): Genome {
  const sp = { x: 0.6, y: 1.2 }, A = { x: 0, y: 0.63 }, T = { x: 1.45, y: 0.95 };
  const L = Math.hypot(T.x - A.x, T.y - A.y), ang = Math.atan2(T.y - A.y, T.x - A.x), mid = { x: (A.x + T.x) / 2, y: (A.y + T.y) / 2 };
  const loc = (p: { x: number; y: number }) => {
    const dx = p.x - mid.x, dy = p.y - mid.y;
    return { x: dx * Math.cos(ang) + dy * Math.sin(ang), y: -dx * Math.sin(ang) + dy * Math.cos(ang) };
  };
  const servo = (controller: string) => ({ motor: { mode: 'velocity', maxTorque: 500, maxSpeed: 1, controller } });
  return genome([
    beam('arm', mid.x - sp.x, mid.y - sp.y, L, 0.06, { angle: ang, density: 60 }),
    beam('spreader', T.x - sp.x, T.y - sp.y, 0.8, 0.06, { density: 60, layer: 1 }),
  ], [
    pin('shoulder', 'mount:anchor', 'arm', { x: 0, y: 0 }, loc(A), servo('up')),
    pin('wrist', 'arm', 'spreader', loc(T), { x: 0, y: 0 }, servo('level')),
    rod('sling-l', 'spreader', 'mount:eye-left', { x: -0.3, y: 0 }, { x: 0, y: 0 }, 0.81),
    rod('sling-r', 'spreader', 'mount:eye-right', { x: 0.3, y: 0 }, { x: 0, y: 0 }, 0.81),
  ], {
    controllers: [
      { id: 'up', kind: 'sequence', loop: false, steps: [{ duration: 1.5, value: 0.7 }, { duration: 30, value: 0 }] },
      { id: 'level', kind: 'sequence', loop: false, steps: [{ duration: 1.5, value: -0.7 }, { duration: 30, value: 0 }] },
    ],
  });
}

describe('handling reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('handling-irregular-lift: a levelled spreader hoist slung from both lifting eyes holds the bracket on every variation', () => {
    const v = validateChallenge(irregularLift);
    expect(v.ok).toBe(true);
    const g = spreaderHoist();
    expect(realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error')).toEqual([]);
    const r = evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation: 'all' });
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.85);
  }, 120_000);

  const cases: { spec: ChallengeSpec; what: string; ref: () => Genome; minFitness: number; naive: [string, () => Genome][] }[] = [
    { spec: pickPlace, what: 'a pedestal arm roped to the lifting eye swings the box over and sets it down in the tray', ref: pickPlaceArm, minFitness: 0.95, naive: [['do nothing', inert]] },
    { spec: steadyHold, what: 'a prismatic hoist pinned to both lugs lifts the ingot and holds it through the shoves', ref: hoist, minFitness: 0.9, naive: [['do nothing', inert]] },
    { spec: retrieveAlcove, what: 'a flat slider probe roped to the pull ring draws the puck out onto the shelf', ref: puller, minFitness: 0.9, naive: [['do nothing', inert]] },
    { spec: stack, what: 'a pillar arm roped to block 2 swings it over and sets it on block 1', ref: stackArm, minFitness: 0.9, naive: [['do nothing', inert]] },
    {
      spec: sortMass, what: 'a passive pre-loaded spring trapdoor drops heavy parcels and lets light ones cross', ref: () => weighGate(), minFitness: 0.95,
      naive: [['do nothing (all fall into the heavy bin)', inert], ['a rigid bridge (all cross to the light bin)', () => weighGate(true)]],
    },
    {
      spec: platformTransfer, what: 'a pinned bridge plank and a ram push all three items across onto deck B', ref: () => bridgeAndRam(), minFitness: 0.85,
      naive: [['do nothing', inert], ['the ram without a bridge (items fall into the gap)', () => bridgeAndRam(false)]],
    },
    {
      spec: pitExtract, what: 'a pusher cart shoves the sack up the far ramp onto the rim and backs off', ref: () => pusherCart(), minFitness: 0.9,
      naive: [['do nothing', inert], ['a cart that stops in the pit', () => pusherCart(3)]],
    },
  ];

  it('handling-pick-place: the gen-0 catapult arm that used to solve it is no longer a success', () => {
    const r = evaluate(pickPlace, PICK_PLACE_CATAPULT, 0);
    expect(r.score.metrics.peakSpeed).toBeGreaterThan(2.5);
    expect(r.score.success).toBe(false);
    expect(r.fitness).toBeLessThan(0.3);
  }, 60_000);

  for (const c of cases) {
    it(`${c.spec.id}: ${c.what}, on every variation`, () => {
      const r = evaluate(c.spec, r3(c.ref()));
      expect(r.valid).toBe(true);
      expect(r.score.success, JSON.stringify(r.score.metrics)).toBe(true);
      expect(r.fitness).toBeGreaterThan(c.minFitness);
    }, 120_000);

    for (const [label, build] of c.naive) {
      it(`${c.spec.id}: ${label} does not succeed`, () => {
        const r = evaluate(c.spec, r3(build()), 0);
        expect(r.score.success).toBe(false);
        expect(r.fitness).toBeLessThan(0.6);
      }, 60_000);
    }
  }
});
