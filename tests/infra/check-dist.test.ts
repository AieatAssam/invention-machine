// Unit tests for the post-build audit (scripts/check-dist.mjs): it must catch the
// deployment-breaking mistakes it exists for, and pass a clean build.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-ignore — plain ESM script without type declarations
import { auditDist, findDynamicCode, findThirdPartyUrls, findAbsoluteAssetRefs } from '../../scripts/check-dist.mjs';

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
});
