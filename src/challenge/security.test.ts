import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dirs = ['.', '../challenges'].map((d) => fileURLToPath(new URL(d, import.meta.url)));
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('testkit.ts') ? [p] : [];
  });
}

describe('shipped challenge code has no dynamic code paths', () => {
  it.each(dirs.flatMap(files))('%s', (f) => {
    const src = readFileSync(f, 'utf8');
    expect(src).not.toMatch(/\beval\s*\(/);
    expect(src).not.toMatch(/new\s+Function\b/);
    expect(src).not.toMatch(/\bimport\s*\(/);
    expect(src).not.toMatch(/from\s+['"]ajv/);
    expect(src).not.toMatch(/new\s+RegExp\b/);
    expect(src).not.toMatch(/Math\.random\b/);
  });
});
