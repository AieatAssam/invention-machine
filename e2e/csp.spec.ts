// The shipped Content-Security-Policy (index.html <meta>, SHIPPED_CSP; 404.html has its own) must
// hold on every route with real work going on: no 'unsafe-inline' anywhere, so any inline style
// element or style attribute set through markup, any eval / new Function, any third-party fetch
// would be reported. The auto `cspViolations` fixture (helpers.ts) fails every e2e test on a
// violation; these tests make sure each route and the 404 page are actually exercised.
import type { Page } from '@playwright/test';
import { test, expect, expectClean, waitForBoot, SHIPPED_CSP } from './helpers';

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) <= 760;
const statusBox = (page: Page) => page.locator('.labbar [role=status]');

async function generation(page: Page): Promise<number> {
  const m = /gen\s+(\d+)/.exec((await statusBox(page).textContent()) ?? '');
  return m ? Number(m[1]) : -1;
}

test('the shipped index.html carries exactly the documented CSP', async ({ request }) => {
  const html = await (await request.get('./')).text();
  const metas = [...html.matchAll(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/gi)].map((m) => m[1]);
  expect(metas).toEqual([SHIPPED_CSP]);
  expect(SHIPPED_CSP).not.toContain('unsafe-inline');
  // no inline <style>/<script> left in the shell (the policy has no hashes for them)
  expect(html).not.toMatch(/<style[\s>]/i);
  expect(html.match(/<script\b[^>]*>/gi)?.every((t) => /\bsrc=/.test(t))).toBe(true);
});

test('every route runs under the shipped CSP with zero violations', async ({ page, issues, cspViolations }) => {
  test.setTimeout(180_000);
  // ── Lab: a running experiment (workers, WASM, charts, previews, featured viewport) ──
  await page.goto('./');
  await waitForBoot(page);
  const select = page.getByLabel('Challenge', { exact: true });
  await expect(select.locator('option[value="sprint"]')).toBeAttached({ timeout: 20_000 });
  await select.selectOption('sprint');
  if (isMobile(page)) await page.getByRole('tablist', { name: 'Lab panels' }).getByRole('tab', { name: 'Setup' }).click();
  else await page.getByRole('tablist', { name: 'Side panel' }).getByRole('tab', { name: 'Setup' }).click();
  await page.getByLabel('Population size').fill('8');
  const robust = page.getByRole('switch', { name: 'Robust evaluation' });
  if ((await robust.getAttribute('aria-checked')) === 'true') await robust.click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => generation(page), { timeout: 90_000, intervals: [250] }).toBeGreaterThanOrEqual(1);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  // ── Workshop: place a part (SVG canvas, inspector) ──
  await page.goto('./#/workshop?challenge=sprint');
  await expect(page.getByRole('application', { name: /Workshop canvas/ })).toBeVisible({ timeout: 20_000 });
  if (!isMobile(page)) {
    await page.getByRole('button', { name: 'New design' }).click();
    await page.locator('.ws__palette').getByRole('button', { name: 'Plate phys', exact: true }).click();
    const box = (await page.locator('.ed__canvas .cad__svg').boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  }

  // ── Challenge editor: draw terrain, open the JSON tab ──
  await page.goto('./#/editor?new');
  await expect(page.getByRole('application', { name: 'Challenge world canvas' })).toBeVisible({ timeout: 20_000 });
  if (!isMobile(page)) {
    await page.getByRole('navigation', { name: 'Drawing tools' }).getByRole('button', { name: 'Terrain box', exact: true }).click();
    const b = (await page.locator('.ed__canvas .cad__svg').boundingBox())!;
    await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.7, b.y + b.height * 0.66, { steps: 4 });
    await page.mouse.up();
    await page.getByRole('tab', { name: 'JSON', exact: true }).click();
    await expect(page.getByLabel('Challenge JSON source')).toBeVisible();
  }

  // ── the other screens ──
  for (const [route, ready] of [
    ['#/challenges', page.getByRole('group', { name: 'Category' })],
    ['#/gallery', page.getByRole('heading', { name: 'Gallery', level: 1 })],
    ['#/compare', page.locator('main h1').first()],
    ['#/docs', page.getByRole('heading', { name: 'Getting started' })],
    ['#/docs/physics', page.locator('.md h2').first()],
    ['#/docs/deployment', page.locator('.md h2').first()],
    ['#/settings', page.getByRole('heading', { name: 'Settings', level: 1 })],
    ['#/lab', statusBox(page)],
  ] as const) {
    await page.goto(`./${route}`);
    await waitForBoot(page);
    await expect(ready).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(300);
  }
  expect(cspViolations).toEqual([]);
  expectClean(issues);

  // ── and the policy is really enforced (guards against a silently ignored meta tag) ──
  const enforced = await page.evaluate(async () => {
    const w = window as unknown as { __inlineRan?: boolean };
    const s = document.createElement('script');
    s.textContent = 'window.__inlineRan = true';
    document.head.append(s);
    const st = document.createElement('style');
    st.textContent = 'body{outline:3px solid red}';
    document.head.append(st);
    await new Promise((r) => setTimeout(r, 150));
    return { ran: Boolean(w.__inlineRan), styled: getComputedStyle(document.body).outlineStyle === 'solid' };
  });
  expect(enforced.ran, 'CSP must block inline script').toBe(false);
  expect(enforced.styled, 'CSP must block inline <style>').toBe(false);
  await expect.poll(() => cspViolations.length).toBeGreaterThanOrEqual(2);
  expect(cspViolations.some((v) => v.startsWith('script-src'))).toBe(true);
  expect(cspViolations.some((v) => v.startsWith('style-src'))).toBe(true);
  cspViolations.length = 0; // provoked on purpose
});

test('404.html redirects under its own strict CSP', async ({ page, baseURL, request }) => {
  const res = await request.get(`${baseURL}no/such/page`);
  expect(res.status()).toBe(404);
  const html = await res.text();
  const csp = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i.exec(html)?.[1] ?? '';
  expect(csp).toContain("default-src 'none'");
  expect(csp).toMatch(/script-src 'sha256-[A-Za-z0-9+/=]+'/);
  expect(csp).not.toContain('unsafe-inline');
  // the hashed inline script runs (no violation) and maps the deep link onto the hash route
  await page.goto(`${baseURL}challenges/bridge-01?seed=7`);
  await page.waitForURL(/#\/challenges\/bridge-01\?seed=7$/);
  await waitForBoot(page);
});
