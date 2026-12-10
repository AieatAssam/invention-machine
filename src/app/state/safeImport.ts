/**
 * Validating front door for everything the UI imports from files or reads back from storage.
 *
 * Imported data is untrusted: every challenge goes through `validateChallenge` (and only the
 * validated, normalised object is kept), every pack through `validatePack`, every genome through
 * `parseGenome`. Image URLs are restricted to inline PNG/JPEG/WebP data URLs before they can reach
 * an `<img src>`. Nothing here evaluates code or injects HTML.
 */
import type { ChallengeSpec, Genome, Individual } from '@/core/types';
import { validateChallenge, validatePack } from '@/challenge';
import { parseGenome } from '@/genome';
import { decodeSnapshot, type CheckpointRecord, type InventionRecord, type LabDb, type LabSnapshot } from '@/persist';

/** Only inline raster images are allowed as thumbnails (no http(s), javascript:, svg, blob…). */
export function safeImageUrl(url: unknown): string | undefined {
  if (typeof url !== 'string' || url.length > 4_000_000) return undefined;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url) ? url : undefined;
}

/** Validate an untrusted challenge; returns the validator's normalised spec or null. */
export function safeChallenge(spec: unknown): ChallengeSpec | null {
  const v = validateChallenge(spec);
  return v.ok && v.spec ? v.spec : null;
}

/** Validate an untrusted genome; returns the parsed genome or null. */
export function safeGenome(g: unknown): Genome | null {
  const r = parseGenome(g);
  return r.genome && !r.issues.some((i) => i.severity === 'error') ? r.genome : null;
}

function safeIndividuals(list: unknown): Individual[] | null {
  if (!Array.isArray(list)) return null;
  const out: Individual[] = [];
  for (const ind of list as Individual[]) {
    if (!ind || typeof ind !== 'object') return null;
    const genome = safeGenome(ind.genome);
    if (!genome) return null;
    out.push({ ...ind, genome });
  }
  return out;
}

function safeCheckpoint(c: CheckpointRecord): CheckpointRecord | null {
  const s = c.state;
  if (!s || typeof s !== 'object') return null;
  const population = safeIndividuals(s.population);
  const archive = safeIndividuals(s.archive ?? []);
  if (!population || !archive) return null;
  let bestEver: Individual | null = null;
  if (s.bestEver) {
    const g = safeGenome(s.bestEver.genome);
    if (!g) return null;
    bestEver = { ...s.bestEver, genome: g };
  }
  return { ...c, state: { ...s, population, archive, bestEver } };
}

function safeInvention(r: InventionRecord): InventionRecord | null {
  const genome = safeGenome(r.genome);
  if (!genome) return null;
  return { ...r, genome, thumbnail: safeImageUrl(r.thumbnail) };
}

export interface SafeImportReport {
  counts: Record<string, number>;
  rejected: { challenges: number; packs: number; inventions: number; checkpoints: number };
}

/** Decode + validate a snapshot (throws on a malformed file); drops every record that fails. */
export function sanitizeSnapshot(text: string): { snapshot: LabSnapshot; rejected: SafeImportReport['rejected'] } {
  const snap = decodeSnapshot(text);
  const rejected = { challenges: 0, packs: 0, inventions: 0, checkpoints: 0 };
  const challenges = snap.challenges.flatMap((c) => {
    const spec = safeChallenge(c.spec);
    if (!spec) { rejected.challenges++; return []; }
    return [{ ...c, id: spec.id, spec }];
  });
  const packs = snap.packs.flatMap((p) => {
    const v = validatePack(p.pack);
    if (!v.pack) { rejected.packs++; return []; }
    rejected.challenges += v.rejected.length;
    return [{ ...p, pack: v.pack }];
  });
  const inventions = snap.inventions.flatMap((r) => { const s = safeInvention(r); if (!s) rejected.inventions++; return s ? [s] : []; });
  const checkpoints = snap.checkpoints.flatMap((c) => { const s = safeCheckpoint(c); if (!s) rejected.checkpoints++; return s ? [s] : []; });
  return { snapshot: { ...snap, challenges, packs, inventions, checkpoints }, rejected };
}

/** Import a backup file into the database after validating every record. */
export async function importValidatedSnapshot(db: LabDb, text: string, mode: 'merge' | 'replace' = 'merge'): Promise<SafeImportReport> {
  const { snapshot, rejected } = sanitizeSnapshot(text);
  const r = await db.importSnapshot(snapshot, { mode, acceptChallenge: (spec) => validateChallenge(spec).ok });
  return { counts: r.counts, rejected: { ...rejected, challenges: rejected.challenges + r.rejectedChallenges.length } };
}

export function describeRejected(r: SafeImportReport['rejected']): string {
  const parts = Object.entries(r).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
  return parts.length ? ` Skipped ${parts.join(', ')} that failed validation.` : '';
}
