/**
 * Import / export of challenges, packs and share links. Every input is
 * untrusted: it goes through parseChallengeJson / parsePackJson /
 * decodeChallengeFromFragment (size caps, strict validation, clean copies).
 */
import type { ChallengePack, ChallengeSpec } from '@/core';
import {
  decodeChallengeFromFragment, encodeChallengeToFragment, parseChallengeJson, parsePackJson, validateChallenge, validatePack,
  type ValidationIssue,
} from '@/challenge';

export type ChallengeImport =
  | { status: 'ok'; spec: ChallengeSpec; warnings: ValidationIssue[] }
  | { status: 'invalid'; issues: ValidationIssue[] };

/** Validate challenge JSON text. Compact specs are normalised (defaults filled) — the result is always a full spec. */
export function importChallengeText(text: string): ChallengeImport {
  const r = parseChallengeJson(text, { normalize: true });
  if (r.ok && r.spec) return { status: 'ok', spec: r.spec, warnings: r.issues.filter((i) => i.severity === 'warning') };
  return { status: 'invalid', issues: r.issues };
}

export interface PackRow { index: number; id: string; title: string; ok: boolean; issues: ValidationIssue[]; spec?: ChallengeSpec }
export interface PackImport { ok: boolean; header: { id: string; title: string; description?: string; author?: string } | null; rows: PackRow[]; issues: ValidationIssue[] }

/** Validate a pack and produce a per-challenge report (accepted specs plus the issues of rejected ones). */
export function importPackText(text: string): PackImport {
  const r = parsePackJson(text, { normalize: true });
  const rows: PackRow[] = [];
  const accepted = r.pack?.challenges ?? [];
  // Re-derive per-challenge issues: issues are reported with paths like $.challenges[3]...
  const byIndex = new Map<number, ValidationIssue[]>();
  for (const iss of r.issues) {
    const m = /^\$\.challenges\[(\d+)\]/.exec(iss.path);
    if (!m) continue;
    const k = Number(m[1]);
    (byIndex.get(k) ?? byIndex.set(k, []).get(k)!).push({ ...iss, path: '$' + iss.path.slice(m[0].length) });
  }
  const rejected = new Map(r.rejected.map((x) => [x.index, x]));
  let ai = 0;
  const total = accepted.length + r.rejected.length;
  for (let index = 0; index < total; index++) {
    const rej = rejected.get(index);
    if (rej) rows.push({ index, id: rej.id ?? `#${index + 1}`, title: rej.id ?? `Challenge ${index + 1}`, ok: false, issues: byIndex.get(index) ?? [] });
    else {
      const spec = accepted[ai++];
      if (!spec) continue;
      rows.push({ index, id: spec.id, title: spec.title, ok: true, issues: (byIndex.get(index) ?? []).filter((i) => i.severity === 'warning'), spec });
    }
  }
  const headerIssues = r.issues.filter((i) => !/^\$\.challenges\[\d+\]/.test(i.path));
  return {
    ok: r.ok,
    header: r.pack ? { id: r.pack.id, title: r.pack.title, description: r.pack.description, author: r.pack.author } : null,
    rows, issues: headerIssues,
  };
}

const PACK_ID_RE = /[^A-Za-z0-9_-]+/g;

/** Build and validate a pack from specs. */
export function buildPack(specs: ChallengeSpec[], meta: { id?: string; title: string; description?: string; author?: string }): { ok: boolean; pack?: ChallengePack; json?: string; issues: ValidationIssue[] } {
  const id = (meta.id ?? meta.title).toLowerCase().replace(PACK_ID_RE, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'pack';
  const pack: ChallengePack = {
    packFormatVersion: 1, id, title: meta.title.slice(0, 200) || 'Challenge pack',
    ...(meta.description ? { description: meta.description.slice(0, 4000) } : {}),
    ...(meta.author ? { author: meta.author.slice(0, 200) } : {}),
    challenges: specs,
  };
  const r = validatePack(pack);
  if (!r.ok || !r.pack) return { ok: false, issues: r.issues };
  return { ok: true, pack: r.pack, json: JSON.stringify(r.pack, null, 2), issues: r.issues };
}

/** Practical URL length guidance. */
export const URL_SOFT_LIMIT = 2000;   // chat apps / QR codes / old browsers
export const URL_HARD_LIMIT = 32_000; // many servers & browsers start truncating around here

export interface ShareLink { ok: boolean; url: string; fragment: string; length: number; level: 'ok' | 'long' | 'too-long'; issues: ValidationIssue[] }

/** Share link for a spec: only valid specs are encoded. `base` = page URL without hash. */
export function makeShareLink(spec: ChallengeSpec, base: string): ShareLink {
  const v = validateChallenge(spec);
  if (!v.ok || !v.spec) return { ok: false, url: '', fragment: '', length: 0, level: 'too-long', issues: v.issues };
  const fragment = encodeChallengeToFragment(v.spec);
  const url = `${base}#/editor?c=${fragment}`;
  const length = url.length;
  return { ok: true, url, fragment, length, level: length > URL_HARD_LIMIT ? 'too-long' : length > URL_SOFT_LIMIT ? 'long' : 'ok', issues: v.issues };
}

/** Decode a shared fragment (always validated). */
export function decodeShared(fragment: string): ChallengeImport {
  const r = decodeChallengeFromFragment(fragment);
  if (r.ok && r.spec) return { status: 'ok', spec: r.spec, warnings: r.issues.filter((i) => i.severity === 'warning') };
  return { status: 'invalid', issues: r.issues.length ? r.issues : [{ severity: 'error', path: '$', message: 'The shared link could not be decoded.' }] };
}

/** Make a clone's id unique against `taken` ("x" → "x-copy", "x-copy-2"…). */
export function cloneId(id: string, taken: Set<string>): string {
  const base = `${id.replace(/-copy(-\d+)?$/, '')}-copy`.slice(0, 60);
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) { const c = `${base}-${i}`; if (!taken.has(c)) return c; }
  return `${base}-${Date.now().toString(36)}`;
}

/** Read a user-picked file as text with a size cap. */
export async function readFileText(file: File, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  if (file.size > maxBytes) return { ok: false, message: `File is too large (${Math.round(file.size / 1024)} KiB > ${Math.round(maxBytes / 1024)} KiB).` };
  try { return { ok: true, text: await file.text() }; } catch { return { ok: false, message: 'The file could not be read.' }; }
}
