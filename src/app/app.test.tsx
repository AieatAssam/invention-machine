// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EVOLUTION_CONFIG, type EvalResult, type GenerationReport, type Individual } from '@/core';
import { App } from './App';
import { FitnessChart } from './charts/FitnessChart';
import { buildAncestry } from './charts/LineageTree';
import { explain } from './lab/explain';
import { parseHash, href } from './router';
import { filterChallenges } from './screens/ChallengesScreen';
import { createMockServices, mockChallenges } from './services/mockServices';
import { createReportIngester, useLab } from './state/labStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  class RO { observe() {} unobserve() {} disconnect() {} }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO;
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = RO;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(node); });
  return host;
}
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove(); root = null; host = null;
  location.hash = '';
});

const result = (over: Partial<EvalResult> = {}): EvalResult => ({
  genomeId: 'g', challengeId: 'c', valid: true, integrity: [], fitness: 1, fitnessWorst: 1,
  score: { fitness: 1, objectives: { progress: 9, energy: 500 }, normalized: { progress: 0.9, energy: 0.1 }, metrics: {}, penalties: { envelope: 0.2 }, success: true, disqualified: null },
  physical: { mass: 10, partCount: 3, jointCount: 2, motorCount: 1, complexity: 4, energyUsed: 590, workDone: 100, peakPower: 30, displacement: { x: 9, y: 0 }, maxSpeed: 1, maxPenetration: 0, peakJointForce: 100, efficiency: 0.3, brokenJoints: 0 },
  behavior: [0, 0, 0, 0, 0, 0, 0, 0], simSteps: 1, simTime: 1, wallMs: 1, ...over,
});

describe('router', () => {
  it('parses and builds hash routes', () => {
    expect(parseHash('#/challenges?cat=civil').name).toBe('challenges');
    expect(parseHash('#/challenges?cat=civil').query.get('cat')).toBe('civil');
    expect(parseHash('#/nope').name).toBe('lab');
    expect(parseHash('').name).toBe('lab');
    expect(parseHash('#/lab/a%20b').params).toEqual(['a b']);
    expect(href('gallery', [], { q: 'x', z: undefined })).toBe('#/gallery?q=x');
  });
});

describe('explain', () => {
  const spec = mockChallenges()[0];
  it('explains success, strengths, weaknesses, penalties and budgets', () => {
    const f = explain(result(), spec);
    const titles = f.map((x) => x.title);
    expect(titles).toContain('Meets the success condition');
    expect(titles.some((t) => t.startsWith('Strong on progress'))).toBe(true);
    expect(titles.some((t) => t.startsWith('Weak on energy'))).toBe(true);
    expect(titles.some((t) => t.startsWith('Penalty:'))).toBe(true);
    expect(titles).toContain('Energy budget nearly spent');
  });
  it('explains integrity rejections in plain language', () => {
    const f = explain(result({ valid: false, integrity: ['energy-gain'] }), spec);
    expect(f).toHaveLength(1);
    expect(f[0].tone).toBe('bad');
    expect(f[0].detail).toMatch(/energy from nowhere/);
  });
});

describe('challenge library filtering', () => {
  const all = mockChallenges();
  it('has 100+ items across categories and filters by category, difficulty and text', () => {
    expect(all.length).toBeGreaterThanOrEqual(100);
    expect(filterChallenges(all, '', 'civil', null, 'title').every((c) => c.category === 'civil')).toBe(true);
    expect(filterChallenges(all, '', null, 3, 'title').every((c) => c.difficulty === 3)).toBe(true);
    expect(filterChallenges(all, 'stair walker', null, null, 'title').map((c) => c.title)).toEqual(['Stair walker']);
  });
});

describe('lab store', () => {
  const ind = (id: string, f: number, species: number): Individual => ({ genome: { formatVersion: 1, id, parts: [], joints: [], gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'random' } }, result: { ...result(), fitness: f, genomeId: id }, score: f, species });
  const report = (gen: number, pop: Individual[]): GenerationReport => ({
    stats: { generation: gen, evaluations: gen * 10, best: pop[0].result.fitness, mean: 0, median: 0, worst: 0, std: 0, bestEver: 0, validFraction: 1, successFraction: 0, genotypicDiversity: 0, behavioralDiversity: 0, speciesCount: 2, archiveSize: 0, coverage: 0, mutationStrength: 0.3, stagnation: 0, meanParts: 0, meanJoints: 0 },
    population: pop, best: pop[0], events: gen === 1 ? ['new-best'] : [], births: pop.map((p) => ({ id: p.genome.id, parents: gen ? [`a${gen - 1}`] : [], generation: gen, operator: 'mutate:x', fitness: p.result.fitness })), archive: [],
  });
  it('tracks history, best, lineage, follow-best and stable species colours', () => {
    const s = useLab.getState();
    s.resetRun();
    s.applyReports([report(0, [ind('a0', 1, 5), ind('b0', 0.5, 9)])]);
    expect(useLab.getState().featuredId).toBe('a0');
    expect(useLab.getState().speciesSlots.get(5)).toBe(0);
    expect(useLab.getState().speciesSlots.get(9)).toBe(1);
    useLab.getState().togglePin('b0');
    s.applyReports([report(1, [ind('a1', 2, 9), ind('c1', 0.1, 7)])]);
    const st = useLab.getState();
    expect(st.history.map((h) => h.generation)).toEqual([0, 1]);
    expect(st.bestEver?.genome.id).toBe('a1');
    expect(st.featuredId).toBe('a1');
    expect(st.individuals.has('b0')).toBe(true); // pinned survives
    expect(st.speciesSlots.get(9)).toBe(1); // colour follows the species
    expect(st.speciesSlots.has(5)).toBe(false); // extinct species released
    expect(st.speciesSlots.get(7)).toBe(0);
    expect(buildAncestry(st.lineage, 'a1').nodes.map((n) => n.rec.id).sort()).toEqual(['a0', 'a1']);
    // replaying a generation (resume) replaces the stale tail
    s.applyReports([report(1, [ind('a1', 2, 9)])]);
    expect(useLab.getState().history.map((h) => h.generation)).toEqual([0, 1]);
  });
  it('batches reports to one commit per frame', async () => {
    const apply = vi.fn();
    const ingest = createReportIngester(apply);
    ingest(report(0, [ind('x', 1, 0)])); ingest(report(1, [ind('y', 1, 0)]));
    await new Promise((r) => setTimeout(r, 40));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0][0]).toHaveLength(2);
  });
});

describe('components', () => {
  it('FitnessChart renders an accessible summary', async () => {
    const h = Array.from({ length: 10 }, (_, g) => ({ generation: g, evaluations: g * 10, best: g, mean: g / 2, median: g / 2, worst: 0, std: 1, bestEver: g, validFraction: 1, successFraction: 0, genotypicDiversity: 1, behavioralDiversity: 1, speciesCount: 1, archiveSize: 0, coverage: 0, mutationStrength: 0.3, stagnation: 0, meanParts: 3, meanJoints: 2 }));
    const el = await render(<FitnessChart history={h} />);
    const svg = el.querySelector('svg[role="img"]')!;
    expect(svg.getAttribute('aria-label')).toMatch(/Best ever 9\.000/);
    expect(el.textContent).toContain('Best ever');
  });

  it('App shell: navigation, engine-unavailable state, and starting a mock experiment', async () => {
    const el = await render(<App services={{ state: 'unavailable', reason: 'Engine missing' }} />);
    expect(el.querySelector('nav[aria-label="Main"]')).toBeTruthy();
    expect(el.textContent).toContain('isn’t available');
    await act(async () => root!.unmount());

    const services = createMockServices();
    useLab.getState().resetRun(); useLab.getState().setChallengeId(null); useLab.getState().setStatus('idle');
    const el2 = await render(<App services={{ state: 'ready', services }} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    const start = [...el2.querySelectorAll('button')].find((b) => b.textContent?.includes('Start'))!;
    expect(start).toBeTruthy();
    await act(async () => { start.click(); await new Promise((r) => setTimeout(r, 400)); });
    expect(['starting', 'running']).toContain(useLab.getState().status);
    await act(async () => { await services.experiment.stop(); });
    // routes
    await act(async () => { location.hash = '#/docs'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(el2.querySelector('h1')?.textContent).toContain('About the lab');
    await act(async () => { location.hash = '#/workshop'; window.dispatchEvent(new HashChangeEvent('hashchange')); await new Promise((r) => setTimeout(r, 20)); });
    expect(el2.textContent).toContain('Workshop');
  });
});

void DEFAULT_EVOLUTION_CONFIG;
