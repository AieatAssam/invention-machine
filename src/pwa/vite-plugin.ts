// Vite plugin: emits dist/sw.js with a build-time precache manifest.
// Node-only (fs/crypto) — imported by vite.config.ts, never by app code.
//
// Runs in `closeBundle`, i.e. after Vite has written every chunk (including
// worker bundles and WASM assets emitted by the main build) AND copied public/,
// so the manifest is simply "everything in outDir" minus exclusions.
import type { Plugin, ResolvedConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SW_FILENAME, computeVersion, renderServiceWorker, shouldPrecache, type PrecacheEntry } from './precache';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

function templatePath(root: string): string {
  // Vite rewrites import.meta.url for config dependencies to the original file URL.
  try {
    const p = fileURLToPath(new URL('./sw-template.js', import.meta.url));
    if (existsSync(p)) return p;
  } catch {
    /* fall through */
  }
  return resolve(root, 'src/pwa/sw-template.js');
}

export interface ServiceWorkerPluginOptions {
  /**
   * Module ids (absolute paths, tested with these regexes against a chunk's facade module) whose
   * chunks are NOT precached: they ship in dist and are runtime-cached when actually requested.
   * For rarely used heavy chunks only — e.g. the main-thread physics fallback, which is loaded
   * only when module workers are unavailable (every supported browser has them).
   */
  onDemand?: RegExp[];
}

export function serviceWorkerPlugin(opts: ServiceWorkerPluginOptions = {}): Plugin {
  let config: ResolvedConfig;
  const onDemandFiles = new Set<string>();
  return {
    name: 'invention-machine:service-worker',
    apply: 'build',
    configResolved(c) {
      config = c;
    },
    buildStart() {
      onDemandFiles.clear();
    },
    // Runs for the main (app) build only — worker sub-builds do not use the app's plugins, so the
    // worker's own copy of a module is never matched here and stays precached.
    generateBundle(_options, bundle) {
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk' || !out.facadeModuleId) continue;
        const id = out.facadeModuleId.split(sep).join('/');
        if ((opts.onDemand ?? []).some((re) => re.test(id))) onDemandFiles.add(out.fileName);
      }
    },
    closeBundle: {
      sequential: true,
      order: 'post',
      handler() {
        const outDir = resolve(config.root, config.build.outDir);
        if (!existsSync(join(outDir, 'index.html'))) return; // not an app build (e.g. lib/worker sub-build)
        const entries: PrecacheEntry[] = [];
        const onDemand: PrecacheEntry[] = [];
        for (const file of walk(outDir)) {
          const rel = relative(outDir, file).split(sep).join('/');
          if (!shouldPrecache(rel)) continue;
          const buf = readFileSync(file);
          (onDemandFiles.has(rel) ? onDemand : entries).push({ url: rel, hash: sha256(buf), size: buf.length });
        }
        const version = computeVersion([...entries, ...onDemand], sha256);
        const template = readFileSync(templatePath(config.root), 'utf8');
        writeFileSync(join(outDir, SW_FILENAME), renderServiceWorker(template, entries, version, onDemand));
        const kb = (list: PrecacheEntry[]) => (list.reduce((s, e) => s + e.size, 0) / 1024).toFixed(1);
        config.logger.info(
          `\x1b[36m[sw]\x1b[0m ${SW_FILENAME} v${version}: precaching ${entries.length} files (${kb(entries)} kB)` +
            (onDemand.length ? `; on demand only: ${onDemand.map((e) => e.url).join(', ')} (${kb(onDemand)} kB)` : ''),
        );
      },
    },
  };
}
