/**
 * ADVERSARIAL — static scan for code-execution / HTML-injection sinks on paths
 * that can see imported data (challenges, genomes, snapshots, share links).
 * A regression gate: any new sink must be reviewed and added to ALLOW with a reason.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const SCAN = ['src/app', 'src/editor', 'src/viz', 'src/challenge', 'src/genome', 'src/physics', 'src/runtime', 'src/export', 'src/persist', 'src/evolution', 'src/pwa', 'src/main.tsx'];

/** file → reason. Reviewed by the adversarial suite. */
const ALLOW: Record<string, string> = {
  'src/viz/demo/main.ts': 'developer demo page; innerHTML interpolates only compile-time constants and numbers (toFixed)',
};

const SINKS: [string, RegExp][] = [
  ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/],
  ['innerHTML/outerHTML', /\.(inner|outer)HTML\s*=/],
  ['insertAdjacentHTML', /insertAdjacentHTML/],
  ['document.write', /document\.write/],
  ['eval', /(^|[^.\w])eval\s*\(/],
  ['new Function', /new\s+Function\s*\(/],
  ['string timer', /set(Timeout|Interval)\s*\(\s*['"`]/],
  ['dynamic import of a variable', /import\(\s*[a-zA-Z_$][\w$.]*\s*\)/],
  ['javascript: URL', /['"`]javascript:/i],
  ['srcdoc', /srcdoc/i],
  ['createContextualFragment', /createContextualFragment/],
  ['DOMParser text/html', /parseFromString\([^)]*text\/html/],
];

function files(p: string): string[] {
  const abs = join(ROOT, p);
  let st;
  try { st = statSync(abs); } catch { return []; }
  if (st.isFile()) return [abs];
  return readdirSync(abs).flatMap((f) => files(join(p, f)));
}

describe('no code-execution / HTML-injection sinks', () => {
  const all = SCAN.flatMap(files).filter((f) => /\.(ts|tsx|js|mjs)$/.test(f) && !/\.test\.tsx?$/.test(f) && !/\/testing\//.test(f));

  it('scans a meaningful amount of code', () => {
    expect(all.length).toBeGreaterThan(50);
  });

  it.each(SINKS)('%s does not appear outside reviewed files', (_name, re) => {
    const hits: string[] = [];
    for (const f of all) {
      const rel = relative(ROOT, f);
      if (ALLOW[rel]) continue;
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return; // comments / JSDoc
        if (re.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 140)}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('href/src attributes in the UI are never bound to imported free-form strings', () => {
    const hits: string[] = [];
    for (const f of all.filter((x) => /src\/(app|editor)\//.test(x) && x.endsWith('.tsx'))) {
      const rel = relative(ROOT, f);
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        for (const m of line.matchAll(/\b(href|src|xlinkHref|action|formAction)=\{([^}]*)\}/g)) {
          const expr = m[2].trim();
          // allowed: router hrefs, object URLs, data: image thumbnails validated by persist, constants
          if (/^href\(|^url$|^objectUrl|^it\.thumbnail$|^['"`]/.test(expr)) continue;
          hits.push(`${rel}:${i + 1}: ${m[0]}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });
});
