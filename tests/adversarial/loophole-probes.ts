/**
 * Generic "cheap trick" probes run against every challenge (seed + library):
 * the empty machine, a tiny part, a single heavy block, a part flung by a
 * strong motor, a machine welded to every mount, a machine that immediately
 * falls apart, and a plain motorised cart. None of these is a real solution;
 * a challenge that reports `success` for one of them has a fitness loophole.
 */
import { Rng, type ChallengeSpec, type EvalResult, type Genome, type JointKind, type PartGene, type PartKind } from '../../src/core';
import { resolveChallenge } from '../../src/challenge';
import { genomeOps } from '../../src/genome';
import { constant, ctxOf, envelopeBuild, evalG, genome, resultViolations, toBuild } from './helpers';

export interface ProbeOutcome { probe: string; valid: boolean; fitness: number; success: boolean; reason?: string; repaired?: boolean; violations: string[] }

const PART_PREF: PartKind[] = ['plate', 'beam', 'polygon', 'weight', 'wheel', 'gear', 'cam'];

function makePart(kind: PartKind, id: string, x: number, y: number, w: number, h: number, density: number, layer = 0): PartGene {
  const b = { id, x, y, angle: 0, density, friction: 0.8, restitution: 0, layer };
  const r = Math.max(0.03, Math.min(w, h) / 2);
  switch (kind) {
    case 'plate': return { ...b, kind, width: w, height: h };
    case 'beam': return { ...b, kind, length: Math.max(w, h), thickness: Math.max(0.03, Math.min(w, h)) };
    case 'polygon': return { ...b, kind, vertices: [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }] };
    case 'weight': return { ...b, kind, radius: r };
    case 'wheel': return { ...b, kind, radius: r };
    case 'gear': return { ...b, kind, radius: r, teeth: 20 };
    case 'cam': return { ...b, kind, baseRadius: r, lobeRadius: r / 2, eccentricity: r / 2 };
  }
}

function areaOf(p: PartGene): number {
  switch (p.kind) {
    case 'plate': return p.width * p.height;
    case 'beam': return p.length * p.thickness;
    case 'polygon': return 1; // only used with unit-ish boxes below
    default: return Math.PI * ('radius' in p ? p.radius ** 2 : 0.01);
  }
}

function jointKind(spec: ChallengeSpec, pref: JointKind[]): JointKind | null {
  return pref.find((k) => spec.build.allowedJoints.includes(k)) ?? null;
}

/** Build the probe genomes for a (resolved) challenge. Unbuildable probes are omitted. */
export function probeGenomes(spec: ChallengeSpec): Record<string, Genome> {
  const B = spec.build, L = B.limits;
  const env = envelopeBuild(spec);
  const kind = PART_PREF.find((k) => B.allowedParts.includes(k)) ?? B.allowedParts[0];
  const cx = env.cx, cy = env.cy;
  const out: Record<string, Genome> = {};
  const fitMass = (p: PartGene): PartGene => {
    const a = areaOf(p);
    const maxArea = L.maxMaterialArea ?? Infinity;
    if (a > maxArea * 0.98) return p;
    const d = Math.min(8000, Math.max(20, (L.maxMass * 0.97) / a));
    const min = L.minMass ?? 0;
    return { ...p, density: Math.max(d, Math.min(8000, (min * 1.03) / a)) };
  };

  out.empty = genome([]);
  out.tiny = genome([makePart(kind, 'tiny', cx, cy, 0.1, 0.1, 100)]);

  // heavy block: as big as the envelope / area budget allows, as heavy as maxMass allows
  {
    let w = Math.min(env.w * 0.9, 5.9), h = Math.min(env.h * 0.6, 5.9);
    const maxArea = (L.maxMaterialArea ?? Infinity) * 0.95;
    if (w * h > maxArea) { const f = Math.sqrt(maxArea / (w * h)); w *= f; h *= f; }
    if (w * h * 20 > L.maxMass) { const f = Math.sqrt((L.maxMass * 0.95) / (w * h * 20)); w *= f; h *= f; }
    w = Math.max(0.06, w); h = Math.max(0.06, h);
    out['heavy-block'] = genome([fitMass(makePart(kind === 'beam' || kind === 'plate' || kind === 'polygon' ? kind : 'plate', 'block', cx, env.min.y + h / 2 + 0.05, w, h, 100))]);
  }

  // part flung by a strong motor: base + arm, maximum torque & speed, full-on command
  const rev = jointKind(spec, ['revolute']);
  if (B.allowMotors && rev && L.maxMotors >= 1 && L.maxParts >= 2 && B.allowedControllers.includes('constant')) {
    const armL = Math.min(env.w * 0.45, 2.5);
    const base = makePart(kind === 'beam' ? 'beam' : B.allowedParts.includes('plate') ? 'plate' : kind, 'base', cx, cy, 0.5, 0.3, 300);
    const arm = makePart(B.allowedParts.includes('beam') ? 'beam' : kind, 'arm', cx + armL / 2, cy, armL, 0.06, 20, 1);
    const g = genome([base, arm], [{
      id: 'fling', kind: 'revolute', a: { part: 'base' }, b: { part: 'arm' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -armL / 2, y: 0 },
      motor: { mode: 'velocity', maxTorque: L.maxMotorTorque, maxSpeed: L.maxMotorSpeed, controller: 'on' },
    }], { controllers: [constant('on', 1)] });
    out.flung = g;
    // plain motorised cart (a legitimate baseline for locomotion-style briefs)
    if (B.allowedParts.includes('wheel') && L.maxParts >= 3 && L.maxMotors >= 2) {
      const r = Math.min(0.3, env.h / 4);
      const y0 = env.min.y + r + 0.05;
      const chassis = makePart(B.allowedParts.includes('plate') ? 'plate' : kind, 'ch', cx, y0, Math.min(1.6, env.w * 0.8), Math.max(0.06, r), 60);
      const dx = Math.min(0.6, env.w * 0.35);
      const wl = makePart('wheel', 'wl', cx - dx, y0, r, r, 60, 1), wr = makePart('wheel', 'wr', cx + dx, y0, r, r, 60, 1);
      (wl as { radius: number }).radius = r; (wr as { radius: number }).radius = r;
      const m = { mode: 'velocity' as const, maxTorque: L.maxMotorTorque, maxSpeed: L.maxMotorSpeed, controller: 'on' };
      out.cart = genome([chassis, wl, wr], [
        { id: 'jl', kind: 'revolute', a: { part: 'ch' }, b: { part: 'wl' }, anchorA: { x: -dx, y: 0 }, anchorB: { x: 0, y: 0 }, motor: m },
        { id: 'jr', kind: 'revolute', a: { part: 'ch' }, b: { part: 'wr' }, anchorA: { x: dx, y: 0 }, anchorB: { x: 0, y: 0 }, motor: m },
      ], { controllers: [constant('on', -1)] });
    }
  }

  // welded to every (ground) mount inside the envelope
  {
    const parts: PartGene[] = [];
    const joints: Genome['joints'] = [];
    const use = new Map<string, number>();
    for (const m of spec.mounts) {
      if (m.on !== 'ground' || parts.length >= L.maxParts) continue;
      const jk = (m.allowedJoints ?? B.allowedJoints).find((k) => (k === 'weld' || k === 'revolute') && B.allowedJoints.includes(k));
      if (!jk) continue;
      const p = toBuild(spec, m.position);
      if (p.x < env.min.x || p.x > env.max.x || p.y < env.min.y || p.y > env.max.y) continue;
      const id = `m${parts.length}`;
      const s = 0.12;
      const px = Math.min(Math.max(p.x, env.min.x + s / 2), env.max.x - s / 2), py = Math.min(Math.max(p.y, env.min.y + s / 2), env.max.y - s / 2);
      parts.push(makePart(kind, id, px, py, s, s, 200));
      joints.push({ id: `w${parts.length}`, kind: jk, a: { mount: m.id }, b: { part: id }, anchorA: { x: 0, y: 0 }, anchorB: { x: p.x - px, y: p.y - py } } as Genome['joints'][number]);
      use.set(m.id, 1);
    }
    if (parts.length) out['welded-to-mounts'] = genome(parts, joints);
  }

  // falls apart: a stack held together by welds that break at 1 N
  {
    const wj = jointKind(spec, ['weld', 'revolute']);
    if (wj && L.maxParts >= 3) {
      const s = Math.min(0.4, env.w / 4, env.h / 4);
      const parts = [0, 1, 2].map((i) => makePart(kind, `s${i}`, cx, env.min.y + 0.05 + s / 2 + i * s, s, s, 100, 0));
      const joints = [0, 1].map((i) => ({
        id: `b${i}`, kind: wj, a: { part: `s${i}` }, b: { part: `s${i + 1}` }, anchorA: { x: 0, y: s / 2 }, anchorB: { x: 0, y: -s / 2 }, breakForce: 1,
      })) as Genome['joints'];
      out['falls-apart'] = genome(parts, joints);
    }
  }
  return out;
}

/** Run every probe on the nominal variation. Probes the validator rejects are retried once through repair(). */
export function runProbes(raw: ChallengeSpec, seed = 1): ProbeOutcome[] {
  const spec = resolveChallenge(raw, { seed, variationIndex: 0 });
  const ctx = ctxOf(spec);
  const res: ProbeOutcome[] = [];
  for (const [name, g] of Object.entries(probeGenomes(spec))) {
    let r: EvalResult = evalG(raw, g, { seed, variation: 0, maxWallMs: 60000 });
    let repaired = false;
    if (!r.valid && name !== 'empty' && r.integrity.includes('invalid-genome')) {
      const fixed = genomeOps.repair(g, ctx, new Rng(seed));
      if (fixed) { r = evalG(raw, fixed, { seed, variation: 0, maxWallMs: 60000 }); repaired = true; }
    }
    res.push({ probe: name, valid: r.valid, fitness: r.fitness, success: r.score.success, reason: r.score.disqualified?.id, repaired, violations: resultViolations(r) });
  }
  return res;
}

/** Every ChallengeSpec exported anywhere under src/challenges/{seed,library} — including files not yet registered in a barrel. */
export function discoverChallenges(mods: Record<string, Record<string, unknown>>): ChallengeSpec[] {
  const specs = new Map<string, ChallengeSpec>();
  const isSpec = (v: unknown): v is ChallengeSpec => !!v && typeof v === 'object' && (v as ChallengeSpec).formatVersion === 1
    && typeof (v as ChallengeSpec).id === 'string' && !!(v as ChallengeSpec).simulation && Array.isArray((v as ChallengeSpec).objectives);
  for (const m of Object.values(mods)) for (const v of Object.values(m)) for (const s of Array.isArray(v) ? v : [v]) if (isSpec(s)) specs.set(s.id, s);
  return [...specs.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Probes that are never a real solution. */
export const TRIVIAL_PROBES = ['empty', 'tiny', 'heavy-block', 'welded-to-mounts', 'falls-apart'];
/** Fitness above which a trivial probe is called out as a loophole. */
export const TRIVIAL_FITNESS_LIMIT = 0.6;

/** Known loopholes (challenge id → what wins). Tests for these are `it.fails` until the challenge is fixed. */
export const KNOWN_LOOPHOLES: Record<string, string> = {
  'civil-impact-barrier': 'an unanchored 60 kg block (heavy-block, fitness 0.93) and even a stack that falls apart (0.88) reach SUCCESS',
  'robo-passive-walker': 'a single 0.1 m plate scores 0.667: the fixed 20 N·s start impulse launches a ~1 kg machine 16 m down the slope',
  'auto-distributor': 'three static plates welded to the mounts score 0.667 (balls bounce into bins without any switching mechanism)',
  'robo-balance-platform': 'a passive 1.3 × 0.95 m block (heavy-block, fitness 0.916) reaches SUCCESS: wide + tall enough for COM ≥ 45 cm and upright without any active balancing',
  'energy-vibration': 'a single loose 0.1 m plate scores 0.78 nominal / 0.67 robust: the unmodified frame only reaches RMS 0.13 m/s, far below the normalize.worst of 0.35 m/s',
  'civil-even-pads': 'a single rigid heavy block scores 0.665 (rigid bodies share load perfectly; no stiffness/strength model)',
};
