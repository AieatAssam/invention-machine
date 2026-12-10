/**
 * Tiny dependency-free static SVG chart generator for the experiment reports:
 * line charts with ±1 std bands and direct end labels, box plots with all
 * points shown, and horizontal bar charts. Colour-blind-safe categorical
 * palette (validated reference palette, fixed order, never cycled); random
 * search — the experimental control — is always neutral grey.
 */
export const SURFACE = '#ffffff';
const TEXT = '#191919';
const TEXT2 = '#666666';
const GRID = '#e6e6e6';
const AXIS = '#9c9c9c';

export const ALGO_COLORS: Record<string, string> = {
  ga: '#257de0', es: '#f47230', novelty: '#00b894', 'map-elites': '#f2a600', nsga2: '#ee7fac', random: '#6b6b6b',
};
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const f = (x: number) => (Math.round(x * 10) / 10).toString();

function niceTicks(lo: number, hi: number, n = 5): number[] {
  if (!(hi > lo)) { hi = lo + 1; }
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}
const fmtTick = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : Number(v.toPrecision(3)).toString());

interface Frame { w: number; h: number; m: { l: number; r: number; t: number; b: number } }

function header(fr: Frame, title: string, subtitle?: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fr.w} ${fr.h}" width="${fr.w}" height="${fr.h}" font-family="IBM Plex Sans, system-ui, sans-serif" role="img" aria-label="${esc(title)}">
<rect width="${fr.w}" height="${fr.h}" fill="${SURFACE}"/>
<text x="${fr.m.l}" y="20" font-size="14" font-weight="600" fill="${TEXT}">${esc(title)}</text>
${subtitle ? `<text x="${fr.m.l}" y="37" font-size="11" fill="${TEXT2}">${esc(subtitle)}</text>` : ''}`;
}

function axes(fr: Frame, xs: (v: number) => number, ys: (v: number) => number, xt: number[], yt: number[], xLabel: string, yLabel: string, xFmt = fmtTick): string {
  const { w, h, m } = fr;
  let s = '';
  for (const v of yt) s += `<line x1="${m.l}" x2="${w - m.r}" y1="${f(ys(v))}" y2="${f(ys(v))}" stroke="${GRID}"/><text x="${m.l - 6}" y="${f(ys(v) + 4)}" font-size="11" text-anchor="end" fill="${TEXT2}">${fmtTick(v)}</text>`;
  for (const v of xt) s += `<text x="${f(xs(v))}" y="${h - m.b + 16}" font-size="11" text-anchor="middle" fill="${TEXT2}">${xFmt(v)}</text>`;
  s += `<line x1="${m.l}" x2="${w - m.r}" y1="${h - m.b}" y2="${h - m.b}" stroke="${AXIS}"/>`;
  s += `<text x="${(m.l + w - m.r) / 2}" y="${h - 8}" font-size="11" text-anchor="middle" fill="${TEXT2}">${esc(xLabel)}</text>`;
  s += `<text transform="translate(14 ${(m.t + h - m.b) / 2}) rotate(-90)" font-size="11" text-anchor="middle" fill="${TEXT2}">${esc(yLabel)}</text>`;
  return s;
}

/** Spread label y positions so they are at least `gap` px apart (keeps order). */
function declutter(ys: number[], gap: number, lo: number, hi: number): number[] {
  const idx = ys.map((y, i) => [y, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(ys.length);
  let prev = -Infinity;
  for (const [y, i] of idx) { const v = Math.max(y, prev + gap); out[i] = v; prev = v; }
  const over = Math.max(0, prev - hi);
  if (over > 0) for (let i = 0; i < out.length; i++) out[i] -= over;
  return out.map((v) => Math.max(lo, v));
}

export interface LineSeries { name: string; color: string; points: { x: number; y: number; sd?: number }[]; dashed?: boolean }

export function lineChart(o: { title: string; subtitle?: string; xLabel: string; yLabel: string; series: LineSeries[]; width?: number; height?: number; yMin?: number; yMax?: number; bands?: boolean }): string {
  const fr: Frame = { w: o.width ?? 640, h: o.height ?? 360, m: { l: 56, r: 110, t: o.subtitle ? 48 : 32, b: 42 } };
  const all = o.series.flatMap((s) => s.points);
  const band = o.bands !== false;
  const xMin = Math.min(...all.map((p) => p.x)), xMax = Math.max(...all.map((p) => p.x));
  let yLo = o.yMin ?? Math.min(...all.map((p) => p.y - (band ? p.sd ?? 0 : 0)));
  let yHi = o.yMax ?? Math.max(...all.map((p) => p.y + (band ? p.sd ?? 0 : 0)));
  const pad = (yHi - yLo) * 0.05 || 0.05; if (o.yMin === undefined) yLo -= pad; if (o.yMax === undefined) yHi += pad;
  const yt = niceTicks(yLo, yHi); yLo = Math.min(yLo, yt[0]); yHi = Math.max(yHi, yt[yt.length - 1]);
  const xs = (v: number) => fr.m.l + ((v - xMin) / (xMax - xMin || 1)) * (fr.w - fr.m.l - fr.m.r);
  const ys = (v: number) => fr.h - fr.m.b - ((v - yLo) / (yHi - yLo || 1)) * (fr.h - fr.m.t - fr.m.b);
  let s = header(fr, o.title, o.subtitle) + axes(fr, xs, ys, niceTicks(xMin, xMax, 6), yt, o.xLabel, o.yLabel);
  if (band) for (const se of o.series) {
    if (!se.points.some((p) => p.sd)) continue;
    const up = se.points.map((p) => `${f(xs(p.x))},${f(ys(Math.min(yHi, p.y + (p.sd ?? 0))))}`);
    const dn = [...se.points].reverse().map((p) => `${f(xs(p.x))},${f(ys(Math.max(yLo, p.y - (p.sd ?? 0))))}`);
    s += `<polygon points="${[...up, ...dn].join(' ')}" fill="${se.color}" fill-opacity="0.10"/>`;
  }
  for (const se of o.series) {
    s += `<polyline points="${se.points.map((p) => `${f(xs(p.x))},${f(ys(p.y))}`).join(' ')}" fill="none" stroke="${se.color}" stroke-width="2" stroke-linejoin="round"${se.dashed ? ' stroke-dasharray="5 3"' : ''}><title>${esc(se.name)}</title></polyline>`;
  }
  const ends = o.series.map((se) => ys(se.points[se.points.length - 1].y));
  const ly = declutter(ends, 13, fr.m.t, fr.h - fr.m.b);
  o.series.forEach((se, i) => {
    const p = se.points[se.points.length - 1];
    s += `<circle cx="${f(xs(p.x))}" cy="${f(ys(p.y))}" r="3" fill="${se.color}" stroke="${SURFACE}" stroke-width="2"/>`;
    s += `<line x1="${f(xs(p.x) + 4)}" x2="${f(xs(p.x) + 10)}" y1="${f(ys(p.y))}" y2="${f(ly[i])}" stroke="${se.color}"/>`;
    s += `<text x="${f(xs(p.x) + 13)}" y="${f(ly[i] + 4)}" font-size="11" fill="${TEXT}">${esc(se.name)}</text>`;
  });
  return s + '</svg>\n';
}

export interface BoxGroup { name: string; color: string; values: number[] }

const q = (xs: number[], p: number) => { const a = [...xs].sort((x, y) => x - y); const i = (a.length - 1) * p; const lo = Math.floor(i); return a[lo] + (a[Math.ceil(i)] - a[lo]) * (i - lo); };

/** Box plot (median, IQR, whiskers to min/max) with every observation drawn as a dot. */
export function boxPlot(o: { title: string; subtitle?: string; yLabel: string; groups: BoxGroup[]; width?: number; height?: number; refLine?: { y: number; label: string } }): string {
  const fr: Frame = { w: o.width ?? 640, h: o.height ?? 320, m: { l: 56, r: 16, t: o.subtitle ? 48 : 32, b: 42 } };
  const all = o.groups.flatMap((g) => g.values).concat(o.refLine ? [o.refLine.y] : []);
  let lo = Math.min(...all), hi = Math.max(...all);
  const pad = (hi - lo) * 0.06 || 0.05; lo -= pad; hi += pad;
  const yt = niceTicks(lo, hi); lo = Math.min(lo, yt[0]); hi = Math.max(hi, yt[yt.length - 1]);
  const bw = (fr.w - fr.m.l - fr.m.r) / o.groups.length;
  const xs = (i: number) => fr.m.l + bw * (i + 0.5);
  const ys = (v: number) => fr.h - fr.m.b - ((v - lo) / (hi - lo || 1)) * (fr.h - fr.m.t - fr.m.b);
  let s = header(fr, o.title, o.subtitle) + axes(fr, (i) => xs(i), ys, [], yt, '', o.yLabel);
  if (o.refLine) s += `<line x1="${fr.m.l}" x2="${fr.w - fr.m.r}" y1="${f(ys(o.refLine.y))}" y2="${f(ys(o.refLine.y))}" stroke="${TEXT2}" stroke-dasharray="4 3"/><text x="${fr.w - fr.m.r - 4}" y="${f(ys(o.refLine.y) - 4)}" font-size="10" text-anchor="end" fill="${TEXT2}">${esc(o.refLine.label)}</text>`;
  o.groups.forEach((g, i) => {
    const x = xs(i), half = Math.min(28, bw * 0.3);
    if (g.values.length) {
      const [mn, q1, md, q3, mx] = [0, 0.25, 0.5, 0.75, 1].map((p) => q(g.values, p));
      s += `<line x1="${f(x)}" x2="${f(x)}" y1="${f(ys(mn))}" y2="${f(ys(mx))}" stroke="${g.color}" stroke-width="1.5"/>`;
      s += `<rect x="${f(x - half)}" y="${f(ys(q3))}" width="${f(2 * half)}" height="${f(Math.max(1, ys(q1) - ys(q3)))}" fill="${g.color}" fill-opacity="0.18" stroke="${g.color}" stroke-width="1.5" rx="2"/>`;
      s += `<line x1="${f(x - half)}" x2="${f(x + half)}" y1="${f(ys(md))}" y2="${f(ys(md))}" stroke="${g.color}" stroke-width="2.5"/>`;
      g.values.forEach((v, k) => {
        const jx = x + half * 0.8 * (((k * 0.618034) % 1) * 2 - 1);
        s += `<circle cx="${f(jx)}" cy="${f(ys(v))}" r="3" fill="${g.color}" stroke="${SURFACE}" stroke-width="1"><title>${esc(g.name)}: ${v.toFixed(4)}</title></circle>`;
      });
    }
    s += `<text x="${f(x)}" y="${fr.h - fr.m.b + 16}" font-size="11" text-anchor="middle" fill="${TEXT}">${esc(g.name)}</text>`;
  });
  return s + '</svg>\n';
}

/** Horizontal bars; each bar labelled with its value (and an optional note). */
export function barChart(o: { title: string; subtitle?: string; xLabel: string; bars: { name: string; value: number; color: string; note?: string }[]; width?: number; xMax?: number; valueFmt?: (v: number) => string }): string {
  const rowH = 22;
  const fr: Frame = { w: o.width ?? 700, h: (o.subtitle ? 60 : 44) + o.bars.length * rowH + 40, m: { l: 170, r: 190, t: o.subtitle ? 50 : 36, b: 40 } };
  const xMax = o.xMax ?? Math.max(...o.bars.map((b) => b.value), 1e-9);
  const xs = (v: number) => fr.m.l + (v / xMax) * (fr.w - fr.m.l - fr.m.r);
  const fmt = o.valueFmt ?? ((v: number) => v.toFixed(3));
  let s = header(fr, o.title, o.subtitle);
  for (const t of niceTicks(0, xMax, 5)) if (t <= xMax + 1e-9) s += `<line x1="${f(xs(t))}" x2="${f(xs(t))}" y1="${fr.m.t}" y2="${fr.h - fr.m.b}" stroke="${GRID}"/><text x="${f(xs(t))}" y="${fr.h - fr.m.b + 14}" font-size="11" text-anchor="middle" fill="${TEXT2}">${fmtTick(t)}</text>`;
  o.bars.forEach((b, i) => {
    const y = fr.m.t + i * rowH;
    s += `<text x="${fr.m.l - 6}" y="${y + 15}" font-size="11" text-anchor="end" fill="${TEXT}">${esc(b.name)}</text>`;
    s += `<rect x="${fr.m.l}" y="${y + 4}" width="${f(Math.max(1, xs(b.value) - fr.m.l))}" height="${rowH - 8}" rx="2" fill="${b.color}"/>`;
    s += `<text x="${f(xs(b.value) + 4)}" y="${y + 15}" font-size="11" fill="${TEXT2}">${esc(fmt(b.value) + (b.note ? `  ${b.note}` : ''))}</text>`;
  });
  s += `<text x="${(fr.m.l + fr.w - fr.m.r) / 2}" y="${fr.h - 8}" font-size="11" text-anchor="middle" fill="${TEXT2}">${esc(o.xLabel)}</text>`;
  return s + '</svg>\n';
}
