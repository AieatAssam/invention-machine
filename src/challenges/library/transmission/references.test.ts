/**
 * Reference solutions: hand-built genomes proving that the hardest transmission briefs are solvable under the real
 * physics stack (and pinning roughly how well a textbook design scores).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChallengeSpec, Genome } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { beam, frictionDrive, genome, pin, rod, weld } from './refkit';
import { transAroundObstacle, transCrankLift, transLinearToRotary, transReduction, transReverser, transSpeedUp, transTwinPistons } from './index';

function check(spec: ChallengeSpec, g: Genome, variation: number | 'all' = 0) {
  const v = validateChallenge(spec);
  expect(v.ok).toBe(true);
  const issues = realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error');
  expect(issues).toEqual([]);
  return evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation });
}

/** Slider-crank: a crank of radius r welded to the flywheel hub at angle th, rod to the piston wrist pin. */
function sliderCrank(r: number, th: number): Genome {
  const sx = 0.3; // spawn x; flywheel axle at world (0, 1), piston pin at (0.95, 1)
  const tip = { x: r * Math.cos(th), y: 1 + r * Math.sin(th) };
  return genome([beam('crank', (r / 2) * Math.cos(th) - sx, (r / 2) * Math.sin(th), r + 0.04, 0.05, { angle: th, density: 200 })], [
    weld('hub', 'mount:output-hub', 'crank', { x: 0, y: 0 }, { x: -r / 2, y: 0 }),
    rod('conrod', 'crank', 'mount:piston-pin', { x: r / 2, y: 0 }, { x: 0, y: 0 }, Math.hypot(0.95 - tip.x, 1 - tip.y)),
  ]);
}

/**
 * Walking beam for the crank lift: a crank of radius r on the input hub (0, 0.9) drives, through a coupler rod of length
 * c, the left end E of a beam pivoted overhead at P (arms a left, b right); a rod hangs from the right end R to the
 * platform pin (0.75, 0.5). Built at the crank angle where R is lowest, so the platform starts on its lower stop.
 */
function walkingBeam(r = 0.28, c = 0.6, a = 0.45, b = 0.53): Genome {
  const P = { x: 0.45, y: 1.5 }, H = { x: 0, y: 0.9 }, Q = { x: 0.75, y: 0.5 }, sp = { x: 0.2, y: 0.9 };
  const pose = (th: number) => {
    const T = { x: H.x + r * Math.cos(th), y: H.y + r * Math.sin(th) };
    const dx = T.x - P.x, dy = T.y - P.y, d = Math.hypot(dx, dy);
    const l = (a * a - c * c + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - l * l));
    const mx = P.x + (l * dx) / d, my = P.y + (l * dy) / d;
    const E1 = { x: mx + (h * dy) / d, y: my - (h * dx) / d }, E2 = { x: mx - (h * dy) / d, y: my + (h * dx) / d };
    const E = E1.x < E2.x ? E1 : E2;
    const psi = Math.atan2(E.y - P.y, E.x - P.x);
    return { th, T, E, R: { x: P.x - b * Math.cos(psi), y: P.y - b * Math.sin(psi) } };
  };
  let low = pose(0);
  for (let i = 1; i < 720; i++) { const s = pose((i / 720) * 2 * Math.PI); if (s.R.y < low.R.y) low = s; }
  const { th, T, E, R } = low;
  const wAng = Math.atan2(R.y - E.y, R.x - E.x), wc = { x: (E.x + R.x) / 2, y: (E.y + R.y) / 2 };
  const loc = (p: { x: number; y: number }) => {
    const ddx = p.x - wc.x, ddy = p.y - wc.y;
    return { x: ddx * Math.cos(wAng) + ddy * Math.sin(wAng), y: -ddx * Math.sin(wAng) + ddy * Math.cos(wAng) };
  };
  return genome([
    beam('crank', (H.x + T.x) / 2 - sp.x, (H.y + T.y) / 2 - sp.y, r + 0.04, 0.05, { angle: th, density: 100 }),
    beam('walk', wc.x - sp.x, wc.y - sp.y, a + b + 0.04, 0.06, { angle: wAng, density: 100, layer: 1 }),
  ], [
    weld('hub', 'mount:hub', 'crank', { x: 0, y: 0 }, { x: -r / 2, y: 0 }),
    rod('coupler', 'crank', 'walk', { x: r / 2, y: 0 }, loc(E), c),
    pin('pivot', 'mount:beam-pivot', 'walk', { x: 0, y: 0 }, loc(P)),
    rod('lifter', 'walk', 'mount:lift-pin', loc(R), { x: 0, y: 0 }, Math.hypot(R.x - Q.x, R.y - Q.y)),
  ]);
}

/**
 * Quartered side rods over the wall (as on a steam locomotive): two rigid arched coupling frames, each pinned to a crank
 * of radius 0.15 on both shafts, the second pair of cranks (welded to the hubs) 90° out of phase so the frames never pass
 * a dead centre together. Each frame translates on a 0.15 m circle, so its top bar must clear the 1.2 m wall by 0.3 m.
 */
function quarteredArches(): Genome {
  const sp = { x: 0.8, y: 1.2 }, t = 0.05, density = 40;
  const frame = (k: string, xL: number, xR: number, y0: number, top: number, layer: number) => {
    const leg = top - y0, w = xR - xL;
    return {
      leg,
      parts: [
        beam(`${k}L`, xL - sp.x, (y0 + top) / 2 - sp.y, leg + 0.04, t, { angle: Math.PI / 2, density, layer }),
        beam(`${k}T`, (xL + xR) / 2 - sp.x, top - sp.y, w + 0.04, t, { density, layer }),
        beam(`${k}R`, xR - sp.x, (y0 + top) / 2 - sp.y, leg + 0.04, t, { angle: Math.PI / 2, density, layer }),
      ],
      joints: [weld(`${k}lt`, `${k}L`, `${k}T`, { x: leg / 2, y: 0 }, { x: -w / 2, y: 0 }), weld(`${k}rt`, `${k}R`, `${k}T`, { x: leg / 2, y: 0 }, { x: w / 2, y: 0 })],
    };
  };
  // frame a on the challenge crank pins (0, 0.75) / (1.6, 0.75); frame b on welded cranks pointing along +x
  const a = frame('a', 0, 1.6, 0.75, 1.65, 0), b = frame('b', 0.15, 1.75, 0.6, 1.9, 1);
  return genome([
    ...a.parts, ...b.parts,
    beam('ci', 0.075 - sp.x, 0.6 - sp.y, 0.19, 0.05, { density, layer: 2 }), beam('co', 1.675 - sp.x, 0.6 - sp.y, 0.19, 0.05, { density, layer: 2 }),
  ], [
    ...a.joints, ...b.joints,
    pin('pi', 'mount:input-pin', 'aL', { x: 0, y: 0 }, { x: -a.leg / 2, y: 0 }),
    pin('po', 'mount:output-pin', 'aR', { x: 0, y: 0 }, { x: -a.leg / 2, y: 0 }),
    weld('wi', 'mount:input-hub', 'ci', { x: 0, y: 0 }, { x: -0.075, y: 0 }),
    weld('wo', 'mount:output-hub', 'co', { x: 0, y: 0 }, { x: -0.075, y: 0 }),
    pin('qi', 'ci', 'bL', { x: 0.075, y: 0 }, { x: -b.leg / 2, y: 0 }),
    pin('qo', 'co', 'bR', { x: 0.075, y: 0 }, { x: -b.leg / 2, y: 0 }),
  ]);
}

/**
 * Anti-phase rocker for the twin pistons: a crank welded to the input hub (radius 0.15, starting at -45°) drives a rigid
 * lever pivoted on the central frame mount through a coupler. The lever's two ends (±0.48 m) hang on fixed-length rods
 * to the piston pins, so one piston rises exactly while the other falls and the phase error stays near zero. The
 * coupler meets the lever 0.45 m from the pivot, so the lever swings about ±0.33 rad and the pistons about ±0.16 m,
 * inside their ±0.2 m slides. (Until 2026-12-11 it met the lever at 0.25 m: that demands a ±0.6 rad swing, which drove
 * piston A onto its lower stop and jammed the crank for seconds at a time; with the stiffer solver of the 2026-12-11
 * contact tightening (more solver iterations, so firmer joint limits) the input then managed only 4-6 strokes per variation,
 * measured.)
 */
function antiPhaseRocker(phi0 = -Math.PI / 4, pd = 0.45): Genome {
  const r = 0.15, hub = { x: 0, y: 0.7 }, sp = { x: 0, y: 1 }, e = 0.48;
  const C = { x: hub.x + r * Math.cos(phi0), y: hub.y + r * Math.sin(phi0) };
  const Lc = Math.hypot(pd - C.x, 1.2 - C.y);
  const cm = { x: (hub.x + C.x) / 2 - sp.x, y: (hub.y + C.y) / 2 - sp.y };
  const LA = Math.hypot(-0.5 + e, 1.41 - 1.2), LB = Math.hypot(0.5 - e, 1.41 - 1.2);
  return genome([
    beam('crank', cm.x, cm.y, r, 0.05, { angle: phi0, density: 20 }),
    beam('lever', 0, 1.2 - sp.y, 2 * e + 0.04, 0.05, { density: 20, layer: 1 }),
  ], [
    weld('hub', 'mount:input-hub', 'crank', { x: 0, y: 0 }, { x: -r / 2, y: 0 }),
    rod('coupler', 'crank', 'lever', { x: r / 2, y: 0 }, { x: pd, y: 0 }, Lc),
    pin('pivot', 'mount:beam-pivot', 'lever', { x: 0, y: 0 }, { x: 0, y: 0 }),
    rod('rodA', 'lever', 'mount:piston-a-pin', { x: -e, y: 0 }, { x: 0, y: 0 }, LA),
    rod('rodB', 'lever', 'mount:piston-b-pin', { x: e, y: 0 }, { x: 0, y: 0 }, LB),
  ]);
}

describe('transmission reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('trans-speed-up: a 3.25:1 friction-wheel pair (0.52 m / 0.16 m), one wheel welded to each hub, solves it on every variation', () => {
    const r = check(transSpeedUp, frictionDrive(0.34, 0, 0.68, 0.52, 0.16), 'all');
    expect(r.valid).toBe(true);
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.75);
  }, 120_000);

  it('trans-reduction: a 1:4 friction-wheel pair (0.1 m / 0.4 m) hits the ratio within 1 %', () => {
    const r = check(transReduction, frictionDrive(0.25, 0, 0.5, 0.1, 0.4), 'all');
    expect(r.score.success).toBe(true);
    expect(Math.abs((r.score.metrics.ratio as number) - 0.25)).toBeLessThan(0.0025);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 120_000);

  it('trans-linear-to-rotary: a slider-crank (0.22 m crank = half the stroke, 0.95 m rod) turns the flywheel continuously', () => {
    const r = check(transLinearToRotary, sliderCrank(0.22, (-83.25 * Math.PI) / 180), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 120_000);

  it('trans-around-obstacle: two quartered arched side-rod frames transmit 1:1 over the wall on every variation', () => {
    const r = check(transAroundObstacle, quarteredArches(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 120_000);

  it('trans-crank-lift: a crank + coupler + overhead walking beam lifts the platform above 0.6 m three times', () => {
    const r = check(transCrankLift, walkingBeam());
    expect(r.score.success).toBe(true);
    expect(r.score.metrics.peak as number).toBeGreaterThan(0.65);
    expect(r.fitness).toBeGreaterThan(0.65);
  }, 120_000);

  it('trans-reverser: two equal friction wheels between the hubs run the output at -1 on every variation', () => {
    const r = check(transReverser, frictionDrive(0.35, 0, 0.7, 0.35, 0.35, 0.01), 'all');
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 120_000);

  it('trans-twin-pistons: a crank-driven rigid lever with fixed-length rods gives seven anti-phase strokes on every variation', () => {
    const r = check(transTwinPistons, antiPhaseRocker(), 'all');
    expect(r.score.success).toBe(true);
    expect(r.score.metrics.phaseError as number).toBeLessThan(0.25);
    expect(r.fitness).toBeGreaterThan(0.95);
  }, 120_000);
});
