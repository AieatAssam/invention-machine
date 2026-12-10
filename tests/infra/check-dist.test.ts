// Unit tests for the post-build audit (scripts/check-dist.mjs): it must catch the
// deployment-breaking mistakes it exists for, and pass a clean build.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-ignore — plain ESM script without type declarations
import { auditDist, auditDocument, findDynamicCode, findThirdPartyUrls, findAbsoluteAssetRefs } from '../../scripts/check-dist.mjs';

let dir: string;
const put = (rel: string, content: string) => {
  const p = join(dir, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, content);
};
const goodIndex = '<!doctype html><html><head><link rel="manifest" href="./manifest.webmanifest"><script type="module" src="./assets/index-abc123.js"></script></head><body></body></html>';
const sw = (files: string[]) => `const PRECACHE = ${JSON.stringify(files)};\nconst VERSION = 'x';\n`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'im-dist-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('check-dist', () => {
  it('passes a clean relative build with complete precache', () => {
    put('index.html', goodIndex);
    put('assets/index-abc123.js', 'const ns="http://www.w3.org/2000/svg";new Worker(new URL("./w-1.js",import.meta.url));');
    put('sw.js', sw(['index.html', 'assets/index-abc123.js']));
    const r = auditDist(dir);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('flags absolute /assets URLs in HTML and JS', () => {
    put('index.html', goodIndex.replace('./assets/', '/assets/'));
    put('assets/index-abc123.js', 'import("/assets/chunk-1.js")');
    const r = auditDist(dir);
    expect(r.ok).toBe(false);
    expect(r.errors.filter((e: string) => e.startsWith('[abs-url]')).length).toBeGreaterThanOrEqual(2);
  });

  it('flags third-party hosts but allows namespace URIs and license comments', () => {
    expect(findThirdPartyUrls('fetch("https://cdn.jsdelivr.net/npm/x")').map((h: { host: string }) => h.host)).toEqual(['cdn.jsdelivr.net']);
    expect(findThirdPartyUrls('"http://www.w3.org/1999/xlink"')).toEqual([]);
    expect(findThirdPartyUrls('/*! lib v1 | MIT | https://github.com/x/y */ a=1')).toEqual([]);
    expect(findThirdPartyUrls('<script src="//evil.example/x.js">').length).toBe(1);
  });

  it('flags eval / new Function / string timers, not lookalikes', () => {
    expect(findDynamicCode('x=eval("1")').length).toBe(1);
    expect(findDynamicCode('f=new Function("a","return a")').length).toBe(1);
    expect(findDynamicCode('g=Function("return this")()').length).toBe(1);
    expect(findDynamicCode('setTimeout("alert(1)",0)').length).toBe(1);
    expect(findDynamicCode('o.eval(x); retrieval(y); myeval(z); typeof Function; setTimeout(fn,0)')).toEqual([]);
  });

  it('reports which chunk contains eval', () => {
    put('index.html', goodIndex);
    put('assets/index-abc123.js', 'ok()');
    put('assets/vendor-zzz.js', 'eval(code)');
    const r = auditDist(dir);
    expect(r.errors.some((e: string) => e.includes('[eval] assets/vendor-zzz.js'))).toBe(true);
  });

  it('flags files missing from the SW precache', () => {
    put('index.html', goodIndex);
    put('assets/index-abc123.js', 'ok()');
    put('assets/rapier-1.wasm', 'bin');
    put('sw.js', sw(['index.html', 'assets/index-abc123.js']));
    const r = auditDist(dir);
    expect(r.errors).toContain('[sw] assets/rapier-1.wasm is not in the precache manifest (won\'t work offline)');
  });

  it('enforces the size budget', () => {
    put('index.html', goodIndex);
    put('assets/index-abc123.js', 'x'.repeat(4096));
    expect(auditDist(dir, { budgetKb: 2 }).errors.some((e: string) => e.startsWith('[size] total'))).toBe(true);
  });

  it('detects absolute urls in CSS and manifests', () => {
    expect(findAbsoluteAssetRefs('assets/a.css', 'a{background:url(/img/x.png)}').length).toBe(1);
    expect(findAbsoluteAssetRefs('assets/a.css', 'a{background:url(./x.png)}').length).toBe(0);
    expect(findAbsoluteAssetRefs('manifest.webmanifest', '{"start_url": "/"}').length).toBe(1);
    expect(findAbsoluteAssetRefs('manifest.webmanifest', '{"start_url": "./"}').length).toBe(0);
  });

  describe('documentation rules', () => {
    const prose = [
      '# Deployment',
      '',
      'The audit fails on absolute URLs such as `/assets/x.js` or "/assets/y.js", and it scans every chunk for `eval(` and `new Function(` calls.',
      'Serve it locally at http://127.0.0.1:4173/invention-machine/ and open it in a browser of your choice.',
      '',
    ].join('\n');

    it('lets prose in dist/docs mention /assets/, eval( and localhost URLs', () => {
      put('index.html', goodIndex);
      put('assets/index-abc123.js', 'fetch(new URL("docs/DEPLOYMENT.md",document.baseURI))');
      put('docs/DEPLOYMENT.md', prose);
      put('THIRD_PARTY_LICENSES.txt', 'Apache License 2.0 http://www.apache.org/licenses/LICENSE-2.0');
      put('sw.js', sw(['index.html', 'assets/index-abc123.js', 'docs/DEPLOYMENT.md', 'THIRD_PARTY_LICENSES.txt']));
      const r = auditDist(dir);
      expect(r.errors).toEqual([]);
    });

    it('still applies the code rules to the same text when it is bundled into a JS chunk', () => {
      put('index.html', goodIndex);
      put('assets/index-abc123.js', 'ok()');
      put('assets/DEPLOYMENT-abc123.js', `const e=${JSON.stringify(prose)};export{e as default};`);
      put('docs/DEPLOYMENT.md', prose);
      put('sw.js', sw(['index.html', 'assets/index-abc123.js', 'assets/DEPLOYMENT-abc123.js', 'docs/DEPLOYMENT.md']));
      const r = auditDist(dir);
      const kinds = r.errors.map((e: string) => e.slice(0, e.indexOf(']') + 1));
      expect(kinds).toContain('[abs-url]');
      expect(kinds).toContain('[eval]');
      expect(kinds).toContain('[3rd-party]');
      // and the dedicated guard names the leak
      expect(r.errors.some((e: string) => e.startsWith('[doc] text of docs/DEPLOYMENT.md is bundled into code chunk assets/DEPLOYMENT-abc123.js'))).toBe(true);
    });

    it('only exempts docs/*.md and the licence file — other prose-looking files are audited as code', () => {
      put('index.html', goodIndex);
      put('assets/index-abc123.js', 'ok()');
      put('assets/notes.txt', 'see http://127.0.0.1:4173/');
      put('docs/nested/x.md', 'link to http://cdn.example.com/x');
      put('sw.js', sw(['index.html', 'assets/index-abc123.js', 'assets/notes.txt', 'docs/nested/x.md']));
      const r = auditDist(dir);
      expect(r.errors.filter((e: string) => e.startsWith('[3rd-party]')).length).toBe(2);
    });

    it('forbids remote images and script links in documentation', () => {
      expect(auditDocument('docs/A.md', '![logo](https://cdn.example.com/a.png)').length).toBe(1);
      expect(auditDocument('docs/A.md', '![logo](//cdn.example.com/a.png)').length).toBe(1);
      expect(auditDocument('docs/A.md', '[click](javascript:alert(1))').length).toBe(1);
      expect(auditDocument('docs/A.md', '![diagram](./diagram.png) [ok](https://example.org) `eval(x)` "/assets/a.js"')).toEqual([]);
    });
  });

  describe('on-demand (not precached) chunks', () => {
    const swWith = (pre: string[], lazy: string[]) => `${sw(pre)}const ON_DEMAND = ${JSON.stringify(lazy)};\n`;

    it('accepts a hashed JS chunk the SW declares on-demand, and reports it', () => {
      put('index.html', goodIndex);
      put('assets/index-abc123.js', 'ok()');
      put('assets/deps.real-h7tHpWXh.js', 'big()');
      put('sw.js', swWith(['index.html', 'assets/index-abc123.js'], ['assets/deps.real-h7tHpWXh.js']));
      const r = auditDist(dir);
      expect(r.errors).toEqual([]);
      expect(r.warnings.some((w: string) => w.includes('assets/deps.real-h7tHpWXh.js') && w.includes('on demand'))).toBe(true);
    });

    it('rejects on-demand entries that are not hashed chunks, are missing, or are also precached', () => {
      put('index.html', goodIndex);
      put('assets/index-abc123.js', 'ok()');
      put('icon.svg', '<svg/>');
      put('sw.js', swWith(['index.html', 'assets/index-abc123.js'], ['icon.svg', 'assets/gone-abcdef12.js', 'assets/index-abc123.js']));
      const r = auditDist(dir);
      expect(r.errors).toContain('[sw] on-demand entry icon.svg is not a hashed JS chunk under assets/ — only such chunks may skip the precache');
      expect(r.errors).toContain('[sw] on-demand list names missing file assets/gone-abcdef12.js');
      expect(r.errors).toContain('[sw] assets/index-abc123.js is both precached and on-demand');
      expect(r.errors).toContain("[sw] icon.svg is not in the precache manifest (won't work offline)");
    });
  });
});
