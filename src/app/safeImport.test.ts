import { describe, expect, it } from 'vitest';
import { ALL_CHALLENGES } from '@/challenges';
import { resolveChallenge } from '@/challenge';
import { Rng } from '@/core/rng';
import { genomeOps } from '@/genome';
import { genomeContextFor } from '@/runtime';
import { encodeSnapshot, SNAPSHOT_FORMAT, type LabSnapshot } from '@/persist';
import { countRejected, safeChallenge, safeGenome, safeImageUrl, sanitizeSnapshot } from './state/safeImport';

describe('safe import', () => {
  it('only allows inline raster thumbnails', () => {
    expect(safeImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBeTruthy();
    expect(safeImageUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeImageUrl('https://example.com/x.png')).toBeUndefined();
    expect(safeImageUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeUndefined();
    expect(safeImageUrl(42)).toBeUndefined();
  });

  it('keeps only validated challenges and genomes from a snapshot', () => {
    const spec = ALL_CHALLENGES[0]!;
    const genome = genomeOps.random(genomeContextFor(resolveChallenge(spec, { seed: 1, variationIndex: 0 })), new Rng(3));
    expect(safeChallenge(spec)).not.toBeNull();
    expect(safeGenome(genome)).not.toBeNull();
    const now = Date.now();
    const snap: LabSnapshot = {
      format: SNAPSHOT_FORMAT, version: 1, schemaVersion: 1, exportedAt: now,
      experiments: [], checkpoints: [], packs: [], settings: {},
      challenges: [
        { id: 'custom-ok', spec: { ...spec, id: 'custom-ok' }, source: 'import', createdAt: now, updatedAt: now },
        { id: 'custom-bad', spec: { id: 'custom-bad', nonsense: true } as never, source: 'import', createdAt: now, updatedAt: now },
      ],
      inventions: [
        { id: 'i1', name: 'ok', genome, challengeId: spec.id, summary: {} as never, thumbnail: 'javascript:alert(1)', createdAt: now } as never,
        { id: 'i2', name: 'bad', genome: { parts: 'x' } as never, challengeId: spec.id, summary: {} as never, createdAt: now } as never,
      ],
    };
    const { snapshot, rejected } = sanitizeSnapshot(encodeSnapshot(snap));
    expect(snapshot.challenges.map((c) => c.id)).toEqual(['custom-ok']);
    expect(snapshot.inventions.map((i) => i.id)).toEqual(['i1']);
    expect(snapshot.inventions[0]!.thumbnail).toBeUndefined();
    expect(countRejected(rejected)).toMatchObject({ challenges: 1, inventions: 1 });
    expect(rejected.every((r) => r.reason.length > 0)).toBe(true);
  });
});
