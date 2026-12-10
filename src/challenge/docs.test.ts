import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { OP_LIST, validateChallenge } from './index';

const doc = readFileSync(new URL('../../docs/CHALLENGE_FORMAT.md', import.meta.url), 'utf8');

describe('docs/CHALLENGE_FORMAT.md', () => {
  it('documents every operator', () => {
    const missing = OP_LIST.filter((d) => !doc.includes(`| \`${d.op}\` |`)).map((d) => d.op);
    expect(missing).toEqual([]);
  });
  it('worked example validates (compact form)', () => {
    const section = doc.slice(doc.indexOf('## 16. Worked example'));
    const m = /```json\n([\s\S]*?)```/.exec(section);
    expect(m).not.toBeNull();
    const r = validateChallenge(JSON.parse(m![1]), { normalize: true });
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
  });
  it('every operator example in the registry compiles structurally', () => {
    // examples reference fixture ids; only check they are well-formed JSON objects with the right op
    for (const d of OP_LIST) expect((d.example as { op: string }).op).toBe(d.op);
  });
});
