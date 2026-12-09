import { DISQUALIFIED_FITNESS } from '@/core';

export const isDisqualified = (f: number) => f <= DISQUALIFIED_FITNESS / 2;

export function fmtFit(f: number | null | undefined): string {
  if (f === null || f === undefined || !Number.isFinite(f)) return '—';
  if (isDisqualified(f)) return 'DQ';
  return f.toFixed(Math.abs(f) >= 100 ? 1 : 3);
}

/** Compact number with SI suffix: 1234 → "1.23k". */
export function fmtSi(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toPrecision(digits) + 'G';
  if (a >= 1e6) return (v / 1e6).toPrecision(digits) + 'M';
  if (a >= 1e4) return (v / 1e3).toPrecision(digits) + 'k';
  if (a >= 100) return v.toFixed(0);
  if (a >= 1) return v.toFixed(2);
  if (a === 0) return '0';
  return v.toPrecision(2);
}

export function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${Math.round(v * 100)}%`;
}

export function fmtTime(s: number): string {
  return s.toFixed(2).padStart(5, '0') + ' s';
}

export function shortId(id: string): string {
  return id.length > 10 ? id.slice(-8) : id;
}

export const SPECIES_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
/** Species colour; species beyond 8 fold into neutral grey (never generate new hues). */
export function speciesColor(s: number | undefined): string {
  if (s === undefined || s < 0) return '#7a8693';
  return s < SPECIES_COLORS.length ? SPECIES_COLORS[s] : '#7a8693';
}
