// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { EvalResult, Individual, LineageRecord } from '@/core';
import { fitDomain } from './charts/ArchiveCharts';
import { describeOperator, lineageChain } from './charts/LineageTimeline';
import { renderMarkdown, safeLinkUrl } from './docs/markdown';
import { analyse } from './lab/explain';
import { featuredByCategory } from './lab/LabLanding';
import { mockChallenges } from './services/mockServices';
import { ancestorsOf, robustDefault, useLab } from './state/labStore';

const result = (over: Partial<EvalResult> = {}): EvalResult => ({
  genomeId: 'g', challengeId: 'c', valid: true, integrity: [], fitness: 0.5, fitnessWorst: 0.5,
  score: { fitness: 0.5, objectives: { progress: 9, energy: 500 }, normalized: { progress: 0.9, energy: 0.1 }, metrics: {}, penalties: { envelope: 0.05 }, success: false, disqualified: null },
  physical: { mass: 10, partCount: 3, jointCount: 2, motorCount: 1, complexity: 4, energyUsed: 590, workDone: 500, peakPower: 30, displacement: { x: 9, y: 0 }, maxSpeed: 1, maxPenetration: 0, peakJointForce: 100, efficiency: 0.3, brokenJoints: 0 },
  behavior: [0, 0, 0, 0, 0, 0, 0, 0], simSteps: 1, simTime: 1, wallMs: 1, ...over,
});
const ind = (id: string, fitness: number, over: Partial<EvalResult> = {}): Individual =>
  ({ genome: { id } as Individual['genome'], result: { ...result(over), genomeId: id, fitness } }) as Individual;
const rec = (id: string, parents: string[], generation: number, operator: string, fitness = 0): LineageRecord =>
  ({ id, parents, generation, operator, fitness }) as LineageRecord;

describe('docs markdown renderer', () => {
  it('never emits raw HTML or unsafe links', () => {
    const md = [
      '# Title', '', '<script>alert(1)</script> <img src=x onerror=alert(1)>', '',
      '[bad](javascript:alert(1)) [ok](https://example.org) [doc](PHYSICS.md#limits) ![pic](data:image/png;base64,AAAA)', '',
      '| a | b |', '|---|---|', '| `x` | **y** |', '', '```', '<b>code</b>', '```',
    ].join('\n');
    const links = (h: string) => (/^https?:/.test(h) ? { href: h, external: true } : h.endsWith('.md#limits') ? { href: '#/docs/physics?h=limits', external: false } : null);
    const { nodes, headings } = renderMarkdown(md, links);
    const html = renderToStaticMarkup(<>{nodes}</>);
    expect(html).not.toMatch(/<script|<img|<[a-z]+[^>]*\son[a-z]+=|href="javascript|href="data:/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('href="https://example.org"');
    expect(html).toContain('href="#/docs/physics?h=limits"');
    expect(html).toContain('<table');
    expect(html).toContain('&lt;b&gt;code&lt;/b&gt;');
    expect(headings.map((h) => h.text)).toEqual(['Title']);
  });
});

describe('link scheme gate', () => {
  it('keeps hash routes, https and relative paths; drops script-capable schemes', () => {
    for (const ok of ['#/docs/physics?h=x', '#top', 'https://example.org/a', 'docs/X.md']) expect(safeLinkUrl(ok)).toBe(ok);
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:x', 'data:text/html,x', 'vbscript:x', '//evil.example', ' java\tscript:x', 'file:///etc/passwd']) expect(safeLinkUrl(bad)).toBeNull();
  });
});

describe('analyse', () => {
  it('splits fitness into objective points and penalties and names the limiting factor', () => {
    const a = analyse(ind('a', 0.45), null, { population: [ind('a', 0.45), ind('b', 0.2), ind('c', 0.3), ind('d', 0.1)] });
    expect(a.objectivePoints).toBeCloseTo(0.5, 6); // equal weights: (0.9 + 0.1) / 2
    expect(a.penaltyPoints).toBeCloseTo(0.05, 6);
    expect(a.limiting?.id).toBe('energy');
    expect(a.limitingText).toMatch(/energy/);
    expect(a.population).toMatchObject({ size: 4, rank: 1, best: 0.45 });
    expect(a.contributions.find((c) => c.id === 'progress')?.popMedian).toBeCloseTo(0.9, 6);
    expect(a.facts.find((f) => f.label === 'Transfer efficiency')?.value).toBe('n/a');
    expect(a.facts.find((f) => f.label === 'Braking by motors')?.value).toMatch(/^90/);
    expect(a.robust).toBeNull();
  });
  it('reports worst-case vs nominal only for the matching champion check', () => {
    const me = ind('a', 0.5);
    const champ = { result: { ...result(), genomeId: 'a', fitness: 0.4, fitnessWorst: 0.1 } };
    expect(analyse(me, null, { champion: champ }).robust).toMatchObject({ nominal: 0.5, worst: 0.1, mean: 0.4 });
    expect(analyse(ind('z', 0.5), null, { champion: champ }).robust).toBeNull();
  });
});

describe('robust evaluation default and memorisation warning', () => {
  const withVar = (id: string, count: number) => ({ ...mockChallenges()[0], id, variations: { count, params: [] } });
  it('defaults robust on for challenges with more than one variation, remembering explicit choices', () => {
    expect(robustDefault(withVar('a', 4))).toBe(true);
    expect(robustDefault(withVar('b', 1))).toBe(false);
    const st = useLab.getState();
    st.resetRun();
    st.setStatus('idle');
    st.setChallenges([withVar('many', 4), withVar('none', 0)]);
    st.setChallengeId('many');
    expect(useLab.getState().robust).toBe(true);
    useLab.getState().setRobustChoice(false);
    useLab.getState().setChallengeId('none');
    expect(useLab.getState().robust).toBe(false);
    useLab.getState().setChallengeId('many');
    expect(useLab.getState().robust).toBe(false); // the user's choice for this challenge sticks
  });
  it('flags a champion that solves the nominal course but not every variation', () => {
    const spec = withVar('docking', 4);
    const nominalWin = ind('a', 0.99, { score: { ...result().score, success: true } });
    const recheck = { result: { ...result(), genomeId: 'a', fitness: 0.09, fitnessWorst: 0.01, score: { ...result().score, success: false } } };
    const off = analyse(nominalWin, spec, { champion: recheck, robustRun: false }).robust!;
    expect(off).toMatchObject({ nominal: 0.99, mean: 0.09, worst: 0.01, memorised: true, source: 'recheck' });
    expect(analyse(nominalWin, spec, { champion: recheck }).findings[0].title).toBe('Memorised the nominal course');
    // robust run: own result is the all-variation score; nominal arrives separately
    const robustInd = ind('a', 0.09, { fitnessWorst: 0.01, score: { ...result().score, success: false } });
    const pending = analyse(robustInd, spec, { champion: { result: robustInd.result }, robustRun: true }).robust!;
    expect(pending).toMatchObject({ nominal: null, mean: 0.09, source: 'run', memorised: false });
    const nominal = { ...result(), genomeId: 'a', fitness: 0.99, score: { ...result().score, success: true } };
    expect(analyse(robustInd, spec, { champion: { result: robustInd.result, nominal }, robustRun: true }).robust).toMatchObject({ nominal: 0.99, memorised: true });
  });
});

describe('lineage helpers', () => {
  const lineage = new Map<string, LineageRecord>([
    ['r', rec('r', [], 0, 'random', 0.1)],
    ['m1', rec('m1', ['r'], 1, 'mutate:perturbPose', 0.2)],
    ['m2', rec('m2', ['m1', 'x'], 2, 'crossover:graft', 0.3)],
    ['m3', rec('m3', ['m2'], 3, 'mutate:addJoint+perturbMotor', 0.4)],
    ['x', rec('x', [], 0, 'random', 0)],
    ['other', rec('other', [], 0, 'random', 0)],
  ]);
  it('walks the first-parent chain oldest first', () => {
    expect(lineageChain(lineage, 'm3').map((r) => r.id)).toEqual(['r', 'm1', 'm2', 'm3']);
    expect(lineageChain(lineage, 'missing')).toEqual([]);
  });
  it('labels operators and flags structural changes', () => {
    expect(describeOperator('mutate:perturbPose')).toMatchObject({ kind: 'mutate', topology: false, text: 'moved parts' });
    expect(describeOperator('mutate:addJoint+perturbMotor')).toMatchObject({ kind: 'mutate', topology: true });
    expect(describeOperator('crossover:graft').kind).toBe('crossover');
    expect(describeOperator('random').kind).toBe('random');
  });
  it('collects every ancestor (both parents) for cache protection', () => {
    const s = ancestorsOf(lineage, ['m3']);
    expect([...s].sort()).toEqual(['m1', 'm2', 'm3', 'r', 'x']);
  });
});

describe('charts and landing helpers', () => {
  it('fits Pareto axes to the data inside 0–1', () => {
    const [lo, hi] = fitDomain([0.9, 0.95, 0.97]);
    expect(lo).toBeGreaterThan(0.8); expect(hi).toBeLessThanOrEqual(1); expect(hi - lo).toBeGreaterThanOrEqual(0.05);
    expect(fitDomain([])).toEqual([0, 1]);
    const [a, b] = fitDomain([0, 0]);
    expect(a).toBe(0); expect(b).toBeGreaterThan(0);
  });
  it('features one challenge per category', () => {
    const groups = featuredByCategory(mockChallenges());
    const cats = groups.map((g) => g.cat);
    expect(new Set(cats).size).toBe(cats.length);
    for (const g of groups) { expect(g.items.length).toBe(1); expect(g.items[0].category).toBe(g.cat); }
  });
});
