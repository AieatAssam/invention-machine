// @vitest-environment jsdom
// M2: one bad record / one crashing screen must never blank the app.
//  - RouteErrorBoundary shows recovery options, retries, and resets only that route's store.
//  - The Gallery renders the review's crafted backup (summary: {}) and raw corrupt IDB rows.
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openLabDb, type LabDb } from '@/persist';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import { GalleryScreen } from './screens/GalleryScreen';
import { setDbForTests } from './state/persistence';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  class RO { observe() {} unobserve() {} disconnect() {} }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host, { onCaughtError: () => undefined });
  await act(async () => { root!.render(node); });
  return host;
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove(); root = null; host = null;
  setDbForTests(null);
  vi.restoreAllMocks();
});

// the crafted backup from docs/reviews/SECURITY_DEPLOYMENT_REVIEW.md (M2)
const CRAFTED = resolve(process.cwd(), 'src/persist/fixtures/crafted-backup-empty-summary.json');

let crash = true;
function Fragile() {
  if (crash) throw new TypeError("Cannot read properties of undefined (reading 'partCount')");
  return <p>gallery ok</p>;
}

describe('RouteErrorBoundary', () => {
  it('replaces only the crashed screen with recovery options, and retries', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    crash = true;
    const el = await render(<div><nav>rail</nav><RouteErrorBoundary route="gallery"><Fragile /></RouteErrorBoundary></div>);
    expect(el.querySelector('nav')?.textContent).toBe('rail');
    expect(el.querySelector('[role=alert] h1')?.textContent).toBe('This screen ran into a problem');
    expect(el.textContent).toContain("reading 'partCount'");
    for (const t of ['Try again', 'Reload the page', 'Export my data', 'Reset the gallery']) expect(button(el, t), t).toBeTruthy();
    crash = false;
    await act(async () => { button(el, 'Try again')!.click(); });
    expect(el.textContent).toContain('gallery ok');
  });

  it('"reset this store" clears only the stores of that route, after confirmation', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const db = await openLabDb({ memory: true, estimate: async () => null });
    await db.experiments.put({ id: 'e', name: 'E' } as never);
    await db.inventions.put({ id: 'i' } as never);
    crash = true;
    const el = await render(<RouteErrorBoundary route="gallery" openDb={async () => db}><Fragile /></RouteErrorBoundary>);
    await act(async () => { button(el, 'Reset the gallery')!.click(); });
    expect(el.textContent).toContain('permanently deletes every saved invention');
    crash = false;
    await act(async () => { button(el, 'Delete and retry')!.click(); });
    await settle();
    expect(await db.inventions.count()).toBe(0);
    expect(await db.experiments.count()).toBe(1);
    expect(el.textContent).toContain('gallery ok');
  });

  it('routes without stored data offer no reset', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    crash = true;
    const el = await render(<RouteErrorBoundary route="docs"><Fragile /></RouteErrorBoundary>);
    expect(button(el, 'Try again')).toBeTruthy();
    expect([...el.querySelectorAll('button')].some((b) => /Reset|Discard/.test(b.textContent ?? ''))).toBe(false);
  });
});

describe('Gallery with hostile stored data', () => {
  async function galleryWith(setup: (db: LabDb) => Promise<void>) {
    const db = await openLabDb({ memory: true, estimate: async () => null });
    await setup(db);
    setDbForTests(Promise.resolve(db));
    const el = await render(<GalleryScreen />);
    await settle();
    return el;
  }

  it('renders the review\'s crafted backup after import (was: blank app)', async () => {
    const crafted = readFileSync(CRAFTED, 'utf8');
    const el = await galleryWith(async (db) => { await db.importSnapshot(crafted); });
    expect(el.querySelectorAll('li.gal')).toHaveLength(1);
    expect((el.querySelector('input[aria-label="Invention name"]') as HTMLInputElement).value).toBe('evil');
    expect(el.querySelector('.gal__stats')?.textContent).toContain('Parts0');
  });

  it('renders raw corrupt IndexedDB rows (written without import) and hides unusable ones', async () => {
    const crafted = JSON.parse(readFileSync(CRAFTED, 'utf8'));
    const good = crafted.inventions[0];
    const el = await galleryWith(async (db) => {
      await db.inventions.put({ ...good, id: 'raw-1', summary: { fitness: { o: 1 }, physical: 'x', success: 'yes' }, lineage: 'nope', tags: [{}], createdAt: 'never' });
      await db.inventions.put({ ...good, id: 'raw-2', summary: undefined, name: { evil: true } });
      await db.inventions.put({ id: 'raw-3', genome: { junk: true } } as never);
    });
    expect(el.querySelectorAll('li.gal')).toHaveLength(2);
    expect(el.textContent).toContain('1 stored record is unreadable');
    expect(el.textContent).not.toContain('[object Object]');
  });
});
