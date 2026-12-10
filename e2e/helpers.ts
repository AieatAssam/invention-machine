import { test as base, expect, type Page, type Request } from '@playwright/test';

export { expect };

/** Sub-path the build is served under (mirrors playwright.config.ts). */
export const BASE_PATH = process.env.E2E_BASE_PATH ?? '/invention-machine/';

/**
 * The Content-Security-Policy shipped in index.html (as a <meta http-equiv>, since GitHub Pages
 * cannot set response headers). Kept in sync with docs/DEPLOYMENT.md §5.
 *  - 'wasm-unsafe-eval' is required for Rapier's WebAssembly.instantiate; it does NOT allow JS
 *    eval/new Function.
 *  - style-src 'self': index.html has no inline <style> (first-paint colours are in a stylesheet),
 *    and React `style={…}` props are applied through the CSSOM, which CSP does not govern — so
 *    neither 'unsafe-inline' nor hashes nor style-src-attr are needed. Every e2e test runs under
 *    this policy and fails on any violation (see the auto `cspViolations` fixture below).
 *  - frame-ancestors / report-uri are ignored in <meta> CSP and are omitted.
 */
export const SHIPPED_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' data: blob:",
  "media-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');
/** Former name (the policy used to be a proposal; it is shipped now). */
export const PROPOSED_CSP = SHIPPED_CSP;

export interface PageIssues {
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  badResponses: string[];
  foreignRequests: string[];
  outsideBasePath: string[];
  requests: Request[];
}

/** Start recording everything that would indicate a broken / leaky deployment. */
export function watchPage(page: Page, origin: string): PageIssues {
  const issues: PageIssues = {
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    badResponses: [],
    foreignRequests: [],
    outsideBasePath: [],
    requests: [],
  };
  page.on('console', (msg) => {
    if (msg.type() === 'error') issues.consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => issues.pageErrors.push(String(err)));
  page.on('request', (req) => {
    issues.requests.push(req);
    const url = new URL(req.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return;
    if (url.origin !== origin) issues.foreignRequests.push(req.url());
    else if (!url.pathname.startsWith(BASE_PATH)) issues.outsideBasePath.push(req.url());
  });
  page.on('requestfailed', (req) => {
    // Aborted navigations during reload are benign; everything else is a failure.
    const why = req.failure()?.errorText ?? '';
    if (!/ERR_ABORTED/.test(why)) issues.failedRequests.push(`${req.url()} (${why})`);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) issues.badResponses.push(`${res.status()} ${res.url()}`);
  });
  return issues;
}

export function expectClean(issues: PageIssues) {
  expect.soft(issues.pageErrors, 'uncaught page errors').toEqual([]);
  expect.soft(issues.consoleErrors, 'console errors').toEqual([]);
  expect.soft(issues.failedRequests, 'failed requests').toEqual([]);
  expect.soft(issues.badResponses, 'HTTP >= 400 responses').toEqual([]);
  expect.soft(issues.foreignRequests, 'cross-origin requests (CDN/telemetry)').toEqual([]);
  expect.soft(issues.outsideBasePath, `same-origin requests outside ${BASE_PATH} (absolute asset URLs)`).toEqual([]);
}

/** Selector-agnostic "the app rendered something": #root has element children and visible text or canvas. */
export async function waitForBoot(page: Page) {
  await expect(page.locator('#root > *').first()).toBeAttached();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const root = document.getElementById('root');
        if (!root) return false;
        return (root.textContent ?? '').trim().length > 0 || root.querySelector('canvas,svg') !== null;
      }),
    )
    .toBe(true);
}

/** Read width/height from a PNG IHDR chunk. */
export function pngSize(buf: Buffer): { width: number; height: number } {
  const sig = buf.subarray(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') throw new Error('not a PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/**
 * `test` with an `issues` recorder for the page, and an AUTOMATIC CSP check: every test, on every
 * route it visits (including 404.html), fails if the browser reports a Content-Security-Policy
 * violation. A test that provokes one on purpose must empty `cspViolations` afterwards.
 */
export const test = base.extend<{ issues: PageIssues; cspViolations: string[] }>({
  issues: async ({ page, baseURL }, use) => {
    await use(watchPage(page, new URL(baseURL!).origin));
  },
  cspViolations: [
    async ({ page }, use) => {
      const list: string[] = [];
      await page.exposeFunction('__imReportCsp', (v: string) => { list.push(v); });
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (e) => {
          const report = (window as unknown as { __imReportCsp?: (v: string) => void }).__imReportCsp;
          report?.(`${e.violatedDirective} | blocked=${e.blockedURI} | ${e.sourceFile}:${e.lineNumber} | ${(e.sample ?? '').slice(0, 80)} | at ${location.hash || location.pathname}`);
        });
      });
      await use(list);
      expect(list, 'Content-Security-Policy violations (shipped policy)').toEqual([]);
    },
    { auto: true },
  ],
});
