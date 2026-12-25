import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { unzipSync } from 'fflate';
import {
  decodeReplay, decodeSnapshot, exportGenomeJson, genomeToGlb, genomeToStl, genomeToStlZip, genomeToSvg, importGenomeJson,
  readGlb, resultsToCsv,
} from './index';
import { genomeArb, sampleResult } from './testFixtures';

describe('all exporters on random genomes', () => {
  it('JSON → import → SVG / GLB / STL / zip / CSV all succeed with structurally valid output', async () => {
    await fc.assert(fc.property(genomeArb, (g) => {
      const imported = importGenomeJson(exportGenomeJson(g));
      expect(imported.ok).toBe(true);
      const genome = imported.genome!;
      const svg = genomeToSvg(genome, { date: '2026-01-01' });
      expect(svg.startsWith('<?xml')).toBe(true);
      expect(svg).not.toContain('<script');
      expect(svg.match(/<svg[\s>]/g)).toHaveLength(1);
      expect(svg.trim().endsWith('</svg>')).toBe(true);
      const { json } = readGlb(genomeToGlb(genome, { segments: 12 }));
      expect(json.nodes!.filter((n) => String(n.name).startsWith('part:'))).toHaveLength(genome.parts.length);
      const stl = genomeToStl(genome, { segments: 12 });
      expect(stl.byteLength).toBe(84 + 50 * new DataView(stl.buffer).getUint32(80, true));
      const files = unzipSync(genomeToStlZip(genome, { segments: 12 }));
      expect(Object.keys(files).filter((f) => f.startsWith('parts/'))).toHaveLength(genome.parts.length);
      const csv = resultsToCsv([{ genome, result: sampleResult(genome.id), score: 1 }]);
      expect(csv.split('\r\n')).toHaveLength(3);
      if (/^[=+\-@]/.test(genome.name ?? '')) expect(csv).toContain(`'${genome.name!.slice(0, 1)}`);
    }), { numRuns: 30 });
  });

  it('decoders never throw on random input', async () => {
    await fc.assert(fc.property(fc.uint8Array({ maxLength: 256 }), fc.string({ maxLength: 256 }), (b, s) => {
      expect(() => decodeReplay(b)).not.toThrow();
      expect(() => decodeSnapshot(b)).not.toThrow();
      expect(() => importGenomeJson(s)).not.toThrow();
      // magic-prefixed garbage reaches the deeper layers
      for (const magic of ['IMRP', 'IMSN']) {
        const m = new Uint8Array(4 + b.length);
        m.set([...magic].map((c) => c.charCodeAt(0)));
        m.set(b, 4);
        expect(decodeReplay(m).ok).toBe(false);
        expect(decodeSnapshot(m).ok).toBe(false);
      }
    }), { numRuns: 500 });
  });
});
