// Regression flows for docs/reviews/ARCHITECTURE_UX_A11Y_REVIEW.md against the REAL engine:
// short screens (H3), engine failure (H4), replay overlays (H2), reduced motion (M8), the Runs
// drawer focus trap (M2), the population grid's single tab stop (M9) and opening an exported
// replay file (M3).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { test, expect, expectClean, waitForBoot } from './helpers';

const statusBox = (page: Page) => page.locator('.labbar [role=status]');
async function generation(page: Page): Promise<number> {
  const m = /gen\s+(\d+)/.exec((await statusBox(page).textContent()) ?? '');
  return m ? Number(m[1]) : -1;
}
async function waitForGeneration(page: Page, n: number, timeout = 150_000) {
  await expect.poll(() => generation(page), { timeout, intervals: [250] }).toBeGreaterThanOrEqual(n);
}
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) <= 760;

async function openSetup(page: Page) {
  if (isPhone(page)) await page.getByRole('tablist', { name: 'Lab panels' }).getByRole('tab', { name: 'Setup' }).click();
  else await page.getByRole('tablist', { name: 'Side panel' }).getByRole('tab', { name: 'Setup' }).click();
}

/** Sprint, small population, nominal-only evaluation. */
async function startSprint(page: Page, url = './', population = 8) {
  await page.goto(url);
  await waitForBoot(page);
  const select = page.getByLabel('Challenge', { exact: true });
  await expect(select.locator('option[value="sprint"]')).toBeAttached({ timeout: 20_000 });
  await select.selectOption('sprint');
  await openSetup(page);
  await page.getByLabel('Population size').fill(String(population));
  const robust = page.getByRole('switch', { name: 'Robust evaluation' });
  if ((await robust.getAttribute('aria-checked')) === 'true') await robust.click();
  await page.getByRole('button', { name: 'Start', exact: true }).first().click();
  await expect(statusBox(page)).toHaveAttribute('data-status', 'running', { timeout: 20_000 });
}

/** Everything of `loc` lies inside the layout viewport. */
async function expectInViewport(page: Page, sel: string) {
  const vp = page.viewportSize()!;
  const box = await page.locator(sel).first().boundingBox();
  expect(box, sel).not.toBeNull();
  expect(box!.y, `${sel} top`).toBeGreaterThanOrEqual(-1);
  expect(box!.y + box!.height, `${sel} bottom`).toBeLessThanOrEqual(vp.height + 1);
  expect(box!.x + box!.width, `${sel} right`).toBeLessThanOrEqual(vp.width + 1);
}

test.describe('short screens (H3)', () => {
  for (const vp of [{ name: '640x360', width: 640, height: 360 }, { name: 'Pixel 7 landscape', width: 915, height: 412 }]) {
    test(`lab is usable at ${vp.name}`, async ({ browser, baseURL }) => {
      const ctx = await browser.newContext({ baseURL, viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: vp.width > 700 ? false : true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      try {
        await page.goto('./');
        await waitForBoot(page);
        await expect(page.getByLabel('Challenge', { exact: true }).locator('option[value="sprint"]')).toBeAttached({ timeout: 20_000 });
        // no horizontal overflow
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        // the drawing is on screen and not squeezed away
        const sheet = await page.locator('.sheet').first().boundingBox();
        expect(sheet!.height).toBeGreaterThanOrEqual(140);
        if (vp.width <= 760) {
          // phone layout: the panel tabs stay reachable (sticky at the bottom) and open their panel in view
          await expectInViewport(page, '.mtabs');
          await page.getByRole('tablist', { name: 'Lab panels' }).getByRole('tab', { name: 'Setup' }).click();
          await expect(page.getByLabel('Population size')).toBeVisible();
          await page.getByLabel('Population size').scrollIntoViewIfNeeded();
          await expectInViewport(page, '.mtabs');
        } else {
          // desktop layout on a short screen: the side panel scrolls on its own, Start is on screen
          await page.getByRole('tablist', { name: 'Side panel' }).getByRole('tab', { name: 'Setup' }).click();
          const pop = page.getByLabel('Population size');
          await pop.scrollIntoViewIfNeeded();
          await expect(pop).toBeInViewport();
        }
        await expect(page.getByRole('button', { name: 'Start', exact: true }).first()).toBeInViewport();
        // the header does not wrap into several lines
        const bar = await page.locator('.labbar').boundingBox();
        expect(bar!.height).toBeLessThanOrEqual(64);
      } finally { await ctx.close(); }
    });
  }
});

test.describe('engine failure (H4)', () => {
  // the precaching service worker would serve the worker script past page.route
  test.use({ serviceWorkers: 'block' });
  test.describe.configure({ timeout: 150_000 });
test('engine failure is announced with recovery actions (H4)', async ({ page, issues }) => {
  // the simulation worker fails to start: every evaluation errors
  await page.route(/sim\.worker[^/]*\.js(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: 'throw new Error("e2e: simulated worker crash");' }));
  await page.goto('./');
  await waitForBoot(page);
  const select = page.getByLabel('Challenge', { exact: true });
  await expect(select.locator('option[value="sprint"]')).toBeAttached({ timeout: 20_000 });
  await select.selectOption('sprint');
  await page.getByRole('button', { name: 'Start', exact: true }).first().click();
  const alert = page.getByRole('alert', { name: 'Engine error' });
  await expect(alert).toBeVisible({ timeout: 90_000 });
  await expect(alert).not.toHaveText(/^\s*$/);
  await expect(alert.getByRole('button', { name: /^Retry/ }).first()).toBeVisible();
  await expect(alert.getByRole('button', { name: /Battery/ })).toBeVisible();
  await expect(alert.getByRole('button', { name: /Reload/ })).toBeVisible();
  await expect(statusBox(page)).toHaveAttribute('data-status', 'error');
  await expect(page.locator('.engine-badge')).toHaveAttribute('data-state', 'error');
  // the failure is reported once on the console; nothing else may go wrong
  expect(issues.consoleErrors.every((e) => /\[engine\]|simulated worker crash|Worker/i.test(e)), issues.consoleErrors.join('\n')).toBe(true);
  issues.consoleErrors.length = 0;
  issues.pageErrors = issues.pageErrors.filter((e) => !/simulated worker crash/.test(e));
  expectClean(issues);
});
});

test.describe('replay viewport, grid and runs drawer (real engine)', () => {
  test.describe.configure({ timeout: 300_000 });
  test.use({ reducedMotion: 'reduce' });

  test('reduced motion, physics overlays in Replay, grid keyboard, focus trap, open .imrp', async ({ page, issues }) => {
    test.skip(isPhone(page), 'desktop layout');
    await startSprint(page, './?renderer=2d');
    await waitForGeneration(page, 1);
    await page.getByRole('button', { name: 'Pause', exact: true }).first().click();
    await expect(statusBox(page)).toHaveAttribute('data-status', 'paused', { timeout: 30_000 });

    // M8: with reduced motion the featured replay is not auto-played
    await expect(page.locator('.sheet__badge')).not.toContainText('Loading', { timeout: 30_000 });
    const transport = page.getByRole('toolbar', { name: 'Playback' });
    await expect(transport.getByRole('button', { name: 'Play (Space)' })).toBeVisible();

    // H2: Velocity + Contacts change the drawing in Replay mode (re-simulated alongside the replay)
    const scrub = page.getByLabel('Replay position (seconds)');
    await scrub.fill('4');
    await expect(page.locator('.transport__time')).toHaveText(/^4\.00 \//);
    const canvas = page.locator('.sheet canvas').first();
    const shot = async () => createHash('sha1').update(await canvas.screenshot()).digest('hex');
    const overlays = page.getByRole('group', { name: 'Overlays' });
    for (const name of ['Velocity', 'Contacts', 'Forces']) {
      const b = overlays.getByRole('button', { name });
      if ((await b.getAttribute('aria-pressed')) === 'true') await b.click();
    }
    await page.waitForTimeout(300);
    const plain = await shot();
    await overlays.getByRole('button', { name: 'Velocity' }).click();
    await overlays.getByRole('button', { name: 'Contacts' }).click();
    await expect.poll(shot, { timeout: 30_000, intervals: [300] }).not.toBe(plain);

    // M9: the population grid is one tab stop with arrow-key movement
    const tiles = page.locator('.pop .pop__main');
    await expect(tiles.first()).toBeVisible();
    expect(await page.locator('.pop .pop__main[tabindex="0"]').count()).toBe(1);
    await page.locator('.pop .pop__main[tabindex="0"]').focus();
    const before = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    await page.keyboard.press('ArrowRight');
    const after = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    expect(after).not.toBe(before);
    expect(await page.locator('.pop .pop__main[tabindex="0"]').count()).toBe(1);
    // the separator resizers show a visible focus ring
    const sep = page.getByRole('separator').first();
    await sep.focus();
    const ring = await sep.evaluate((el) => getComputedStyle(el).outlineStyle + ' ' + getComputedStyle(el).outlineWidth);
    expect(ring).not.toMatch(/^none/);

    // M3: export the featured replay, then open the file
    await page.getByRole('button', { name: 'Export' }).click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: /Replay of featured/ }).click()]);
    const file = (await dl.path())!;
    expect((await readFile(file)).byteLength).toBeGreaterThan(100);

    // M2: the Runs drawer traps focus and gives it back
    const runsBtn = page.getByRole('button', { name: 'Runs' });
    await runsBtn.click();
    const drawer = page.getByRole('dialog', { name: 'Runs' });
    await expect(drawer).toBeVisible();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
      expect(await drawer.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(runsBtn).toBeFocused();

    await runsBtn.click();
    await page.locator('input[type=file][accept*=".imrp"]').first().setInputFiles({ name: 'featured.imrp', mimeType: 'application/octet-stream', buffer: await readFile(file) });
    await expect(page.getByText('Replay file', { exact: false }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Close replay' })).toBeVisible();
    await scrub.fill('2');
    await expect(page.locator('.transport__time')).toHaveText(/^2\.00 \//);
    await page.getByRole('button', { name: 'Close replay' }).click();
    await expect(page.getByRole('button', { name: 'Close replay' })).toBeHidden();
    expectClean(issues);
  });
});

test.describe('live viewport (H2)', () => {
  test.describe.configure({ timeout: 300_000 });

  test('Live mode keeps the running simulation when a new best arrives', async ({ page, issues }) => {
    test.skip(isPhone(page), 'desktop layout');
    await startSprint(page, './?renderer=2d');
    await waitForGeneration(page, 1);
    await page.getByRole('radiogroup', { name: 'Playback source' }).getByRole('radio', { name: 'Live' }).click();
    const time = async () => {
      const m = /(-?\d+\.\d+) \/ (\d+\.\d+) s/.exec((await page.locator('.transport__time').textContent()) ?? '');
      return m ? { t: Number(m[1]), d: Number(m[2]) } : null;
    };
    // the replay clock stays on screen until the live trial has loaded: wait for its settling pre-roll
    await expect(page.locator('.transport__time')).toContainText('settling', { timeout: 60_000 });
    await expect.poll(async () => (await time())?.t ?? -9, { timeout: 30_000 }).toBeGreaterThan(0);
    const startGen = await generation(page);
    const seen: number[] = [];
    // sample until the run has produced at least one more generation (normally a new best) while Live plays,
    // and for at least 10 samples (on a fast machine two generations can pass in under a second)
    const until = Date.now() + 120_000;
    while (Date.now() < until && (seen.length < 10 || (await generation(page)) < startGen + 2)) {
      const s = await time();
      if (s) seen.push(s.t);
      if (s && s.t >= s.d - 0.5) break; // the trial ended: a pending best may take over here
      await page.waitForTimeout(200);
    }
    expect(seen.length).toBeGreaterThan(5);
    // the clock never jumps back (a restart would show a reset to 0 or the negative settling time)
    for (let i = 1; i < seen.length; i++) expect(seen[i], seen.join(' ')).toBeGreaterThanOrEqual(seen[i - 1] - 0.011);
    expectClean(issues);
  });
});

test('first results appear before generation 0 completes (M5)', async ({ page, issues }) => {
  test.setTimeout(180_000);
  test.skip(isPhone(page), 'desktop layout');
  await startSprint(page, './?renderer=2d', 24);
  // candidates stream into the grid (and the best into the viewport) while generation 0 is still running
  await expect(page.locator('.pop-early')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('button', { name: /Show in viewport/ }).first()).toBeVisible();
  expect(await generation(page)).toBeLessThan(0);
  await page.getByRole('tablist', { name: 'Side panel' }).getByRole('tab', { name: 'Candidate' }).click();
  await expect(page.locator('.hero-fit')).toBeVisible();
  // the first report takes over: final ranks, no provisional note
  await waitForGeneration(page, 0);
  await expect(page.locator('.pop-early')).toBeHidden();
  expectClean(issues);
});
