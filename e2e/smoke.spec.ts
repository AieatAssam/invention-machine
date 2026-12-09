// Deployment smoke tests — selector-agnostic, valid for the placeholder shell and the real lab.
import { test, expect, expectClean, waitForBoot, BASE_PATH } from './helpers';

test.describe('boot under a GitHub-Pages-style sub-path', () => {
  test('app boots with no console errors and only same-origin, in-scope requests', async ({ page, issues }) => {
    const res = await page.goto('./');
    expect(res?.status()).toBe(200);
    await waitForBoot(page);
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveTitle(/Invention Machine/);
    expectClean(issues);
  });

  test('every asset is loaded relative to the sub-path', async ({ page, issues }) => {
    await page.goto('./');
    await waitForBoot(page);
    await page.waitForLoadState('networkidle');
    const urls = issues.requests.map((r) => new URL(r.url())).filter((u) => u.protocol.startsWith('http'));
    const scripts = urls.filter((u) => /\.m?js$/.test(u.pathname));
    expect(scripts.length, 'at least one JS chunk loaded').toBeGreaterThan(0);
    for (const u of urls) expect(u.pathname.startsWith(BASE_PATH), u.href).toBe(true);
    // The <script>/<link> tags in the served HTML must be relative ("./…"), never "/assets/…".
    const html = await (await page.request.get('./')).text();
    expect(html).not.toMatch(/(?:src|href)=["']\/(?!\/)/);
  });

  test('root of the host is NOT the app (proves the sub-path is real)', async ({ request, baseURL }) => {
    const origin = new URL(baseURL!).origin;
    const res = await request.get(`${origin}/index.html`);
    expect(res.status()).toBe(404);
  });

  test('deep links 404 -> redirect onto the hash route', async ({ page, baseURL }) => {
    await page.goto(`${baseURL}challenges/bridge-01?seed=7`);
    await page.waitForURL(/#\//);
    const url = new URL(page.url());
    expect(url.pathname).toBe(BASE_PATH);
    expect(url.hash).toBe('#/challenges/bridge-01?seed=7');
    await waitForBoot(page);
  });

  test('layout does not overflow horizontally', async ({ page }) => {
    await page.goto('./');
    await waitForBoot(page);
    const { scrollW, innerW } = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(scrollW).toBeLessThanOrEqual(innerW + 1);
  });
});
