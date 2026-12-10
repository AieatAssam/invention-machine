// The build-time Rapier WASM rewrite (src/pwa/rapier-wasm-plugin.ts): the browser must run exactly
// the binary the Node tests run (the base64 inlined in rapier.mjs), shipped once as a .wasm asset.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { RAPIER_MODULE_RE, RAPIER_WASM_FILE, rewriteInlineWasm } from '../../src/pwa/rapier-wasm-plugin';

const require = createRequire(import.meta.url);
// The package only exports its entry points; resolve the CJS entry (dist/rapier.cjs) and go from there.
const distDir = dirname(require.resolve('@dimforge/rapier2d-compat'));
const modulePath = join(distDir, 'rapier.mjs');

describe('rapier WASM rewrite', () => {
  it('matches the installed rapier.mjs path', () => {
    expect(RAPIER_MODULE_RE.test(modulePath)).toBe(true);
    expect(RAPIER_MODULE_RE.test('/x/node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs')).toBe(false);
  });

  it('replaces the single inlined binary with a URL of the byte-identical shipped .wasm', () => {
    const code = readFileSync(modulePath, 'utf8');
    const wasm = readFileSync(join(distDir, RAPIER_WASM_FILE));
    const out = rewriteInlineWasm(code, RAPIER_WASM_FILE, wasm);
    expect(out.wasmBytes.equals(wasm)).toBe(true);
    expect(out.code).not.toMatch(/AGFzbQ[A-Za-z0-9+/]{1000}/);
    expect(out.code).toContain(`module_or_path:new URL("./${RAPIER_WASM_FILE}", import.meta.url)}`);
    expect(code.length - out.code.length).toBeGreaterThan(3_000_000);
  });

  it('refuses to ship a different binary, or to guess when the pattern changed', () => {
    const fake = (b64: string) => `a(){yield init({module_or_path:q.toByteArray("${b64}").buffer})}`;
    const bytes = Buffer.from('\0asm\x01\0\0\0extra');
    expect(rewriteInlineWasm(fake(bytes.toString('base64')), 'w.wasm', bytes).code).toBe('a(){yield init({module_or_path:new URL("./w.wasm", import.meta.url)})}');
    expect(() => rewriteInlineWasm(fake(bytes.toString('base64')), 'w.wasm', Buffer.from('\0asm\x01\0\0\0other'))).toThrow(/differs/);
    expect(() => rewriteInlineWasm('no wasm here')).toThrow(/found 0/);
    expect(() => rewriteInlineWasm(fake(bytes.toString('base64')) + fake(bytes.toString('base64')))).toThrow(/found 2/);
  });
});
