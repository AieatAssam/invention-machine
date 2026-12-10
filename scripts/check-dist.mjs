#!/usr/bin/env node
// Post-build audit of dist/ (run in CI after `vite build`). Fails (exit 1) if:
//   1. any HTML/JS/CSS/manifest references an ABSOLUTE asset URL ("/assets/…", src="/…",
//      url(/…)) — these break on GitHub Pages project sites (/<repo>/ sub-path);
//   2. any shipped text file contains an http(s):// URL to a host not in ALLOWED_HOSTS
//      (no CDN, no telemetry). Legal comments (/*! … */, @license) are stripped first;
//   3. an app chunk contains eval( / new Function( / Function("…") — unless allow-listed
//      in EVAL_ALLOW with a justification;
//   4. the service worker precache list (dist/sw.js) misses any emitted file (files the SW
//      declares ON_DEMAND are exempt, but must exist and be hashed JS chunks under assets/);
//   5. total dist size exceeds the budget (DIST_BUDGET_KB env, default 12288 kB),
//      or a single file exceeds DIST_FILE_BUDGET_KB (default 6144 kB);
//   6. an HTML page lacks a Content-Security-Policy <meta>, allows 'unsafe-inline' / 'unsafe-eval'
//      scripts or 'unsafe-inline' style elements, or has an inline <script>/<style> whose
//      SHA-256 is not listed in its policy (a hash that drifted would silently break the page);
//   7. documentation files break the DOCUMENTATION rules (see DOC_FILES / auditDocument):
//      prose (dist/docs/*.md, THIRD_PARTY_LICENSES.txt) may MENTION "/assets/", "eval(",
//      localhost URLs or other hosts — it is never executed or fetched — but it may not
//      embed remote images or javascript: links, and documentation text must never be
//      bundled into a code chunk (that is what made the docs route trip rules 1–3).
//      Rules 1–3 never apply to documentation files; rule 3 applies to every code chunk.
//   8. lean shipping (M6): a code chunk inlines a WebAssembly binary as base64 (Rapier must ship
//      once, as a separate precached .wasm — see src/pwa/rapier-wasm-plugin.ts); the same .wasm
//      content ships under two names; the entry chunk (index.html's module script) bundles
//      three.js (the 3D viewport is a lazy chunk) or exceeds DIST_ENTRY_BUDGET_KB (default 1024 kB).
// Always prints a size table (raw + gzip).
//
// Usage: node scripts/check-dist.mjs [distDir] [--json]
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep, extname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** Hosts that may appear as literal strings. Each needs a reason; none are fetched at runtime. */
export const ALLOWED_HOSTS = {
  'www.w3.org': 'XML/SVG/MathML namespace URIs (React DOM, Three.js, our SVG export) — identifiers, never fetched',
  'w3.org': 'namespace URIs — identifiers, never fetched',
  'react.dev': 'React production error-decoder link embedded in error message text — never fetched',
  'reactjs.org': 'older React error-decoder text — never fetched',
  'json-schema.org': 'JSON Schema "$schema" dialect URI in the published challenge schemas — an identifier, never fetched',
};

/**
 * eval / new Function allow-list: { chunkNameRegex: justification }.
 * Empty on purpose: as of wave 1 no dependency needs it (three, rapier2d-compat,
 * react, fflate, idb, zustand were probed). Add an entry only with a written reason.
 */
export const EVAL_ALLOW = {};

const TEXT_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.xml', '.md']);

/**
 * Documentation (prose, never executed): audited by `auditDocument` INSTEAD of the code rules.
 * Deliberately narrow — only these paths; any other .md/.txt is audited like code.
 */
export const DOC_FILES = [/^docs\/[\w-]+\.md$/, /^THIRD_PARTY_LICENSES\.txt$/];
export const isDocFile = (rel) => DOC_FILES.some((re) => re.test(rel));
const CODE_EXT = new Set(['.js', '.mjs', '.html']);
const EXCLUDE_FROM_URL_SCAN = [/^404\.html$/]; // reads location only; still scanned for absolute assets

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function stripLegalComments(src) {
  return src.replace(/\/\*[!*][\s\S]*?\*\//g, (m) => (/^\/\*!|@license|@preserve|copyright/i.test(m) ? '' : m));
}

/** Absolute (root-relative) URL references that would escape a /<repo>/ sub-path. */
export function findAbsoluteAssetRefs(rel, src) {
  const hits = [];
  const ext = extname(rel);
  const patterns = [
    // "/assets/..." or '/assets/...' or `/assets/...` anywhere (JS strings, HTML attrs)
    /["'`(]\/assets\//g,
    // HTML attributes pointing at root: src="/x", href="/x" (but not "//" protocol-relative — caught by URL scan)
    ...(ext === '.html' ? [/\b(?:src|href|content)\s*=\s*["']\/(?!\/)[^"']*/g] : []),
    // CSS url(/x)
    ...(ext === '.css' || ext === '.html' ? [/url\(\s*["']?\/(?!\/)[^)"']*/g] : []),
    // manifest / json "src": "/x", "start_url": "/x"
    ...(ext === '.webmanifest' ? [/"(?:src|start_url|scope|id)"\s*:\s*"\/[^"]*"/g] : []),
  ];
  for (const re of patterns) for (const m of src.matchAll(re)) hits.push(m[0].slice(0, 80));
  return hits;
}

export function findThirdPartyUrls(src) {
  const hits = new Map();
  for (const m of stripLegalComments(src).matchAll(/\b(https?):\/\/([a-z0-9.-]+\.[a-z]{2,}|localhost|\d+\.\d+\.\d+\.\d+)(?::\d+)?[^\s"'`)<>\\]*/gi)) {
    const host = m[2].toLowerCase();
    if (Object.hasOwn(ALLOWED_HOSTS, host)) continue;
    if (!hits.has(host)) hits.set(host, m[0].slice(0, 100));
  }
  // protocol-relative //host/... in HTML/CSS attributes
  for (const m of src.matchAll(/(?:src|href)\s*=\s*["']\/\/([a-z0-9.-]+)/gi)) hits.set(m[1], m[0]);
  return [...hits.entries()].map(([host, sample]) => ({ host, sample }));
}

export function findDynamicCode(src) {
  const hits = [];
  const res = [
    /(?<![\w$.])eval\s*\(/g,
    /\bnew\s+Function\s*\(/g,
    /(?<!new\s+)(?<![\w$.])Function\s*\(\s*["'`]/g,
    /\bset(?:Timeout|Interval)\s*\(\s*["'`]/g,
  ];
  for (const re of res) {
    for (const m of src.matchAll(re)) {
      hits.push(src.slice(Math.max(0, m.index - 50), m.index + 50).replace(/\s+/g, ' '));
    }
  }
  return hits;
}

export function parsePrecache(swSource, name = 'PRECACHE') {
  const m = swSource.match(new RegExp(`const ${name} = (\\[[^\\n]*\\]);`));
  if (!m) return null;
  try {
    const list = JSON.parse(m[1]);
    return Array.isArray(list) && list.every((x) => typeof x === 'string') ? list : null;
  } catch {
    return null;
  }
}

/**
 * Documentation rules. Prose may quote code, absolute paths and example URLs — none of it runs —
 * but it must not pull remote content into the page or carry script URLs.
 */
export function auditDocument(rel, src) {
  const errors = [];
  if (src.includes('\u0000')) errors.push(`[doc] ${rel}: contains NUL bytes (not a text document)`);
  for (const m of src.matchAll(/!\[[^\]]*\]\(\s*<?((?:https?:)?\/\/[^)\s>]+)/gi)) {
    errors.push(`[doc] ${rel}: remote image ${m[1].slice(0, 80)} — documentation may not load third-party content`);
  }
  for (const m of src.matchAll(/\]\(\s*<?\s*(javascript|vbscript|data):[^)]*\)/gi)) {
    errors.push(`[doc] ${rel}: ${m[1].toLowerCase()}: link target ${m[0].slice(0, 60)}`);
  }
  return errors;
}

/** Parse a CSP string into { directive: [sources] }. */
export function parseCsp(policy) {
  const out = {};
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) out[name.toLowerCase()] = sources;
  }
  return out;
}

/** CSP audit of one HTML page (rule 6). */
export function auditHtmlCsp(rel, html) {
  const errors = [];
  const metas = [...html.matchAll(/<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=(["'])(.*?)\1/gi)].map((m) => m[2]);
  const inline = [...html.matchAll(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/gi)]
    .filter((m) => !(m[1].toLowerCase() === 'script' && /\bsrc\s*=/.test(m[2])) && m[3].length > 0)
    .map((m) => ({ kind: m[1].toLowerCase(), hash: `'sha256-${createHash('sha256').update(m[3], 'utf8').digest('base64')}'` }));
  if (metas.length !== 1) {
    errors.push(`[csp] ${rel}: expected exactly one Content-Security-Policy <meta>, found ${metas.length}`);
    return errors;
  }
  const csp = parseCsp(metas[0]);
  const scriptSrc = csp['script-src'] ?? csp['default-src'] ?? [];
  const styleSrc = csp['style-src-elem'] ?? csp['style-src'] ?? csp['default-src'] ?? [];
  if (scriptSrc.includes("'unsafe-inline'") || scriptSrc.includes("'unsafe-eval'")) errors.push(`[csp] ${rel}: script-src allows 'unsafe-inline'/'unsafe-eval'`);
  if (styleSrc.includes("'unsafe-inline'")) errors.push(`[csp] ${rel}: style-src allows 'unsafe-inline' for <style> elements — list the inline style's hash instead`);
  for (const b of inline) {
    const allowed = b.kind === 'script' ? scriptSrc : styleSrc;
    if (!allowed.includes(b.hash)) errors.push(`[csp] ${rel}: inline <${b.kind}> hash ${b.hash} is not in its ${b.kind}-src (the browser would block it)`);
  }
  return errors;
}

/** Distinctive lines of a document (used to prove prose did not end up inside a code chunk). */
export function docFingerprints(src, max = 3) {
  return src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 60 && !/^[|`#>*-]/.test(l) && !/[`"'\\]/.test(l))
    .slice(0, max)
    .map((l) => l.slice(0, 60));
}

const fmtKb = (n) => (n / 1024).toFixed(1).padStart(9);

/** Base64 WASM binaries ("\0asm" = AGFzbQ) longer than 64 kB of text inlined in a code file. */
export function findInlineWasm(src) {
  const hits = [];
  const re = /AGFzbQ[A-Za-z0-9+/]{65536}/g;
  let m;
  while ((m = re.exec(src))) {
    let end = re.lastIndex;
    while (end < src.length && /[A-Za-z0-9+/=]/.test(src[end])) end++;
    hits.push(end - m.index);
    re.lastIndex = end;
  }
  return hits;
}

/** Module script(s) of an HTML page (relative src). */
export function entryScripts(html) {
  return [...html.matchAll(/<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']\.?\/?([^"']+)["']/g)].map((m) => m[1]);
}

/** Markers of three.js's renderer (kept by minifiers: they are in its log/error strings). */
const THREE_MARKERS = [/THREE\.WebGLRenderer/, /WebGLRenderer: /];

export function auditDist(distDir, opts = {}) {
  const budgetKb = Number(opts.budgetKb ?? process.env.DIST_BUDGET_KB ?? 12288);
  const fileBudgetKb = Number(opts.fileBudgetKb ?? process.env.DIST_FILE_BUDGET_KB ?? 6144);
  const entryBudgetKb = Number(opts.entryBudgetKb ?? process.env.DIST_ENTRY_BUDGET_KB ?? 1024);
  const errors = [];
  const warnings = [];
  const rows = [];
  if (!existsSync(join(distDir, 'index.html'))) {
    return { ok: false, errors: [`${distDir}/index.html not found — build first`], warnings, rows, total: 0, totalGz: 0 };
  }
  const files = walk(distDir).sort();
  const docs = [];
  const code = [];
  let total = 0;
  let totalGz = 0;
  for (const file of files) {
    const rel = relative(distDir, file).split(sep).join('/');
    const ext = extname(rel).toLowerCase();
    const buf = readFileSync(file);
    const gz = gzipSync(buf, { level: 9 }).length;
    total += buf.length;
    totalGz += gz;
    rows.push({ file: rel, bytes: buf.length, gzip: gz });
    if (buf.length > fileBudgetKb * 1024) errors.push(`[size] ${rel} is ${fmtKb(buf.length).trim()} kB > per-file budget ${fileBudgetKb} kB`);
    if (!TEXT_EXT.has(ext)) continue;
    const src = buf.toString('utf8');

    if (isDocFile(rel)) {
      errors.push(...auditDocument(rel, src));
      docs.push({ rel, fingerprints: docFingerprints(src) });
      continue;
    }
    if (CODE_EXT.has(ext)) code.push({ rel, src });
    if (ext === '.html') errors.push(...auditHtmlCsp(rel, src));

    for (const h of findAbsoluteAssetRefs(rel, src)) errors.push(`[abs-url] ${rel}: ${h}`);

    if (!EXCLUDE_FROM_URL_SCAN.some((re) => re.test(rel))) {
      for (const { host, sample } of findThirdPartyUrls(src)) {
        errors.push(`[3rd-party] ${rel}: reference to ${host} (${sample}) — add to ALLOWED_HOSTS with a justification only if it is never fetched`);
      }
    }

    if (CODE_EXT.has(ext)) {
      for (const len of findInlineWasm(src)) errors.push(`[wasm] ${rel} inlines a ${fmtKb(len).trim()} kB base64 WebAssembly binary — ship it as a separate .wasm asset (src/pwa/rapier-wasm-plugin.ts)`);
    }

    if (CODE_EXT.has(ext) && rel !== 'sw.js') {
      const hits = findDynamicCode(src);
      if (hits.length) {
        const allowed = Object.entries(EVAL_ALLOW).find(([re]) => new RegExp(re).test(rel));
        if (allowed) warnings.push(`[eval] ${rel}: ${hits.length} hit(s) allow-listed — ${allowed[1]}`);
        else for (const h of hits) errors.push(`[eval] ${rel}: …${h}…`);
      }
    }
  }

  // Rule 8: one copy of each WASM binary; a lean entry chunk without three.js.
  const wasmByHash = new Map();
  for (const { file } of rows) {
    if (!file.endsWith('.wasm')) continue;
    const h = createHash('sha256').update(readFileSync(join(distDir, file))).digest('hex');
    if (wasmByHash.has(h)) errors.push(`[wasm] ${file} duplicates ${wasmByHash.get(h)} (same WebAssembly binary shipped twice)`);
    else wasmByHash.set(h, file);
  }
  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  for (const entry of entryScripts(indexHtml)) {
    const row = rows.find((r) => r.file === entry);
    if (!row) continue;
    if (row.bytes > entryBudgetKb * 1024) errors.push(`[entry] ${entry} is ${fmtKb(row.bytes).trim()} kB > entry budget ${entryBudgetKb} kB (DIST_ENTRY_BUDGET_KB) — lazy-load heavy modules`);
    const src = code.find((c) => c.rel === entry)?.src ?? '';
    if (THREE_MARKERS.some((re) => re.test(src))) errors.push(`[entry] ${entry} bundles three.js — the 3D viewport must stay a lazy chunk (loadLabViewport)`);
  }

  // Documentation must stay out of code chunks (it is fetched as static .md at runtime).
  for (const d of docs) {
    for (const fp of d.fingerprints) {
      const hit = code.find((c) => c.src.includes(fp));
      if (hit) errors.push(`[doc] text of ${d.rel} is bundled into code chunk ${hit.rel} ("${fp.slice(0, 40)}…") — ship docs as static files`);
    }
  }

  // Service worker precache completeness
  const swPath = join(distDir, 'sw.js');
  if (existsSync(swPath)) {
    const swSrc = readFileSync(swPath, 'utf8');
    const list = parsePrecache(swSrc);
    const onDemand = /const ON_DEMAND = /.test(swSrc) ? parsePrecache(swSrc, 'ON_DEMAND') : [];
    if (!list) errors.push('[sw] could not parse PRECACHE list from sw.js');
    else if (!onDemand) errors.push('[sw] could not parse ON_DEMAND list from sw.js');
    else {
      const listed = new Set(list);
      const lazy = new Set(); // only VALID on-demand entries exempt a file from the precache
      for (const u of onDemand) {
        if (!/^assets\/[\w.-]+-[\w-]{6,}\.js$/.test(u)) errors.push(`[sw] on-demand entry ${u} is not a hashed JS chunk under assets/ — only such chunks may skip the precache`);
        else if (listed.has(u)) errors.push(`[sw] ${u} is both precached and on-demand`);
        else {
          const row = rows.find((r) => r.file === u);
          if (!row) errors.push(`[sw] on-demand list names missing file ${u}`);
          else {
            lazy.add(u);
            warnings.push(`[sw] ${u} (${fmtKb(row.bytes).trim()} kB) is served on demand, not precached (unavailable offline until first use)`);
          }
        }
      }
      for (const { file } of rows) {
        const skip = file === 'sw.js' || file === '404.html' || /(^|\/)\./.test(file) || file.endsWith('.map');
        if (!skip && !listed.has(file) && !lazy.has(file)) errors.push(`[sw] ${file} is not in the precache manifest (won't work offline)`);
      }
      for (const u of list) if (!rows.some((r) => r.file === u)) errors.push(`[sw] precache lists missing file ${u}`);
    }
  } else {
    warnings.push('[sw] dist/sw.js not found — offline support disabled');
  }

  if (total > budgetKb * 1024) errors.push(`[size] total ${fmtKb(total).trim()} kB > budget ${budgetKb} kB (DIST_BUDGET_KB)`);
  return { ok: errors.length === 0, errors, warnings, rows, total, totalGz, budgetKb };
}

function printTable({ rows, total, totalGz, budgetKb }) {
  const w = Math.max(30, ...rows.map((r) => r.file.length));
  console.log(`\n${'file'.padEnd(w)} ${'raw kB'.padStart(9)} ${'gzip kB'.padStart(9)}`);
  console.log('-'.repeat(w + 20));
  for (const r of [...rows].sort((a, b) => b.bytes - a.bytes)) {
    console.log(`${r.file.padEnd(w)} ${fmtKb(r.bytes)} ${fmtKb(r.gzip)}`);
  }
  console.log('-'.repeat(w + 20));
  console.log(`${'TOTAL'.padEnd(w)} ${fmtKb(total)} ${fmtKb(totalGz)}   (budget ${budgetKb} kB raw)\n`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const dir = resolve(argv.find((a) => !a.startsWith('--')) ?? 'dist');
  const result = auditDist(dir);
  if (argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    if (result.rows.length) printTable(result);
    for (const w of result.warnings) console.warn(`warn  ${w}`);
    for (const e of result.errors) console.error(`FAIL  ${e}`);
    console.log(result.ok ? `check-dist: OK (${result.rows.length} files)` : `check-dist: ${result.errors.length} problem(s)`);
  }
  process.exit(result.ok ? 0 : 1);
}
