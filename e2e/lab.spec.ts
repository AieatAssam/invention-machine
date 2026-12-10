// Lab user flows against the REAL engine (worker pool + Rapier WASM) in the production
// build served under a sub-path. Small populations keep generations short.
// Editor / workshop flows live with their module (src/editor).
import type { Page } from '@playwright/test';
import { ALL_CHALLENGES } from '../src/challenges';
import { CHALLENGE_CATEGORIES } from '../src/core';
import { test, expect, expectClean, waitForBoot } from './helpers';

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) <= 760;

/** Side-panel tab (desktop) or bottom tab (mobile). */
async function openPanel(page: Page, name: 'Candidate' | 'Inspector' | 'Setup' | 'Population') {
  if (isMobile(page)) {
    const m = { Candidate: 'Candidate', Inspector: 'Inspect', Setup: 'Setup', Population: 'Population' }[name];
    await page.getByRole('tablist', { name: 'Lab panels' }).getByRole('tab', { name: m }).click();
  } else if (name !== 'Population') {
    await page.getByRole('tablist', { name: 'Side panel' }).getByRole('tab', { name }).click();
  }
}

const statusBox = (page: Page) => page.locator('.labbar [role=status]');

async function generation(page: Page): Promise<number> {
  const m = /gen\s+(\d+)/.exec((await statusBox(page).textContent()) ?? '');
  return m ? Number(m[1]) : -1;
}

async function waitForGeneration(page: Page, n: number, timeout = 90_000) {
  await expect.poll(() => generation(page), { timeout, intervals: [250] }).toBeGreaterThanOrEqual(n);
}

/** Open the lab, choose Sprint, shrink the population and press Start. */
async function startSprint(page: Page, population = 16) {
  await page.goto('./');
  await waitForBoot(page);
  const select = page.getByLabel('Challenge', { exact: true });
  await expect(select.locator('option[value="sprint"]')).toBeAttached({ timeout: 20_000 });
  await select.selectOption('sprint');
  await openPanel(page, 'Setup');
  await page.getByLabel('Population size').fill(String(population));
  await expect(page.getByLabel('Population size')).toHaveValue(String(population));
  // Sprint has variations, so robust evaluation defaults on (×N simulations); these flows
  // measure generation mechanics, so they run nominal-only to keep generations short.
  const robust = page.getByRole('switch', { name: 'Robust evaluation' });
  if ((await robust.getAttribute('aria-checked')) === 'true') await robust.click();
  await expect(robust).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(statusBox(page)).toHaveAttribute('data-status', 'running', { timeout: 20_000 });
}

/** Best-so-far fitness from the candidate card (follow-best is on by default). */
async function bestSoFar(page: Page): Promise<number> {
  const card = page.locator('.hero-fit');
  await expect(card).toContainText('Best so far');
  return Number((await card.locator('.hero-fit__v').textContent())?.trim());
}

test.describe('lab flows (real engine)', () => {
  test.describe.configure({ timeout: 180_000 });

  test('start an experiment: generations advance and best-ever fitness never decreases', async ({ page, issues }) => {
    await startSprint(page);
    await openPanel(page, 'Candidate');
    const seen: { gen: number; best: number }[] = [];
    await expect.poll(async () => {
      const gen = await generation(page);
      if (gen >= 0 && (await page.locator('.hero-fit').count()) > 0 && !seen.some((s) => s.gen === gen)) seen.push({ gen, best: await bestSoFar(page) });
      return gen;
    }, { timeout: 120_000, intervals: [200] }).toBeGreaterThanOrEqual(3);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < seen.length; i++) expect(seen[i].best, JSON.stringify(seen)).toBeGreaterThanOrEqual(seen[i - 1].best);
    // throughput readouts are real numbers from the worker pool
    if (!isMobile(page)) {
      const tp = page.getByLabel('Throughput');
      await expect(tp).toContainText('evals/s');
      await expect(tp).not.toContainText('— ms');
    }
    // population previews show real candidates
    await openPanel(page, 'Population');
    await expect(page.getByRole('button', { name: /Show in viewport/ }).first()).toBeVisible();
    expect(await page.getByRole('button', { name: /Show in viewport/ }).count()).toBeGreaterThan(4);
    expectClean(issues);
  });

  test('pause, resume and stop', async ({ page, issues }) => {
    await startSprint(page);
    await waitForGeneration(page, 1);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(statusBox(page)).toHaveAttribute('data-status', 'paused');
    const paused = await generation(page);
    await page.waitForTimeout(4000);
    expect(await generation(page)).toBe(paused);
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(statusBox(page)).toHaveAttribute('data-status', 'running');
    await waitForGeneration(page, paused + 1);
    if (isMobile(page)) await openPanel(page, 'Setup');
    await page.getByRole('button', { name: 'Stop', exact: true }).filter({ visible: true }).first().click();
    await expect(statusBox(page)).toHaveAttribute('data-status', 'stopped', { timeout: 20_000 });
    const stopped = await generation(page);
    await page.waitForTimeout(3000);
    expect(await generation(page)).toBe(stopped);
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
    expectClean(issues);
  });

  test('feature a candidate, then scrub its replay', async ({ page, issues }) => {
    await startSprint(page);
    await waitForGeneration(page, 1);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await openPanel(page, 'Population');
    const tiles = page.getByRole('button', { name: /Show in viewport/ });
    const tile = tiles.nth(2);
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.sheet__badge')).not.toContainText('Loading', { timeout: 30_000 });
    const scrub = page.getByLabel('Replay position (seconds)');
    await expect(scrub).toBeEnabled();
    await scrub.fill('5');
    await expect(page.locator('.transport__time')).toHaveText(/^5\.00 \/ \d+\.\d s$/);
    await scrub.fill('12.5');
    await expect(page.locator('.transport__time')).toHaveText(/^12\.50 \//);
    // the inspector shows the featured candidate's parts; selecting one shows its parameters
    await openPanel(page, 'Inspector');
    const part = page.locator('.parts-list button').first();
    await part.click();
    await expect(part).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: /^Part / })).toBeVisible();
    expectClean(issues);
  });

  test('the UI stays responsive while evolving', async ({ page, issues }) => {
    test.skip(isMobile(page), 'measured on the desktop layout');
    await startSprint(page, 48);
    await waitForGeneration(page, 0);
    // input → state update latency on a real control (overlay toggle), with workers saturated
    const toggle = page.getByRole('button', { name: 'Forces' });
    const latencies: number[] = [];
    for (let i = 0; i < 8; i++) {
      await page.evaluate(() => {
        const w = window as unknown as { __lat?: Promise<number> };
        const el = [...document.querySelectorAll('.overlay-toggles button')].find((b) => b.textContent?.includes('Forces'))!;
        w.__lat = new Promise<number>((resolve) => {
          let down = 0;
          el.addEventListener('pointerdown', (e) => { down = e.timeStamp; }, { once: true });
          const mo = new MutationObserver(() => { mo.disconnect(); resolve(performance.now() - down); });
          mo.observe(el, { attributes: true, attributeFilter: ['aria-pressed'] });
        });
      });
      await toggle.click();
      latencies.push(await page.evaluate(() => (window as unknown as { __lat: Promise<number> }).__lat));
      await page.waitForTimeout(250);
    }
    // frame cadence over 3 s
    const frames = await page.evaluate(() => new Promise<number[]>((resolve) => {
      const gaps: number[] = []; let last = performance.now(); const end = last + 3000;
      const f = (t: number) => { gaps.push(t - last); last = t; if (t < end) requestAnimationFrame(f); else resolve(gaps); };
      requestAnimationFrame(f);
    }));
    const sorted = [...latencies].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    test.info().annotations.push({ type: 'input latency ms', description: latencies.map((x) => x.toFixed(0)).join(', ') });
    test.info().annotations.push({ type: 'frames in 3 s', description: `${frames.length} (max gap ${Math.max(...frames).toFixed(0)} ms)` });
    expect(median, `click → update latencies ${latencies.join(', ')}`).toBeLessThan(200);
    console.log(`[responsiveness] click→update ms: ${latencies.map((x) => x.toFixed(0)).join(', ')}; frames in 3 s: ${frames.length}, max gap ${Math.max(...frames).toFixed(0)} ms`);
    // ≥ 10 fps average with every core busy (CI renders without a GPU); typical is 50–60.
    expect(frames.length, 'animation frames in 3 s while evolving').toBeGreaterThanOrEqual(30);
    await expect(statusBox(page)).toHaveAttribute('data-status', 'running');
    expectClean(issues);
  });

  test('recover the experiment from its checkpoint after a reload', async ({ page, issues }) => {
    await startSprint(page);
    await waitForGeneration(page, 2);
    const before = await generation(page);
    await page.reload();
    const banner = page.getByRole('region', { name: 'Resume last experiment' });
    await expect(banner).toBeVisible({ timeout: 20_000 });
    const m = /generation (\d+)/.exec((await banner.textContent()) ?? '');
    const cpGen = Number(m?.[1] ?? -1);
    expect(cpGen).toBeGreaterThanOrEqual(0);
    expect(cpGen).toBeLessThanOrEqual(before);
    await banner.getByRole('button', { name: 'Resume from checkpoint' }).click();
    await expect(banner).toBeHidden();
    await expect(statusBox(page)).toHaveAttribute('data-status', 'running', { timeout: 20_000 });
    // the restored history is shown immediately and evolution continues past the checkpoint
    expect(await generation(page)).toBeGreaterThanOrEqual(cpGen);
    await waitForGeneration(page, cpGen + 1);
    await openPanel(page, 'Candidate');
    await expect(page.locator('.hero-fit')).toContainText('Best so far');
    expectClean(issues);
  });

  test('landing, camera chrome and within-generation progress', async ({ page, issues }) => {
    test.setTimeout(300_000);
    await page.goto('./');
    await waitForBoot(page);
    // first visit: guided landing below an idle drawing of the selected challenge
    await expect(page.getByRole('heading', { name: 'Evolve a machine in three steps' })).toBeVisible({ timeout: 20_000 });
    const follow = page.getByRole('button', { name: 'Follow machine' });
    const fit = page.getByRole('button', { name: 'Fit scene' });
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    await fit.click();
    await expect(fit).toHaveAttribute('aria-pressed', 'true');
    await expect(follow).toHaveAttribute('aria-pressed', 'false');
    await follow.click();
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    // one-click start from a featured challenge card
    const startCard = page.getByRole('button', { name: /^Start evolving / }).first();
    await startCard.click();
    await expect(statusBox(page)).toHaveAttribute('data-status', 'running', { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Evolve a machine in three steps' })).toBeHidden();
    // progress inside the current generation (warm-up → n of N)
    const bar = page.getByRole('progressbar', { name: /^Generation \d+ progress$/ });
    await expect(bar).toBeAttached({ timeout: 60_000 });
    await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 60_000 }).toBeGreaterThan(0);
    expect(await bar.getAttribute('aria-valuetext')).toMatch(/of \d+/);
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    // the one-click start really evolves: at least one full generation completes
    await waitForGeneration(page, 1, 150_000);
    expectClean(issues);
  });

  test('robust evaluation defaults on for challenges with variations and shows its cost', async ({ page, issues }) => {
    await page.goto('./');
    await waitForBoot(page);
    const select = page.getByLabel('Challenge', { exact: true });
    await expect(select.locator('option[value="sprint"]')).toBeAttached({ timeout: 20_000 });
    await select.selectOption('sprint');
    await openPanel(page, 'Setup');
    const robust = page.getByRole('switch', { name: 'Robust evaluation' });
    await expect(robust).toHaveAttribute('aria-checked', 'true');
    const hint = page.locator('.robust-hint');
    await expect(hint).toContainText(/×\d+ simulations per candidate/);
    await robust.click();
    await expect(robust).toHaveAttribute('aria-checked', 'false');
    await expect(hint).toContainText('memorise');
    // the choice is remembered per challenge
    const other = await select.locator('option').evaluateAll((os) => (os as HTMLOptionElement[]).map((o) => o.value).find((v) => v && v !== 'sprint'));
    await select.selectOption(other!);
    await select.selectOption('sprint');
    await expect(robust).toHaveAttribute('aria-checked', 'false');
    expectClean(issues);
  });

  test('robust evaluation ON: a challenge with variations evolves for two generations', async ({ page, issues }) => {
    test.setTimeout(300_000);
    const sprint = ALL_CHALLENGES.find((c) => c.id === 'sprint')!;
    expect(sprint.variations?.count ?? 0, 'sprint must define variations for this test').toBeGreaterThan(1);
    await page.goto('./');
    await waitForBoot(page);
    const select = page.getByLabel('Challenge', { exact: true });
    await expect(select.locator('option[value="sprint"]')).toBeAttached({ timeout: 20_000 });
    await select.selectOption('sprint');
    await openPanel(page, 'Setup');
    await page.getByLabel('Population size').fill('8');
    await expect(page.getByLabel('Population size')).toHaveValue('8');
    const robust = page.getByRole('switch', { name: 'Robust evaluation' });
    if ((await robust.getAttribute('aria-checked')) !== 'true') await robust.click();
    await expect(robust).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.robust-hint')).toContainText(/×\d+ simulations per candidate/);
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(statusBox(page)).toHaveAttribute('data-status', 'running', { timeout: 20_000 });
    await waitForGeneration(page, 2, 170_000);
    await expect(statusBox(page)).toHaveAttribute('data-status', 'running');
    // a champion exists and its score is a real number
    await openPanel(page, 'Candidate');
    const best = await bestSoFar(page);
    expect(Number.isFinite(best)).toBe(true);
    expectClean(issues);
  });

  test('runs drawer: branch a saved run, keeping the original', async ({ page, issues }) => {
    await startSprint(page);
    await waitForGeneration(page, 2);
    await page.getByRole('button', { name: 'Runs' }).click();
    const dialog = page.getByRole('dialog', { name: 'Runs' });
    await expect(dialog).toBeVisible();
    const items = dialog.locator('.runs__item');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText('current');
    await items.first().getByRole('button', { name: 'Branch' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(statusBox(page)).toHaveAttribute('data-status', 'running', { timeout: 20_000 });
    await page.getByRole('button', { name: 'Runs' }).click();
    await expect(items).toHaveCount(2);
    await expect(dialog.locator('.runs__item', { hasText: /branched @ gen \d+/ })).toHaveCount(1);
    // the parent keeps its record (stopped, not deleted)
    await expect(dialog.locator('.runs__item').filter({ hasNotText: 'branched @' })).toContainText('stopped');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expectClean(issues);
  });

  test('docs render bundled markdown with working cross-links', async ({ page, issues }) => {
    await page.goto('./#/docs');
    await waitForBoot(page);
    await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('link', { name: 'Physics and its limits' }).first().click();
    await expect(page).toHaveURL(/#\/docs\/physics/);
    await expect(page.getByRole('navigation', { name: 'On this page' })).toBeVisible();
    await expect(page.locator('.md h2').first()).toBeVisible();
    // nothing in the rendered docs is injected HTML
    expect(await page.locator('.md script, .md iframe, .md [onerror], .md a[href^="javascript:"]').count()).toBe(0);
    expectClean(issues);
  });

  test('no horizontal overflow at 360 px on the main screens', async ({ page, issues }) => {
    test.skip(isMobile(page), 'resizes the desktop project to a 360 px viewport');
    await page.setViewportSize({ width: 360, height: 740 });
    for (const route of ['', '#/challenges', '#/gallery', '#/docs', '#/settings']) {
      await page.goto(`./${route}`);
      await waitForBoot(page);
      await page.waitForTimeout(500);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over, `overflow on ${route || '#/lab'}`).toBeLessThanOrEqual(0);
    }
    expectClean(issues);
  });

  test('challenge library lists the whole built-in library, filterable by category', async ({ page, issues }) => {
    await page.goto('./#/challenges');
    await waitForBoot(page);
    const total = ALL_CHALLENGES.length;
    const all = page.getByRole('group', { name: 'Category' }).getByRole('button', { name: /^All/ });
    await expect(all).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => Number(/\d+/.exec((await all.textContent()) ?? '')?.[0] ?? 0)).toBeGreaterThanOrEqual(total);
    const shown = page.getByText(/^\d+ shown/);
    await expect.poll(async () => Number(/\d+/.exec((await shown.textContent()) ?? '')?.[0] ?? 0)).toBeGreaterThanOrEqual(total);
    const cat = CHALLENGE_CATEGORIES.find((c) => ALL_CHALLENGES.some((x) => x.category === c))!;
    const inCat = ALL_CHALLENGES.filter((x) => x.category === cat).length;
    await page.getByRole('group', { name: 'Category' }).getByRole('button', { name: new RegExp(`^${cat}`, 'i') }).click();
    await expect.poll(async () => Number(/\d+/.exec((await shown.textContent()) ?? '')?.[0] ?? 0)).toBeGreaterThanOrEqual(inCat);
    const n = Number(/\d+/.exec((await shown.textContent()) ?? '')?.[0] ?? 0);
    expect(n).toBeLessThan(total + 1);
    if (CHALLENGE_CATEGORIES.filter((c) => ALL_CHALLENGES.some((x) => x.category === c)).length > 1) expect(n).toBeLessThan(total);
    expectClean(issues);
  });
});
