/**
 * Instrument palette. Graphite environment, anodised metals, and a small set
 * of semantic accents:
 *   cyan = measurement · amber = actuators/energy · magenta = sensors
 *   green = targets · red = forbidden/failure · lavender = idealised elements
 */
import type { Finish } from './geometry/outline';

export const ACCENT = {
  cyan: '#3fd2ff',
  amber: '#ffaa33',
  magenta: '#ff4fd8',
  green: '#3ee68a',
  red: '#ff4b4b',
  idealised: '#b8c4ff',
  white: '#e8eef4',
} as const;

export const ENV = {
  background: '#0a0d10',
  backgroundTop: '#141a20',
  gridMinor: '#141b21',
  gridMajor: '#202b34',
  gridAxis: '#33434f',
  tickText: '#7c8e9c',
  edge: '#cfe3f2',
  terrainEdge: '#5d7182',
} as const;

export interface FinishStyle { color: string; metalness: number; roughness: number; edge: number; /** 2D fill */ fill: string; stroke: string }

export const FINISH: Record<Finish, FinishStyle> = {
  frame:  { color: '#4a5560', metalness: 0.7,  roughness: 0.5,  edge: 0.55, fill: '#3a444e', stroke: '#9fb2c2' },
  link:   { color: '#8794a1', metalness: 0.75, roughness: 0.42, edge: 0.45, fill: '#5d6b78', stroke: '#d5e0ea' },
  hub:    { color: '#7d8994', metalness: 0.6,  roughness: 0.48, edge: 0.4,  fill: '#6d7a86', stroke: '#dfe7ee' },
  rubber: { color: '#16191c', metalness: 0.0,  roughness: 0.9,  edge: 0.35, fill: '#16191c', stroke: '#6b7883' },
  steel:  { color: '#9aa4ad', metalness: 0.9,  roughness: 0.32, edge: 0.5,  fill: '#505a63', stroke: '#c7d1da' },
  gear:   { color: '#6b8397', metalness: 0.75, roughness: 0.42, edge: 0.5,  fill: '#44525f', stroke: '#b9cadb' },
  cam:    { color: '#98a3ad', metalness: 0.8,  roughness: 0.4,  edge: 0.45, fill: '#5f6c78', stroke: '#d7e1ea' },
  weight: { color: '#2f353b', metalness: 0.6,  roughness: 0.55, edge: 0.55, fill: '#2b3137', stroke: '#8a98a5' },
  poly:   { color: '#71808e', metalness: 0.7,  roughness: 0.45, edge: 0.5,  fill: '#4b5865', stroke: '#c0ceda' },
  object: { color: '#cfc8b8', metalness: 0.0,  roughness: 0.7,  edge: 0.35, fill: '#5a5850', stroke: '#e9e3d4' },
  terrain:{ color: '#1a1f24', metalness: 0.0,  roughness: 0.95, edge: 0.0,  fill: '#161b20', stroke: '#5d7182' },
  terrainEdge: { color: '#2b343c', metalness: 0.2, roughness: 0.8, edge: 0.0, fill: '#2b343c', stroke: '#5d7182' },
};

export const REGION_COLOR: Record<string, string> = {
  start: '#7fa3bf',
  target: ACCENT.green,
  forbidden: ACCENT.red,
  checkpoint: '#9be35a',
  info: '#8a9bab',
};

/** Sequential ramp for heat maps: graphite-blue → cyan → white → amber → red. */
const RAMP: [number, number, number][] = [
  [0.25, 0.32, 0.4], [0.15, 0.62, 0.85], [0.75, 0.9, 0.95], [1.0, 0.67, 0.2], [1.0, 0.29, 0.29],
];
export function heatColor(t: number, out: { r: number; g: number; b: number }): void {
  const x = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  const f = x - i;
  const a = RAMP[i], b = RAMP[i + 1];
  out.r = a[0] + (b[0] - a[0]) * f;
  out.g = a[1] + (b[1] - a[1]) * f;
  out.b = a[2] + (b[2] - a[2]) * f;
}

/** Log scale used by every force glyph: 0 at F=0, ~1 at F=ref·(10-1). */
export function logScale(f: number, ref: number): number {
  return Math.log10(1 + Math.abs(f) / Math.max(ref, 1e-9));
}

export const FONT_MONO = '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace';
