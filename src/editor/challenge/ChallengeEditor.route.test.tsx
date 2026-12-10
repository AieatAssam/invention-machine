// @vitest-environment jsdom
// Root-cause tests for the editor's #/editor landing and one-shot route loads (see routeGate.ts).
//  (1) Leaving for the Lab and returning by plain hash navigation remounts the editor; the store keeps the
//      open challenge, so the workspace (not the start screen) is the landing. The list is reached explicitly.
//  (2) The services handle arrives asynchronously (null until the engine is ready). Its arrival must not
//      re-run a one-shot ?clone= load, which used to overwrite edits made in the meantime.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChallengeSpec } from '@/core';
import { createBlankChallenge } from '@/challenge';
import { openLabDb, type LabDb } from '@/persist';
import { createMockServices, setDbForTests } from '@/app/testing';
import type { EditorHostProps } from '@/app';
import { ChallengeEditor } from './ChallengeEditor';
import { DRAFT_KEY, useEditor } from './store';
import { createRunGate, routeIntent } from './routeGate';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(async () => {
  const db: LabDb = await openLabDb({ memory: true, estimate: async () => null });
  setDbForTests(Promise.resolve(db));
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null; host = null;
  useEditor.getState().close();
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
  setDbForTests(null);
});

function editorProps(hash: string, services: EditorHostProps['services']): EditorHostProps {
  const [, qs = ''] = hash.replace(/^#\/?/, '').split('?');
  return { services, route: { name: 'editor', params: [], query: new URLSearchParams(qs) } } as unknown as EditorHostProps;
}

async function mount(props: EditorHostProps) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<ChallengeEditor {...props} />));
}

/** Same instance, new props (no unmount): what happens when the services handle arrives. */
async function rerender(props: EditorHostProps) {
  await act(async () => root!.render(<ChallengeEditor {...props} />));
}

/** Polls (with act) until the predicate holds. */
async function until(pred: () => boolean, label: string, ms = 4000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${label}`);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  }
}

const titleText = () => host?.querySelector('.ed__title strong')?.textContent ?? null;
const hasStartScreen = () => host?.querySelector('.estart') != null;

describe('routeIntent (one-shot requests only)', () => {
  it('a plain #/editor asks for nothing, so the screen follows the editor session', () => {
    expect(routeIntent('')).toEqual({ kind: 'none' });
  });
  it('shared link, new, clone and edit requests keep their precedence', () => {
    expect(routeIntent('c=abc')).toEqual({ kind: 'shared', code: 'abc' });
    expect(routeIntent('new')).toEqual({ kind: 'new' });
    expect(routeIntent('clone=sprint')).toEqual({ kind: 'open', mode: 'clone', id: 'sprint' });
    expect(routeIntent('edit=mine')).toEqual({ kind: 'open', mode: 'edit', id: 'mine' });
  });
});

describe('createRunGate', () => {
  it('only the latest run may apply its async result', async () => {
    const gate = createRunGate();
    const applied: string[] = [];
    // two loads of the same request; the second starts while the first is still awaiting storage
    const runA = gate.begin();
    const runB = gate.begin();
    await Promise.resolve();
    // the stale run resolves last and must be dropped
    if (runB()) applied.push('B');
    if (runA()) applied.push('A');
    expect(applied).toEqual(['B']);
  });
  it('cancel (leaving the route or unmounting) drops an in-flight load', () => {
    const gate = createRunGate();
    const live = gate.begin();
    gate.cancel();
    expect(live()).toBe(false);
  });
});

describe('editor landing after leaving for the Lab', () => {
  it('a plain re-entry shows the open challenge in the workspace, and the header button reaches the list', async () => {
    const spec: ChallengeSpec = { ...createBlankChallenge(), id: 'landing-check', title: 'Landing check' };
    useEditor.getState().load(spec, { kind: 'new' });
    await mount(editorProps('#/editor', null));
    await until(() => titleText() === 'Landing check', 'workspace shows the open challenge');
    expect(hasStartScreen()).toBe(false);

    // leaving for another route unmounts the editor; the store keeps the session
    await act(async () => root!.unmount());
    root = null;
    expect(useEditor.getState().started).toBe(true);

    // coming back by plain hash navigation: same workspace, deterministically (no list flash)
    host!.remove(); host = null;
    await mount(editorProps('#/editor', null));
    await until(() => titleText() === 'Landing check', 'returning shows the open challenge');
    expect(hasStartScreen()).toBe(false);

    // the explicit way to the list
    await act(async () => host!.querySelector<HTMLButtonElement>('button[aria-label="Back to challenge list"]')!.click());
    await until(hasStartScreen, 'list after Back to challenge list');
    expect(useEditor.getState().started).toBe(false);
  });
});

describe('one-shot route loads survive the async services handle', () => {
  it('a services handle arriving after a ?clone= load does not re-apply the load over an edit', async () => {
    await mount(editorProps('#/editor?clone=sprint', null));
    await until(() => useEditor.getState().started, 'clone load applied');
    const cloned = useEditor.getState().history.present;
    expect(cloned.id).not.toBe('sprint'); // a built-in id is never kept on a copy
    useEditor.getState().commit((s) => ({ ...s, title: 'My edit in progress' }), 'test');

    // the engine becomes ready: the same mounted editor and route query, now with services
    await rerender(editorProps('#/editor?clone=sprint', createMockServices() as unknown as EditorHostProps['services']));
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(useEditor.getState().history.present.title).toBe('My edit in progress');
  });
});
