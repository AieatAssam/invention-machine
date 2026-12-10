/**
 * JSON ↔ visual sync helpers for the Advanced JSON tab:
 *  - `locateJson(text)` maps validator paths ("$.objects[2].pose.x") to text
 *    ranges with a small hand-written scanner (no eval, bounded work);
 *  - `pathAtOffset` gives the innermost path at the caret (for schema hints);
 *  - `lineOf`, `jsonErrorOffset` turn offsets / JSON.parse errors into lines;
 *  - `textToSpec` decides whether edited text may flow back into the editor.
 */
import { CHALLENGE_LIMITS, type ChallengeSpec } from '@/core';
import { validateStructure } from '@/challenge';

const CHALLENGE_LIMITS_BYTES = CHALLENGE_LIMITS.maxJsonBytes;
/** Largest text the JSON tab will parse at all (pretty-printed / hand-formatted JSON of a max-size challenge fits easily). */
export const MAX_JSON_TEXT_CHARS = CHALLENGE_LIMITS_BYTES * 8;

/** Size of a parsed value as compact UTF-8 JSON — the unit of the challenge size limit. */
export function compactJsonBytes(value: unknown): number {
  const s = JSON.stringify(value) ?? '';
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}

export interface Span { start: number; end: number; keyStart?: number }

function keyPath(base: string, key: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return `${base}.${key}`;
  const shown = key.length > 40 ? key.slice(0, 40) + '…' : key;
  return `${base}[${JSON.stringify(shown)}]`;
}

/** Scan JSON text and record the span of every value by its validator-style path. Stops quietly on syntax errors. */
export function locateJson(text: string, maxNodes = 200_000): Map<string, Span> {
  const out = new Map<string, Span>();
  let i = 0, nodes = 0;
  const n = text.length;
  const ws = () => { while (i < n && (text[i] === ' ' || text[i] === '\n' || text[i] === '\r' || text[i] === '\t')) i++; };
  const fail = (): never => { throw new Error('stop'); };
  const str = (): string => {
    if (text[i] !== '"') fail();
    const s = i++;
    while (i < n && text[i] !== '"') { if (text[i] === '\\') i++; i++; }
    if (i >= n) fail();
    i++;
    try { return JSON.parse(text.slice(s, i)) as string; } catch { return fail(); }
  };
  const value = (path: string, keyStart?: number): void => {
    if (++nodes > maxNodes) fail();
    ws();
    const start = i;
    const c = text[i];
    if (c === '{') {
      i++; ws();
      if (text[i] === '}') i++;
      else for (;;) {
        ws();
        const ks = i;
        const k = str();
        ws(); if (text[i] !== ':') fail(); i++;
        value(keyPath(path, k), ks);
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; break; }
        fail();
      }
    } else if (c === '[') {
      i++; ws();
      let idx = 0;
      if (text[i] === ']') i++;
      else for (;;) {
        value(`${path}[${idx++}]`);
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; break; }
        fail();
      }
    } else if (c === '"') str();
    else {
      const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|^true|^false|^null/.exec(text.slice(i, i + 64));
      if (!m) fail();
      i += m![0].length;
    }
    out.set(path, { start, end: i, ...(keyStart !== undefined ? { keyStart } : {}) });
  };
  try { value('$'); } catch { /* partial map is still useful */ }
  return out;
}

/** Best span for a validator path: exact, else the nearest existing ancestor. */
export function spanForPath(map: Map<string, Span>, path: string): Span | null {
  let p = path;
  for (let guard = 0; guard < 64 && p; guard++) {
    const s = map.get(p);
    if (s) return s;
    const cut = Math.max(p.lastIndexOf('.'), p.lastIndexOf('['));
    if (cut <= 0) break;
    p = p.slice(0, cut);
  }
  return map.get('$') ?? null;
}

/** Innermost path whose span contains the offset. */
export function pathAtOffset(map: Map<string, Span>, offset: number): string | null {
  let best: string | null = null, bestLen = Infinity;
  for (const [p, s] of map) {
    const st = s.keyStart ?? s.start;
    if (offset >= st && offset <= s.end && s.end - st < bestLen) { best = p; bestLen = s.end - st; }
  }
  return best;
}

/** 1-based line number of an offset. */
export function lineOf(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let k = 0; k < end; k++) if (text.charCodeAt(k) === 10) line++;
  return line;
}
/** Offset of the start of a 1-based line. */
export function offsetOfLine(text: string, line: number): number {
  let l = 1, k = 0;
  while (l < line && k < text.length) { if (text.charCodeAt(k) === 10) l++; k++; }
  return k;
}

/** Offset of a JSON.parse error, when the engine reports one ("position N" or "line L column C"). */
export function jsonErrorOffset(text: string, message: string): number | null {
  const pos = /position (\d+)/i.exec(message);
  if (pos) return Math.min(text.length, Number(pos[1]));
  const lc = /line (\d+) column (\d+)/i.exec(message);
  if (lc) return offsetOfLine(text, Number(lc[1])) + Number(lc[2]) - 1;
  return null;
}

export type TextParse =
  | { kind: 'syntax'; message: string; offset: number | null }
  /** `bytes`: size as compact UTF-8 JSON (what the 512 KiB limit is measured on), when it parsed. */
  | { kind: 'too-large'; bytes?: number }
  | { kind: 'structural'; issues: { path: string; message: string; hint?: string }[] }
  | { kind: 'ok'; spec: ChallengeSpec };

/**
 * Decide whether edited JSON text can be applied to the visual editor: it must
 * parse and be structurally typed (semantic problems such as unknown ids are
 * allowed — they are shown as validation issues, as for visual edits).
 */
export function textToSpec(text: string): TextParse {
  // The tab shows 2-space-indented JSON, which is 2–3× the compact size: the 512 KiB limit is
  // measured on COMPACT JSON (as the validator does). The raw cap only bounds JSON.parse work.
  if (text.length > MAX_JSON_TEXT_CHARS) return { kind: 'too-large' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { kind: 'syntax', message, offset: jsonErrorOffset(text, message) };
  }
  const bytes = compactJsonBytes(raw);
  if (bytes > CHALLENGE_LIMITS_BYTES) return { kind: 'too-large', bytes };
  const { value, issues } = validateStructure(raw);
  const errors = issues.filter((x) => x.severity === 'error');
  if (!value || errors.length) return { kind: 'structural', issues: errors };
  return { kind: 'ok', spec: value };
}

export const specToText = (spec: ChallengeSpec): string => JSON.stringify(spec, null, 2);

/** Re-indent JSON text (returns null if it does not parse). */
export function formatJson(text: string): string | null {
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return null; }
}
