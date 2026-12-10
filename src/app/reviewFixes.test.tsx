// @vitest-environment jsdom
// Regression tests for the UX / a11y review fixes (docs/reviews/ARCHITECTURE_UX_A11Y_REVIEW.md).
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_EVOLUTION_CONFIG, type Frame, type Replay } from '@/core';
import { encodeReplay } from '@/export';
import { createEmptyGenome } from '@/genome';
import { useFocusTrap } from './components/focusTrap';
import { ALGORITHMS, fieldApplies } from './lab/algorithms';
import { EngineErrorBanner } from './lab/EngineErrorBanner';
import { ExperimentControls } from './lab/ExperimentControls';
import { isNarrowView } from './lab/TargetIndicator';
import { createMockServices, mockChallenges } from './services/mockServices';
import { useLab } from './state/labStore';
import { openReplayFile } from './state/replayFiles';
import { physicsTolerance, replayFrame, replayToSimTime, replayVelocities, withPhysics } from './viewport/replay';
import { pinned3dWithoutWebGL } from './viewport/webgl';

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

/** A two-body replay: body 0 moves along x at 2 m/s and turns at 1 rad/s; body 1 is static. */
function lineReplay(frames = 11, dt = 0.1): Replay {
  const transforms = new Float32Array(frames * 6);
  for (let i = 0; i < frames; i++) { transforms[i * 6] = 2 * dt * i; transforms[i * 6 + 2] = dt * i; transforms[i * 6 + 3] = 5; }
  return {
    replayFormatVersion: 1,
    scene: { dt: 1 / 60, bodies: [{ id: 'a', index: 0 }, { id: 'b', index: 1 }], joints: [], regions: [], terrain: [], genomeId: 'g', challengeId: 'c' } as unknown as Replay['scene'],
    frameDt: dt, frameCount: frames, transforms, energy: new Float32Array(frames * 5), seed: 1, variationIndex: 0,
  } as unknown as Replay;
}
const simFrame = (time: number, over: Partial<Frame> = {}): Frame => ({
  time, transforms: new Float32Array(6), velocities: new Float32Array([9, 9, 9, 0, 0, 0]), jointState: new Float32Array(0),
  contacts: new Float32Array([1, 2, 0, 1, 50]), energy: new Float32Array(5), signals: new Float32Array([0.5]), ...over,
});

describe('H2: replay frames carry physics for the overlays', () => {
  it('derives velocities from the recorded poses (central differences)', () => {
    const r = lineReplay();
    const v = replayVelocities(r, 5);
    expect(v[0]).toBeCloseTo(2, 4); expect(v[1]).toBeCloseTo(0, 6); expect(v[2]).toBeCloseTo(1, 4);
    expect(v[3]).toBeCloseTo(0, 6);
    expect(replayFrame(r, 5).velocities[0]).toBeCloseTo(2, 4);
    expect(replayFrame(r, 5, { velocities: false }).velocities.length).toBe(0);
    // ends use one-sided differences
    expect(replayVelocities(r, 0)[0]).toBeCloseTo(2, 4);
    expect(replayVelocities(r, 10)[0]).toBeCloseTo(2, 4);
  });

  it('merges re-simulated contacts / velocities / signals only when the times agree', () => {
    const r = lineReplay();
    const base = replayFrame(r, 4); // replay t = 0.4  ↔  sim t = 0.4 + scene.dt
    expect(replayToSimTime(r, base.time)).toBeCloseTo(0.4 + 1 / 60, 6);
    const near = withPhysics(r, base, simFrame(replayToSimTime(r, base.time) + 0.02));
    expect([...near.contacts]).toEqual([1, 2, 0, 1, 50]);
    expect(near.velocities[0]).toBe(9);
    expect([...(near.signals ?? [])]).toEqual([0.5]);
    expect(near.transforms).toBe(base.transforms); // the recorded motion is never replaced
    const far = withPhysics(r, base, simFrame(base.time + 3));
    expect(far).toBe(base);
    expect(withPhysics(r, base, null)).toBe(base);
    expect(physicsTolerance(r)).toBeGreaterThanOrEqual(0.1);
    // a wider tolerance (fast playback with throttled seeks) accepts a trailing frame
    expect(withPhysics(r, base, simFrame(base.time + 0.5), 0.6).contacts.length).toBe(5);
  });
});

describe('M1: Setup shows only the fields the chosen algorithm uses', () => {
  it('fieldApplies follows CONFIG_FIELDS', () => {
    expect(fieldApplies('tournamentSize', 'ga')).toBe(true);
    expect(fieldApplies('tournamentSize', 'random')).toBe(false);
    expect(fieldApplies('populationSize', 'random')).toBe(true);
    for (const a of ALGORITHMS) expect(fieldApplies('seed', a.id)).toBe(true);
  });

  it('hides GA operators for random search and shows them for GA', async () => {
    const st = useLab.getState();
    st.resetRun(); st.setStatus('idle');
    st.setChallenges(mockChallenges());
    st.setConfig({ ...DEFAULT_EVOLUTION_CONFIG, algorithm: 'random' });
    let el = await render(<ExperimentControls />);
    const labels = () => [...el.querySelectorAll('label, .field__label, .switch')].map((n) => n.textContent ?? '').join('|');
    expect(labels()).not.toMatch(/Tournament size|Crossover rate|Mutation strength/);
    expect(labels()).toMatch(/Population size/);
    await act(async () => root?.unmount()); host?.remove();
    useLab.getState().setConfig({ algorithm: 'ga' });
    el = await render(<ExperimentControls />);
    expect(labels()).toMatch(/Tournament size/);
    expect(labels()).toMatch(/Crossover rate/);
  });
});

function Trap({ onEscape }: { onEscape: () => void }) {
  const [open, setOpen] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, open, () => { onEscape(); setOpen(false); }, 'first');
  return (
    <>
      <button type="button" id="outside">outside</button>
      {open && <div ref={ref} tabIndex={-1} role="dialog"><button type="button" id="a">a</button><button type="button" id="b">b</button></div>}
    </>
  );
}

describe('M2: dialog focus trap', () => {
  it('moves focus in, cycles Tab, pulls escaped focus back, and closes on Escape', async () => {
    const opener = document.createElement('button'); document.body.appendChild(opener); opener.focus();
    let escaped = 0;
    const el = await render(<Trap onEscape={() => { escaped++; }} />);
    const a = el.querySelector<HTMLButtonElement>('#a')!, b = el.querySelector<HTMLButtonElement>('#b')!;
    expect(document.activeElement).toBe(a);
    b.focus();
    const tab = (shift = false) => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true }));
    tab(); expect(document.activeElement).toBe(a);
    tab(true); expect(document.activeElement).toBe(b);
    el.querySelector<HTMLButtonElement>('#outside')!.focus();
    expect(document.activeElement).toBe(a);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(escaped).toBe(1);
    expect(document.activeElement).toBe(opener); // focus restored
    opener.remove();
  });
});

describe('M3: opening exported replay files', () => {
  it('validates with the export parser and shows a valid recording', async () => {
    const services = createMockServices();
    const ch = mockChallenges()[0];
    const replay = await services.recordReplay(createEmptyGenome('g1'), ch.id);
    const bytes = encodeReplay(replay);
    useLab.getState().openReplay(null);
    const err = await openReplayFile(Object.assign(new Blob([bytes as BlobPart]), { name: 'best.imrp' }));
    expect(err).toBeNull();
    const opened = useLab.getState().openedReplay;
    expect(opened?.name).toBe('best');
    expect(opened?.replay.frameCount).toBe(replay.frameCount);
    expect(location.hash).toBe('#/lab');
    useLab.getState().openReplay(null);
  });

  it('rejects files that are not replays without opening anything', async () => {
    useLab.getState().openReplay(null);
    const err = await openReplayFile(Object.assign(new Blob([new TextEncoder().encode('{"not":"a replay"}')]), { name: 'x.imrp' }));
    expect(err).toMatch(/Not a valid replay recording/);
    expect(useLab.getState().openedReplay).toBeNull();
  });
});

describe('H4: engine failure is visible', () => {
  it('renders an alert with the reason and recovery actions', async () => {
    useLab.getState().setStatus('error', 'Worker crashed: out of memory');
    const el = await render(<EngineErrorBanner />);
    const alert = el.querySelector('[role="alert"]');
    expect(alert?.textContent).toMatch(/out of memory/);
    const buttons = [...el.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(buttons.some((t) => /Retry/.test(t))).toBe(true);
    expect(buttons.some((t) => /Battery/.test(t))).toBe(true);
    expect(buttons.some((t) => /Reload/.test(t))).toBe(true);
    await act(async () => { useLab.getState().setStatus('idle'); });
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('small helpers', () => {
  it('L5: compact target label on small views', () => {
    expect(isNarrowView(412, 300)).toBe(true);
    expect(isNarrowView(900, 240)).toBe(true);
    expect(isNarrowView(900, 500)).toBe(false);
  });
  it('L10: a pinned 3D renderer without WebGL is reported', () => {
    localStorage.setItem('im.renderer', 'high');
    expect(pinned3dWithoutWebGL(false)).toBe(true);
    expect(pinned3dWithoutWebGL(true)).toBe(false);
    localStorage.removeItem('im.renderer');
    expect(pinned3dWithoutWebGL(false)).toBe(false);
  });
});

describe('M5: first results stream in before the first report', () => {
  const res = (id: string, fitness: number, valid = true) => ({
    genomeId: id, challengeId: 'c', valid, integrity: [], fitness, fitnessWorst: fitness,
    score: { fitness, objectives: {}, normalized: {}, metrics: {}, penalties: {}, success: false, disqualified: null },
    physical: {} as never, behavior: [], simSteps: 1, simTime: 1, wallMs: 1,
  });
  const g = (id: string) => ({ ...createEmptyGenome(id) });

  it('shows streamed candidates best first, features the best, and yields to the engine report', () => {
    const st = useLab.getState();
    st.resetRun();
    st.applyCandidates([{ genome: g('a'), result: res('a', 0.2) }, { genome: g('b'), result: res('b', -1e9, false) }]);
    st.applyCandidates([{ genome: g('c'), result: res('c', 0.5) }]);
    let s = useLab.getState();
    expect(s.early.map((i) => i.genome.id)).toEqual(['c', 'a', 'b']);
    expect(s.bestEver?.genome.id).toBe('c');
    expect(s.featuredId).toBe('c');
    expect(s.bestFromEarly).toBe(true);
    // the first report replaces the provisional best even when it is lower (e.g. robust scoring)
    const best = { genome: g('c'), result: res('c', 0.4), score: 0.4 };
    st.applyReports([{
      stats: { generation: 0 } as never, population: [best], archive: [], best, bestEver: best, births: [], events: [],
    } as never]);
    s = useLab.getState();
    expect(s.early).toEqual([]);
    expect(s.bestFromEarly).toBe(false);
    expect(s.bestEver?.result.fitness).toBe(0.4);
    // after a report, streamed candidates are ignored
    st.applyCandidates([{ genome: g('z'), result: res('z', 0.9) }]);
    expect(useLab.getState().early).toEqual([]);
    st.resetRun();
  });

  it('counts infrastructure timeouts until dismissed or reset', () => {
    const st = useLab.getState();
    st.addInfra('Evaluation exceeded the wall-clock safety limit');
    st.addInfra('Evaluation exceeded the wall-clock safety limit');
    expect(useLab.getState().infra?.count).toBe(2);
    st.dismissInfra();
    expect(useLab.getState().infra).toBeNull();
    st.addInfra('x');
    st.resetRun();
    expect(useLab.getState().infra).toBeNull();
  });
});
