// Vite plugin: ship Rapier's WebAssembly ONCE, as a separate cacheable `.wasm` asset (M6).
// Node-only (fs) — imported by vite.config.ts, never by app code.
//
// `@dimforge/rapier2d-compat` inlines its 2.4 MB WASM binary as a 3.2 MB base64 string inside
// `dist/rapier.mjs`, so every bundle that contains Rapier (the simulation worker AND the
// main-thread fallback chunk) carried its own copy, and each worker had to decode the string
// before compiling it. The same package also ships the binary itself (`dist/rapier_wasm2d_bg.wasm`).
//
// At build time this plugin rewrites the single `<b64>.toByteArray("AGFzbQ…").buffer` argument that
// rapier.mjs passes to its wasm-bindgen initialiser into
//     new URL("./rapier_wasm2d_bg.wasm", import.meta.url)
// which Vite turns into a hashed, relative asset URL (base './'). wasm-bindgen's initialiser
// accepts a URL: it `fetch`es it and compiles with `WebAssembly.instantiateStreaming` (falling
// back to `instantiate` if the server sends a wrong MIME type). Both the worker bundle and the
// main bundle reference the same content-hashed file, so dist holds exactly one `.wasm`, the
// service worker precaches it once, and it works in module workers, under a sub-path, offline,
// and under the shipped CSP (`connect-src 'self'` + `script-src 'wasm-unsafe-eval'`).
//
// Determinism: before rewriting, the inlined bytes are decoded and compared with the shipped
// `.wasm` file; the build fails unless they are byte-identical, so the browser runs exactly the
// binary that the Node tests (which use the untouched base64 path) ran. Dev (`vite serve`) and
// vitest are unaffected (`apply: 'build'`). If a future Rapier release changes the pattern, the
// build fails loudly instead of silently shipping two copies again.
import type { Plugin } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const RAPIER_MODULE_RE = /[\\/]@dimforge[\\/]rapier2d-compat[\\/]dist[\\/]rapier\.mjs$/;
export const RAPIER_WASM_FILE = 'rapier_wasm2d_bg.wasm';
/** `<ident>.toByteArray("<base64 starting with the WASM magic \0asm>")` plus an optional `.buffer`. */
const INLINE_WASM_RE = /([A-Za-z_$][\w$]*)\.toByteArray\("(AGFzbQ[A-Za-z0-9+/=]+)"\)(\.buffer)?/g;

export interface RewriteResult { code: string; wasmBytes: Buffer }

/**
 * Replace the inlined base64 WASM in rapier.mjs source with a URL of `wasmFile` (relative to the
 * module). Throws unless there is exactly one inlined binary and it equals `expected` (if given).
 */
export function rewriteInlineWasm(code: string, wasmFile = RAPIER_WASM_FILE, expected?: Buffer): RewriteResult {
  const matches = [...code.matchAll(INLINE_WASM_RE)];
  if (matches.length !== 1) {
    throw new Error(`rapier-wasm: expected exactly one inlined WASM binary in rapier.mjs, found ${matches.length} (Rapier upgraded? update src/pwa/rapier-wasm-plugin.ts)`);
  }
  const m = matches[0];
  const wasmBytes = Buffer.from(m[2], 'base64');
  if (expected && !wasmBytes.equals(expected)) {
    throw new Error(`rapier-wasm: the inlined WASM (${wasmBytes.length} B) differs from ${wasmFile} (${expected.length} B); refusing to ship a different binary`);
  }
  const at = m.index!;
  const replacement = `new URL(${JSON.stringify(`./${wasmFile}`)}, import.meta.url)`;
  return { code: code.slice(0, at) + replacement + code.slice(at + m[0].length), wasmBytes };
}

export function rapierWasmPlugin(): Plugin {
  return {
    name: 'invention-machine:rapier-wasm',
    apply: 'build',
    // Before Vite's own `new URL(…, import.meta.url)` asset handling, which then emits the file.
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!RAPIER_MODULE_RE.test(file)) return null;
      const wasmPath = join(dirname(file), RAPIER_WASM_FILE);
      if (!existsSync(wasmPath)) this.error(`rapier-wasm: ${wasmPath} is missing`);
      try {
        return { code: rewriteInlineWasm(code, RAPIER_WASM_FILE, readFileSync(wasmPath)).code, map: null };
      } catch (e) {
        this.error((e as Error).message);
      }
    },
  };
}
