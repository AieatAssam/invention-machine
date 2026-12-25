import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { csvCell, generationHistoryToCsv, resultsToCsv, rowsToCsv } from './csv';
import { sampleGenome, sampleResult, sampleStats } from './testFixtures';

/** Minimal RFC 4180 parser for round-trip checks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

describe('CSV', () => {
  it('escapes per RFC 4180', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(' pad')).toBe('" pad"');
    expect(csvCell(1.5)).toBe('1.5');
    expect(csvCell(-2)).toBe('-2');
    expect(csvCell(NaN)).toBe('');
    expect(csvCell(-Infinity)).toBe('');
    expect(csvCell(null)).toBe('');
    expect(csvCell(true)).toBe('true');
  });

  it('hardens against formula injection', () => {
    for (const s of ['=1+1', '+cmd', '-2+3', '@SUM(A1)', '\tx', '\rx', '=HYPERLINK("http://x","y")']) {
      const c = csvCell(s);
      const parsed = parseCsv(c + '\r\n')[0][0];
      expect(parsed.startsWith("'")).toBe(true);
      expect(parsed.slice(1)).toBe(s);
    }
  });

  it('generation history', () => {
    const csv = generationHistoryToCsv([sampleStats(0), sampleStats(1)]);
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0][0]).toBe('generation');
    expect(rows[2][rows[0].indexOf('best')]).toBe('3');
    expect(rows[1][rows[0].indexOf('worst')]).toBe('-1000000');
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(resultsToCsv([sampleStats(0)])).toBe(generationHistoryToCsv([sampleStats(0)]));
  });

  it('individuals: objectives, metrics, physical summary, hostile names', () => {
    const g = sampleGenome('=cmd|"/c calc"!A1');
    const ind = { genome: g, result: sampleResult(g.id, 2.5), score: 2.5, rank: 0 };
    const csv = resultsToCsv([ind, { ...ind, score: 1, result: sampleResult(g.id, 1) }]);
    const rows = parseCsv(csv);
    const h = rows[0];
    for (const col of ['genomeId', 'fitness', 'objective.distance', 'normalized.distance', 'metric.speed', 'physical.mass', 'physical.displacementX', 'behavior.7']) expect(h).toContain(col);
    expect(h).toContain('objective.energy,weird"');
    expect(rows[1][h.indexOf('name')]).toBe(`'=cmd|"/c calc"!A1`);
    expect(rows[1][h.indexOf('fitness')]).toBe('2.5');
    expect(rows.every((r) => r.length === h.length)).toBe(true);
    // plain EvalResults also work
    expect(parseCsv(resultsToCsv([sampleResult()]))[0]).toContain('physical.energyUsed');
  });

  it('property: arbitrary values round-trip through a strict parser', async () => {
    const cols = ['c0', 'c1', 'c2', 'c3'];
    const val = fc.oneof(fc.string(), fc.double(), fc.boolean(), fc.constant(null));
    await fc.assert(fc.property(fc.array(fc.tuple(val, val, val, val), { maxLength: 6 }), (data) => {
      const rows = data.map((t) => Object.fromEntries(t.map((v, i) => [cols[i], v])));
      const parsed = parseCsv(rowsToCsv(rows, cols));
      expect(parsed).toHaveLength(rows.length + 1);
      expect(parsed[0]).toEqual(cols);
      data.forEach((t, r) => t.forEach((v, k) => {
        const cell = parsed[r + 1][k];
        if (v === null) expect(cell).toBe('');
        else if (typeof v === 'boolean') expect(cell).toBe(String(v));
        else if (typeof v === 'number') expect(cell).toBe(Number.isFinite(v) ? String(Object.is(v, -0) ? 0 : v) : '');
        else if (/^[=+\-@\t\r]/.test(v)) expect(cell).toBe("'" + v);
        else expect(cell).toBe(v);
      }));
    }), { numRuns: 300 });
  });
});
