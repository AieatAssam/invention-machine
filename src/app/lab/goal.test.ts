import { describe, expect, it } from 'vitest';
import { ALL_CHALLENGES } from '@/challenges';
import type { ChallengeSpec, EvalResult, Expr } from '@/core';
import { authorSolvedSentence, deriveGoal, fmtNum, FITNESS_LEGEND, liveView, sentence, successView, type GoalModel } from './goal';

const byId = (id: string): ChallengeSpec => {
  const c = ALL_CHALLENGES.find((x) => x.id === id);
  if (!c) throw new Error(`missing built-in ${id}`);
  return c;
};

/** The smallest spec the importer accepts: only the required fields, with the optional ones left out. */
function minimalSpec(success: Expr, extra: Partial<ChallengeSpec> = {}): ChallengeSpec {
  return {
    formatVersion: 1,
    id: 'custom-min',
    title: 'Minimal custom',
    summary: '',
    description: '',
    category: 'experimental',
    tags: [],
    difficulty: 1,
    visual: { description: '' },
    world: { bounds: { min: { x: -2, y: -1 }, max: { x: 4, y: 4 } }, gravity: { x: 0, y: -9.81 } },
    materials: {},
    terrain: [],
    objects: [],
    joints: [],
    regions: [],
    mounts: [],
    build: {
      spawn: { x: 0, y: 0, angle: 0 },
      envelope: { min: { x: -1, y: 0 }, max: { x: 1, y: 2 } },
      allowedParts: ['beam'],
      allowedJoints: ['revolute'],
      allowedControllers: ['constant'],
      allowMotors: false,
      allowSensors: true,
      allowGears: true,
      limits: { maxParts: 4, maxJoints: 4, maxMass: 5, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0 },
    },
    simulation: { duration: 5, timestep: 1 / 60, settleTime: 0 },
    events: [],
    variations: { count: 0, params: [] },
    metrics: {},
    objectives: [],
    success,
    penalties: [],
    disqualify: [],
    ...extra,
  } as ChallengeSpec;
}

/** A minimal evaluation result; only the fields the goal view reads are meaningful. */
function result(over: Partial<EvalResult['score']> & { valid?: boolean; fitness?: number; fitnessWorst?: number; integrity?: EvalResult['integrity'] } = {}): EvalResult {
  const { valid = true, fitness = 0.5, fitnessWorst = fitness, integrity = [], ...score } = over;
  return {
    genomeId: 'g', challengeId: 'c', valid, integrity,
    score: { fitness, objectives: {}, normalized: {}, metrics: {}, penalties: {}, success: false, disqualified: null, ...score },
    fitness, fitnessWorst, physical: {} as EvalResult['physical'], behavior: [], simSteps: 0, simTime: 0, wallMs: 0,
  } as EvalResult;
}

const ALL_TEXT = (g: GoalModel) => JSON.stringify(g);

describe('goal text: built-in challenges from different categories', () => {
  it('handling: the bracket lift states its hold zone, tilt, speed and the 3 s hold', () => {
    const g = deriveGoal(byId('handling-irregular-lift'));
    expect(g.brief).toBe('Lift an L-shaped bracket with an off-centre knob into the air and hold it level.');
    expect(g.success.author).toBe('Solved when the bracket is held lifted and level for 3 continuous seconds.');
    expect(g.success.rule).toBe('All of these must hold together, without a break, for at least 3 s:');
    expect(g.success.items).toEqual([
      'The L-bracket with knob is inside the “Hold zone”',
      'Final tilt is below 0.25 rad',
      'Speed of the L-bracket with knob is below 0.15 m/s',
      'The L-bracket with knob is not touching the ground',
    ]);
    const held = g.scoring.objectives.find((o) => o.id === 'held');
    expect(held).toMatchObject({ emphasis: 'mostly', direction: 'More is better', range: '0 at 0 s, 1 at 8 s' });
    expect(g.scoring.disqualify).toEqual(['Bracket thrown out of the cell', 'Machine left the cell']);
    expect(g.limits).toContain('At most 4 motors, torque up to 500 N·m (N for sliders), speed up to 4 rad/s (m/s for sliders).');
    expect(g.limits).toContain('Scored run: 14 s after a 0.5 s settling period.');
    expect(g.zones).toEqual([expect.objectContaining({ role: 'target', label: 'Hold zone' })]);
    expect(g.zones[0].text).toContain('Target zone “Hold zone”: green outline');
    expect(g.variations).toMatch(/^Judged on 4 randomised versions of the world \(varying .*\)\. The worst case counts\.$/);
  });

  it('locomotion: the stair climber needs every part on the landing, with the forward-progress numbers', () => {
    const g = deriveGoal(byId('loco-stairs'));
    expect(g.success.rule).toBe('All of these must be true:');
    expect(g.success.items).toEqual(['Final lowest point is at least 1.56 m', 'Left edge is at least 8.85 m']);
    expect(g.scoring.objectives.find((o) => /Time to reach/.test(o.label))).toMatchObject({ direction: 'Less is better', range: '0 at 16 s, 1 at 4 s' });
    expect(g.scoring.disqualify).toContain('Launched into the air (lowest point above 4.6 m)');
    expect(g.limits).toContain('Build area: every part must start inside x 0 to 3.4 m and height 0 to 1.8 m.');
    expect(g.zones.map((z) => z.label)).toEqual(['Landing']);
  });

  it('automation: the token counter lists its limits, forbidden-free build rules and event schedule', () => {
    const g = deriveGoal(byId('auto-counter'));
    expect(g.limits).toEqual(expect.arrayContaining(['No motors allowed.', 'No sensors allowed.', 'No gears allowed.']));
    expect(g.limits).toContain('At most 4 springs, stiffness up to 3000 N/m.');
    expect(g.events[0]).toBe('At 0 s, the token 1 is released.');
    expect(g.events).toHaveLength(8);
    expect(g.success.items[0]).toBe('Tokens in the pit equals 8 (within 0.01)');
    // the counter's long tracking expression is named by its metric, not spelled out
    expect(g.success.items.join(' ')).not.toMatch(/\|\(/);
  });

  it('crate lift and elevator show the author sentence, penalties in words and the start zone', () => {
    const crate = deriveGoal(byId('crate-lift'));
    expect(crate.success.items).toContain('The crate is inside the “Deck”');
    expect(crate.scoring.penalties).toEqual(['Crate smashed: −0.3 while the crate is broken']);
    const elevator = deriveGoal(byId('auto-elevator-cycle'));
    expect(elevator.success.rule).toBeNull();
    expect(elevator.success.items).toEqual(['Cans delivered intact is at least 5']);
    expect(elevator.zones.map((z) => z.role)).toEqual(['target', 'start']);
  });
});

describe('goal text: every built-in', () => {
  it('derives a brief, scored objectives and a success test without falling back to generic wording', () => {
    for (const c of ALL_CHALLENGES) {
      const g = deriveGoal(c);
      const text = ALL_TEXT(g);
      expect(g.brief.length, c.id).toBeGreaterThan(10);
      expect(text, c.id).not.toMatch(/custom check|undefined|NaN|\[object/);
      expect(g.success.items.length > 0 || g.success.constant !== null, c.id).toBe(true);
      expect(g.scoring.objectives.length, c.id).toBe(c.objectives.length);
    }
  });
});

describe('goal text: minimal custom challenge with missing optional fields', () => {
  it('falls back to the first brief sentences and the id when labels are missing', () => {
    const spec = minimalSpec({ op: 'gt', args: [{ op: 'posY', ref: 'object:box' }, 1.5] }, {
      summary: '', description: 'Get the box up. Keep it there. Solved when the box is above 1.5 m.',
    });
    const g = deriveGoal(spec);
    expect(g.brief).toBe('Get the box up. Keep it there.');
    expect(g.success.author).toBe('Solved when the box is above 1.5 m.');
    expect(g.success.items).toEqual(['Height of the box is above 1.5 m']);
    expect(g.success.rule).toBeNull();
    expect(g.scoring.objectives).toEqual([]);
    expect(g.scoring.penalties).toEqual([]);
    expect(g.zones).toEqual([]);
    expect(g.events).toEqual([]);
    expect(g.variations).toBeNull();
    expect(g.limits).toEqual(expect.arrayContaining(['No motors allowed.', 'At most 4 parts and 4 joints.']));
    expect(ALL_TEXT(g)).not.toMatch(/undefined|NaN/);
  });

  it('copes with a constant success test and no build or simulation block', () => {
    const spec = minimalSpec(true, { summary: 'Nothing to do.' });
    const g = deriveGoal({ ...spec, build: undefined as unknown as ChallengeSpec['build'], simulation: undefined as unknown as ChallengeSpec['simulation'] });
    expect(g.success.constant).toBe(true);
    expect(g.success.items).toEqual([]);
    expect(g.limits).toEqual(['Stay inside the world: x −2 to 4 m, height −1 to 4 m.']); // the only limit a bare spec sets
    expect(g.brief).toBe('Nothing to do.');
  });
});

describe('sentences from expressions', () => {
  const spec = minimalSpec(true, {
    objects: [{ id: 'crate', label: 'Crate (20 kg)', body: 'dynamic', shapes: [], pose: { x: 0, y: 0, angle: 0 }, material: 'x' }],
    regions: [{ id: 'deck', label: 'Deck', role: 'target', shape: { type: 'box', width: 1, height: 1 }, pose: { x: 0, y: 0, angle: 0 } }],
  } as Partial<ChallengeSpec>);
  const ctx = { spec };

  it('renders comparisons with units and numbers', () => {
    expect(sentence({ op: 'ge', args: [{ op: 'posY', ref: 'object:crate' }, 1.5] }, ctx)).toBe('height of the crate is at least 1.5 m');
    expect(sentence({ op: 'lt', args: [{ op: 'speed', ref: 'object:crate' }, 0.1] }, ctx)).toBe('speed of the crate is below 0.1 m/s');
    expect(sentence({ op: 'between', args: [{ op: 'posX', ref: 'object:crate' }, 1, 2] }, ctx)).toBe('x position of the crate is between 1 m and 2 m');
  });

  it('negates comparisons and regions, and reads heldFor with its duration', () => {
    expect(sentence({ op: 'not', args: [{ op: 'lt', args: [{ op: 'posY', ref: 'object:crate' }, 2] }] }, ctx)).toBe('height of the crate is at least 2 m');
    expect(sentence({ op: 'not', args: [{ op: 'inRegion', ref: 'object:crate', region: 'deck' }] }, ctx)).toBe('the crate is outside the “Deck”');
    expect(sentence({ op: 'heldFor', seconds: 2, args: [{ op: 'inRegion', ref: 'object:crate', region: 'deck' }] }, ctx)).toBe('the crate is inside the “Deck” for at least 2 s without a break');
  });

  it('reads tilt, temporal and aggregate terms', () => {
    const tilt: Expr = { op: 'abs', args: [{ op: 'sub', args: [{ op: 'mod', args: [{ op: 'add', args: [{ op: 'angle', ref: 'object:crate' }, { op: 'const', name: 'pi' }] }, { op: 'mul', args: [2, { op: 'const', name: 'pi' }] }] }, { op: 'const', name: 'pi' }] }] };
    expect(sentence({ op: 'lt', args: [tilt, 0.25] }, ctx)).toBe('tilt of the crate is below 0.25 rad');
    expect(sentence({ op: 'gt', args: [{ op: 'timeWhere', args: [{ op: 'touching', a: 'machine', b: 'terrain' }] }, 3] }, ctx)).toBe('time during which the machine is touching the ground is above 3 s');
    expect(sentence({ op: 'ge', args: [{ op: 'maxOver', args: [{ op: 'posY', ref: 'object:crate' }] }, 1] }, ctx)).toBe('peak height of the crate is at least 1 m');
    expect(sentence({ op: 'eq', args: [{ op: 'tagCount', tag: 'cargo' }, 3], tol: 0.5 }, ctx)).toBe('number of cargo objects equals 3 (within 0.5)');
  });

  it('keeps or / and grouping readable', () => {
    const s = sentence({ op: 'or', args: [{ op: 'and', args: [true, { op: 'touching', a: 'object:crate', b: 'terrain' }] }, false] }, ctx);
    expect(s).toBe('(always true and the crate is touching the ground) or never true');
  });

  it('uses the challenge metric name when a term is one of its measurements', () => {
    const m = { op: 'posY', ref: 'object:crate' };
    const s2 = minimalSpec(true, { metrics: { h: { label: 'Final crate height', unit: 'm', expr: m as Expr } } });
    expect(sentence({ op: 'gt', args: [m, 1] }, { spec: s2 })).toBe('final crate height is above 1 m');
  });

  it('formats numbers compactly', () => {
    expect([fmtNum(1.5), fmtNum(1200), fmtNum(0.25), fmtNum(2), fmtNum(-0.5), fmtNum(0.0012)]).toEqual(['1.5', '1200', '0.25', '2', '−0.5', '0.0012']);
  });
});

describe('success view and author wording', () => {
  it('takes the author "Solved when" sentence, ignoring decimals inside it', () => {
    expect(authorSolvedSentence('Lift it. Solved when tilt < 0.25 rad for 2 s. Scored on height.')).toBe('Solved when tilt < 0.25 rad for 2 s.');
    expect(authorSolvedSentence('No such sentence here.')).toBeNull();
  });

  it('reads an any-of test and a sequence', () => {
    const v = successView(minimalSpec({ op: 'or', args: [{ op: 'ever', args: [true] }, false] }));
    expect(v.rule).toBe('Any one of these is enough:');
    expect(v.anyOf).toBe(true);
    const seq = successView(minimalSpec({ op: 'sequence', args: [{ op: 'inRegion', ref: 'machine', region: 'a' }, { op: 'inRegion', ref: 'machine', region: 'b' }] }));
    expect(seq.items).toEqual(['In this order: the machine is inside the “a” zone, then the machine is inside the “b” zone']);
  });
});

describe('scoring, limits and live status', () => {
  it('gives the fitness legend and reports the live status from one evaluation', () => {
    const spec = byId('handling-irregular-lift');
    const g = deriveGoal(spec);
    expect(FITNESS_LEGEND[0]).toMatch(/0 means every objective is at the worst end/);
    const solved = liveView(spec, g, result({
      success: true, fitness: 0.93, fitnessWorst: 0.9, objectives: { height: 1.4, held: 5 }, normalized: { height: 1, held: 0.625 },
      metrics: { height: 1.4 },
    }));
    expect(solved.state).toBe('solved');
    expect(solved.headline).toBe('Solved');
    expect(solved.conditions.every((c) => c.state === 'met')).toBe(true);
    expect(solved.fitness).toBe('0.930');
    expect(solved.fitnessWorst).toBe('0.900');
    expect(solved.objectives).toEqual(expect.arrayContaining([{ label: 'Final height', value: '1.4 m', normalised: 1 }]));
    expect(solved.measures).toEqual([{ label: 'Final bracket height', value: '1.4 m' }]);
    expect(solved.legend.join(' ')).toContain('reference design reaches a fitness of 0.93');

    const open = liveView(spec, g, result({ success: false, fitness: 0.2 }));
    expect(open.state).toBe('unsolved');
    expect(open.headline).toBe('Not solved yet');
    expect(open.conditions.every((c) => c.state === 'unknown')).toBe(true);
  });

  it('shows each condition as met or not met with its measured reading when the evaluator reports them', () => {
    const speed = { op: 'speed', ref: 'object:box' };
    const spec = minimalSpec({ op: 'lt', args: [speed, 0.3] }, { metrics: { speed: { label: 'Speed of the crate', unit: 'm/s', expr: speed } } } as Partial<ChallengeSpec>);
    const g = deriveGoal(spec);
    const v = liveView(spec, g, result({ success: false, conditions: [{ met: false, value: 0.42 }] }));
    expect(v.state).toBe('unsolved');
    expect(v.conditions).toEqual([{ text: g.success.items[0], detail: 'Speed of the crate is 0.42 m/s — needs below 0.3 m/s', state: 'unmet' }]);
    const ok = liveView(spec, g, result({ success: true, conditions: [{ met: true, value: 0.2 }] }));
    expect(ok.conditions[0]).toMatchObject({ state: 'met', detail: 'Speed of the crate is 0.2 m/s — needs below 0.3 m/s' });
  });

  it('reads a reversed comparison from its measured side, and a hold-for test with its progress', () => {
    const speed = { op: 'speed', ref: 'object:box' };
    const reversed = minimalSpec({ op: 'le', args: [0.5, speed] }, { metrics: { speed: { label: 'Speed of the crate', unit: 'm/s', expr: speed } } } as Partial<ChallengeSpec>);
    const v = liveView(reversed, deriveGoal(reversed), result({ success: false, conditions: [{ met: false, value: 0.1 }] }));
    expect(v.conditions[0].detail).toBe('Speed of the crate is 0.1 m/s — needs at least 0.5 m/s');
    const held = minimalSpec({ op: 'heldFor', seconds: 3, args: [{ op: 'lt', args: [speed, 0.3] }] }, { metrics: { speed: { label: 'Speed of the crate', unit: 'm/s', expr: speed } } } as Partial<ChallengeSpec>);
    const h = liveView(held, deriveGoal(held), result({ success: false, conditions: [{ met: true, value: 0.1, fraction: 0.5 }], hold: { seconds: 3, heldFor: 1.25, met: false } }));
    // the term is judged on its own; the hold is its own line, and it says what is still missing
    expect(h.conditions[0]).toMatchObject({ state: 'met', detail: 'Speed of the crate is 0.1 m/s — needs below 0.3 m/s' });
    expect(h.hold).toEqual({ text: 'Held together without a break for 1.25 s of the 3 s needed', state: 'unmet' });
    expect(h.detail).toContain('not yet been held together for 3 s without a break');
    const done = liveView(held, deriveGoal(held), result({ success: true, conditions: [{ met: true, value: 0.1 }], hold: { seconds: 3, heldFor: 3.5, met: true } }));
    expect(done.hold).toEqual({ text: 'Held together without a break for 3.5 s of the 3 s needed', state: 'met' });
    expect(done.state).toBe('solved');
  });

  it('shows a design checked on the standard world only as partial, never as solved, with its conditions unknown', () => {
    const spec = minimalSpec({ op: 'gt', args: [{ op: 'posY', ref: 'object:box' }, 1.5] });
    const v = liveView(spec, deriveGoal(spec), result({ success: false, metrics: { 'robust:partial': 1 } }));
    expect(v.state).toBe('partial');
    expect(v.headline).toBe('Checked on the standard world only');
    expect(v.conditions.map((c) => c.state)).toEqual(['unknown']);
    expect(v.measures.find((m) => m.label === 'robust:partial')).toBeUndefined();
  });

  it('marks a lone unmet condition as not met, and never claims an any-of member is met', () => {
    const single = minimalSpec({ op: 'gt', args: [{ op: 'posY', ref: 'object:box' }, 1.5] });
    expect(liveView(single, deriveGoal(single), result({ success: false })).conditions).toEqual([{ text: 'Height of the box is above 1.5 m', detail: null, state: 'open' }]);
    const any = minimalSpec({ op: 'or', args: [{ op: 'gt', args: [1, 0] }, { op: 'gt', args: [0, 1] }] });
    const v = liveView(any, deriveGoal(any), result({ success: true }));
    expect(v.conditions.map((c) => c.state)).toEqual(['unknown', 'unknown']);
  });

  it('reports invalid and disqualified candidates and the no-candidate state', () => {
    const spec = byId('handling-irregular-lift');
    const g = deriveGoal(spec);
    const bad = liveView(spec, g, result({ valid: false, integrity: ['explosion'] }));
    expect(bad).toMatchObject({ state: 'invalid', headline: 'Rejected by the physics checks' });
    expect(bad.detail).toContain('numerical explosion');
    const dq = liveView(spec, g, result({ disqualified: { id: 'bracket-lost', label: 'Bracket thrown out of the cell' } }));
    expect(dq).toMatchObject({ state: 'disqualified', headline: 'Disqualified: Bracket thrown out of the cell' });
    expect(liveView(spec, g, null)).toMatchObject({ state: 'none', conditions: [] });
  });

  it('describes limits only where the challenge sets them', () => {
    const g = deriveGoal(minimalSpec(true));
    expect(g.limits.some((l) => /motors|power|energy|preload/.test(l))).toBe(true); // "No motors allowed." is set here
    expect(g.limits.some((l) => /Peak actuator power|Actuator energy|Material area/.test(l))).toBe(false);
    expect(g.limits.some((l) => /Allowed parts/.test(l))).toBe(true); // a one-part subset is a limit
  });
});
