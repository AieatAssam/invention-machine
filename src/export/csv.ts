/**
 * CSV export (RFC 4180: CRLF line breaks, fields with , " CR LF quoted, quotes doubled)
 * with spreadsheet formula-injection hardening: any STRING cell beginning with
 * = + - @ TAB or CR is prefixed with a single quote. Numbers are written as numbers;
 * non-finite numbers become empty cells.
 */
import type { EvalResult, GenerationStats, Individual } from '../core';

export type CsvCell = string | number | boolean | null | undefined;
export type CsvRow = Record<string, CsvCell>;

export function csvCell(v: CsvCell): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '';
    return Object.is(v, -0) ? '0' : String(v);
  }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/**
 * Generic table: `columns` default to the union of row keys in first-seen order.
 * Returns RFC 4180 text with a header row and trailing CRLF.
 */
export function rowsToCsv(rows: readonly CsvRow[], columns?: readonly string[]): string {
  const cols: string[] = columns ? [...columns] : [];
  if (!columns) {
    const seen = new Set<string>();
    for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); cols.push(k); }
  }
  const lines = [cols.map(csvCell).join(',')];
  for (const r of rows) lines.push(cols.map((c) => csvCell(Object.prototype.hasOwnProperty.call(r, c) ? r[c] : undefined)).join(','));
  return lines.join('\r\n') + '\r\n';
}

const STAT_COLUMNS: readonly (keyof GenerationStats)[] = [
  'generation', 'evaluations', 'best', 'mean', 'median', 'worst', 'std', 'bestEver', 'validFraction', 'successFraction',
  'genotypicDiversity', 'behavioralDiversity', 'speciesCount', 'archiveSize', 'coverage', 'mutationStrength', 'stagnation', 'meanParts', 'meanJoints',
];

/** One row per generation. */
export function generationHistoryToCsv(history: readonly GenerationStats[]): string {
  return rowsToCsv(history.map((s) => {
    const row: CsvRow = {};
    for (const k of STAT_COLUMNS) row[k] = num(s[k]);
    return row;
  }), STAT_COLUMNS as readonly string[]);
}

function num(v: unknown): CsvCell { return typeof v === 'number' ? v : typeof v === 'boolean' ? v : v == null ? '' : String(v); }

function isIndividual(x: unknown): x is Individual {
  return !!x && typeof x === 'object' && 'genome' in x && 'result' in x;
}

/** Flatten one evaluation result (optionally wrapped in an Individual) into a CSV row. */
export function resultRow(x: EvalResult | Individual, extra: CsvRow = {}): CsvRow {
  const ind = isIndividual(x) ? x : null;
  const r: EvalResult = ind ? ind.result : (x as EvalResult);
  const row: CsvRow = { ...extra };
  if (ind) {
    row.genomeId = ind.genome?.id;
    row.name = ind.genome?.name ?? '';
    row.generation = ind.genome?.lineage?.generation;
    row.operator = ind.genome?.lineage?.operator;
    row.score = ind.score;
    row.novelty = ind.novelty;
    row.rank = ind.rank;
    row.crowding = ind.crowding;
    row.species = ind.species;
    row.island = ind.island;
  } else {
    row.genomeId = r?.genomeId;
  }
  if (!r) return row;
  row.challengeId = r.challengeId;
  row.valid = r.valid;
  row.success = r.score?.success;
  row.fitness = r.fitness;
  row.fitnessWorst = r.fitnessWorst;
  row.disqualified = r.score?.disqualified ? r.score.disqualified.id : '';
  row.integrity = Array.isArray(r.integrity) ? r.integrity.join(' ') : '';
  for (const [prefix, rec] of [['objective', r.score?.objectives], ['normalized', r.score?.normalized], ['metric', r.score?.metrics], ['penalty', r.score?.penalties]] as const) {
    if (rec && typeof rec === 'object') for (const k of Object.keys(rec)) row[`${prefix}.${k}`] = num(rec[k]);
  }
  const p = r.physical;
  if (p) {
    for (const k of ['mass', 'partCount', 'jointCount', 'motorCount', 'complexity', 'energyUsed', 'workDone', 'peakPower', 'maxSpeed', 'maxPenetration', 'peakJointForce', 'efficiency', 'brokenJoints'] as const) {
      row[`physical.${k}`] = num(p[k]);
    }
    row['physical.displacementX'] = num(p.displacement?.x);
    row['physical.displacementY'] = num(p.displacement?.y);
  }
  if (Array.isArray(r.behavior)) r.behavior.forEach((b, i) => { row[`behavior.${i}`] = num(b); });
  row.simSteps = r.simSteps;
  row.simTime = r.simTime;
  row.wallMs = r.wallMs;
  return row;
}

/**
 * Evaluation results / individuals / generation history → CSV.
 * Detects the row type: GenerationStats rows → per-generation stats; Individuals or
 * EvalResults → one row per individual with objectives, metrics and physical summary;
 * anything else is treated as flat records.
 */
export function resultsToCsv(rows: readonly (EvalResult | Individual | GenerationStats | CsvRow)[]): string {
  if (!rows.length) return rowsToCsv([]);
  const first = rows[0] as Record<string, unknown>;
  if (first && typeof first === 'object' && 'generation' in first && 'bestEver' in first && 'validFraction' in first) {
    return generationHistoryToCsv(rows as GenerationStats[]);
  }
  if (first && typeof first === 'object' && (isIndividual(first) || ('score' in first && 'physical' in first))) {
    return rowsToCsv((rows as (EvalResult | Individual)[]).map((r) => resultRow(r)));
  }
  return rowsToCsv(rows as CsvRow[]);
}
