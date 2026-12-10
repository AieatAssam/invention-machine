// Vite plugins for the static text assets the app ships next to its code:
//
//  - staticDocsPlugin: copies the Markdown documents listed in ./catalog.ts verbatim to
//    `dist/docs/<file>` (and serves them at the same relative path in `vite dev`). The Docs
//    route fetches them at runtime, so documentation prose never ends up inside a JS chunk.
//  - thirdPartyLicensesPlugin: writes `dist/THIRD_PARTY_LICENSES.txt` with the licence
//    texts of every runtime dependency (the `dependencies` of package.json, transitively),
//    read from node_modules — minified bundles drop licence comments.
//
// Node-only (fs) — imported by vite.config.ts, never by app code.
import type { Plugin } from 'vite';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DOCS, DOCS_DIR, LICENSES_FILE } from './catalog';

export function staticDocsPlugin(opts: { root?: string } = {}): Plugin {
  let root = opts.root ?? process.cwd();
  const byFile = new Map(DOCS.map((d) => [d.file, d]));
  const read = (source: string) => readFileSync(resolve(root, source));
  return {
    name: 'invention-machine:static-docs',
    configResolved(c) {
      root = opts.root ?? c.root;
    },
    buildStart() {
      for (const d of DOCS) {
        const p = resolve(root, d.source);
        if (!existsSync(p)) this.error(`docs catalog lists ${d.source}, which does not exist`);
        this.addWatchFile(p);
      }
    },
    generateBundle() {
      for (const d of DOCS) this.emitFile({ type: 'asset', fileName: `${DOCS_DIR}/${d.file}`, source: read(d.source) });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/docs\/([\w-]+\.md)(?:[?#].*)?$/.exec(req.url ?? '');
        const doc = m ? byFile.get(m[1]) : undefined;
        if (!doc) return next();
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(read(doc.source));
      });
    },
  };
}

interface PkgInfo { name: string; version: string; license: string; homepage?: string; texts: { file: string; text: string }[] }

const LICENSE_FILE = /^(licen[cs]e|notice|copying)([.-].*)?$/i;

/** Runtime dependency closure (package.json `dependencies`, transitively), sorted by name. */
export function collectRuntimeLicenses(root: string): PkgInfo[] {
  const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
  const seen = new Map<string, PkgInfo>();
  const queue = Object.keys(rootPkg.dependencies ?? {});
  while (queue.length) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    const dir = join(root, 'node_modules', name);
    const pj = join(dir, 'package.json');
    if (!existsSync(pj)) throw new Error(`third-party licences: ${name} is not installed (node_modules/${name})`);
    const pkg = JSON.parse(readFileSync(pj, 'utf8')) as { version?: string; license?: unknown; homepage?: string; dependencies?: Record<string, string> };
    const texts = readdirSync(dir)
      .filter((f) => LICENSE_FILE.test(f) && statSync(join(dir, f)).isFile())
      .sort()
      .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8').trim() }));
    const license = typeof pkg.license === 'string' ? pkg.license : 'UNKNOWN';
    if (!texts.length) throw new Error(`third-party licences: ${name} ships no LICENSE/NOTICE file — add its licence text by hand`);
    seen.set(name, { name, version: pkg.version ?? '?', license, homepage: typeof pkg.homepage === 'string' ? pkg.homepage : undefined, texts });
    queue.push(...Object.keys(pkg.dependencies ?? {}));
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function renderLicenses(pkgs: PkgInfo[]): string {
  const rule = '='.repeat(78);
  const head = [
    'Invention Machine — third-party software notices',
    '',
    'This application bundles the following open-source packages (code, WebAssembly and',
    'fonts). Their licence texts follow, copied verbatim from each package.',
    '',
    ...pkgs.map((p) => `  - ${p.name} ${p.version} (${p.license})`),
    '',
  ].join('\n');
  const body = pkgs.map((p) => [
    rule,
    `${p.name} ${p.version} — ${p.license}${p.homepage ? `\n${p.homepage}` : ''}`,
    rule,
    ...p.texts.map((t) => (p.texts.length > 1 ? `[${t.file}]\n${t.text}` : t.text)),
    '',
  ].join('\n'));
  return `${head}\n${body.join('\n')}`;
}

export function thirdPartyLicensesPlugin(opts: { root?: string } = {}): Plugin {
  let root = opts.root ?? process.cwd();
  return {
    name: 'invention-machine:third-party-licenses',
    configResolved(c) {
      root = opts.root ?? c.root;
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: LICENSES_FILE, source: renderLicenses(collectRuntimeLicenses(root)) });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url ?? '').split('?')[0] !== `/${LICENSES_FILE}`) return next();
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(renderLicenses(collectRuntimeLicenses(root)));
      });
    },
  };
}
