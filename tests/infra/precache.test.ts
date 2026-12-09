// Unit tests for the service-worker precache manifest builder (src/pwa/precache.ts)
// and the real SW template it renders.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { computeVersion, renderServiceWorker, shouldPrecache, sortEntries } from '../../src/pwa/precache';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const template = readFileSync(new URL('../../src/pwa/sw-template.js', import.meta.url), 'utf8');
const entries = [
  { url: 'assets/index-a1.js', hash: 'h1', size: 10 },
  { url: 'index.html', hash: 'h0', size: 5 },
  { url: 'assets/rapier-b2.wasm', hash: 'h2', size: 99 },
];

describe('precache manifest', () => {
  it('excludes the worker itself, 404 page, dotfiles and maps', () => {
    for (const p of ['sw.js', '404.html', '.nojekyll', 'assets/x.js.map']) expect(shouldPrecache(p)).toBe(false);
    for (const p of ['index.html', 'assets/a-1.js', 'assets/w.worker-2.js', 'assets/r-3.wasm', 'icon.svg', 'manifest.webmanifest', 'schema/challenge.schema.json'])
      expect(shouldPrecache(p)).toBe(true);
  });

  it('orders index.html first and is deterministic', () => {
    expect(sortEntries(entries).map((e) => e.url)).toEqual(['index.html', 'assets/index-a1.js', 'assets/rapier-b2.wasm']);
    expect(computeVersion(entries, sha)).toBe(computeVersion([...entries].reverse(), sha));
  });

  it('changes version when any file content changes', () => {
    const v1 = computeVersion(entries, sha);
    const v2 = computeVersion(entries.map((e, i) => (i === 2 ? { ...e, hash: 'changed' } : e)), sha);
    expect(v1).not.toBe(v2);
    expect(v1).toMatch(/^[0-9a-f]{16}$/);
  });

  it('renders the real template with every url and the version', () => {
    const out = renderServiceWorker(template, entries, 'abc123');
    const m = out.match(/const PRECACHE = (\[[^\n]*\]);/);
    expect(m).not.toBeNull();
    expect(JSON.parse(m![1])).toEqual(['index.html', 'assets/index-a1.js', 'assets/rapier-b2.wasm']);
    expect(out).toContain("const VERSION = 'abc123';");
    expect(out).not.toMatch(/__IM_(PRECACHE|VERSION)__/);
    // no absolute paths and no dynamic code in the worker
    expect(out).not.toMatch(/(?<![\w$.])eval\s*\(|new Function/);
    expect(out).not.toMatch(/["'`]\/assets\//);
  });

  it('rejects a broken template or unsafe version', () => {
    expect(() => renderServiceWorker('const PRECACHE = [];', entries, 'v')).toThrow();
    expect(() => renderServiceWorker(template, entries, "x';alert(1)//")).toThrow();
  });
});
