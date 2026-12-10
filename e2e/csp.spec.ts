// Proves the proposed strict CSP (see docs/DEPLOYMENT.md and PROPOSED_CSP) would hold:
// we inject it as <meta http-equiv> into the served index.html and require that the app
// boots with zero violations. In particular: no eval / new Function anywhere on the boot
// path ('wasm-unsafe-eval' only permits WebAssembly compilation).
import { test, expect, expectClean, waitForBoot, PROPOSED_CSP } from './helpers';

test.use({ serviceWorkers: 'block' }); // so page.route sees the document request

test('app boots under the proposed strict CSP with no violations', async ({ page, issues, baseURL }) => {
  const docUrl = new URL('./', baseURL!).href;
  await page.route(
    (url) => url.href === docUrl || url.href === `${docUrl}index.html`,
    async (route) => {
      const res = await route.fetch();
      // index.html ships the same policy; drop it so exactly one (the proposal) is in force.
      const html = (await res.text()).replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>\s*/i, '').replace(
        /<head>/i,
        `<head>\n<meta http-equiv="Content-Security-Policy" content="${PROPOSED_CSP}">`,
      );
      await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-length': String(Buffer.byteLength(html)) } });
    },
  );
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`);
    });
  });

  await page.goto('./');
  await waitForBoot(page);
  await page.waitForLoadState('networkidle');
  // Let lazy work (workers, WASM init) run for a moment.
  await page.waitForTimeout(1500);

  const meta = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(meta).toBe(PROPOSED_CSP);

  // 1) Nothing the app did during boot violated the policy.
  const violations = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
  expect(violations, 'CSP violations during boot').toEqual([]);
  expectClean(issues);

  // 2) The policy is really enforced (guards against a silently ignored meta tag). DevTools-evaluated
  //    code bypasses CSP, so probe with a DOM-inserted inline script, which script-src 'self' must block.
  const enforced = await page.evaluate(async () => {
    const w = window as unknown as { __csp: string[]; __inlineRan?: boolean };
    const s = document.createElement('script');
    s.textContent = 'window.__inlineRan = true';
    document.head.append(s);
    await new Promise((r) => setTimeout(r, 100));
    return { ran: Boolean(w.__inlineRan), violations: w.__csp.length };
  });
  expect(enforced.ran, 'CSP must block inline script').toBe(false);
  expect(enforced.violations, 'the probe is reported as a violation').toBeGreaterThan(0);
});

test('the shipped index.html carries exactly the proposed CSP', async ({ request }) => {
  const html = await (await request.get('./')).text();
  const metas = [...html.matchAll(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/gi)].map((m) => m[1]);
  expect(metas).toEqual([PROPOSED_CSP]);
});
