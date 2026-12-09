#!/usr/bin/env node
// Tiny static server that emulates GitHub Pages for a *project* site:
//   dist/ is served ONLY under a sub-path (default /invention-machine/), everything
//   else is a 404 that returns dist/404.html — exactly like https://<user>.github.io/<repo>/.
// Any absolute "/assets/..." URL in the build therefore 404s, so e2e proves that
// asset paths are repo-relative. No SPA fallback (Pages has none; we use hash routing).
//
// Usage: node scripts/serve-subpath.mjs [--dir dist] [--base /invention-machine/] [--port 4173] [--host 127.0.0.1]
// Env equivalents: SERVE_DIR, SERVE_BASE, PORT, HOST.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const dir = resolve(arg('dir', process.env.SERVE_DIR ?? 'dist'));
let base = arg('base', process.env.SERVE_BASE ?? '/invention-machine/');
if (!base.startsWith('/')) base = `/${base}`;
if (!base.endsWith('/')) base = `${base}/`;
const port = Number(arg('port', process.env.PORT ?? 4173));
const host = arg('host', process.env.HOST ?? '127.0.0.1');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary',
};

if (!existsSync(join(dir, 'index.html'))) {
  console.error(`[serve-subpath] ${dir}/index.html not found — run the build first (npx vite build).`);
  process.exit(1);
}

function send(res, status, file, extraHeaders = {}) {
  const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
  const st = statSync(file);
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': st.size,
    // Pages sends max-age=600 for everything; we disable caching to keep test runs hermetic.
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  createReadStream(file).pipe(res);
}

function notFound(res) {
  const page = join(dir, '404.html');
  if (existsSync(page)) return send(res, 404, page);
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404 Not Found');
}

const server = createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  // Pages redirects /repo -> /repo/
  if (pathname === base.slice(0, -1)) {
    res.writeHead(301, { Location: base }).end();
    return;
  }
  if (!pathname.startsWith(base)) return notFound(res);
  let rel = pathname.slice(base.length);
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(dir, rel));
  if (!file.startsWith(dir + sep)) return notFound(res); // path traversal
  if (!existsSync(file)) return notFound(res);
  if (statSync(file).isDirectory()) {
    res.writeHead(301, { Location: `${pathname}/` }).end();
    return;
  }
  if (req.method === 'HEAD') {
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' }).end();
    return;
  }
  send(res, 200, file);
});

server.listen(port, host, () => {
  console.log(`[serve-subpath] serving ${dir} at http://${host}:${port}${base}`);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
