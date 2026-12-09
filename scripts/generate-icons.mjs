#!/usr/bin/env node
// Generates the app icon set into public/ — no image libraries required.
//
//   public/icon.svg               vector master (rounded tile, transparent corners)
//   public/icon-192.png           purpose "any"
//   public/icon-512.png           purpose "any"
//   public/icon-maskable-512.png  purpose "maskable" (full-bleed, art inside 80% safe zone)
//   public/apple-touch-icon.png   180×180, opaque, square (iOS rounds it itself)
//
// The geometry is computed (gear teeth, four-bar linkage closure) so the icon is
// an honest mechanism, not clip-art. PNGs are rasterised by the preinstalled
// Playwright Chromium (`playwright` package). Run: `npm run icons`.
// Never run `playwright install` locally (see CLAUDE.md).
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public');
mkdirSync(out, { recursive: true });

// Lab palette
const C = {
  bg: '#0b0f14', // graphite
  grid: '#141c25',
  gridMajor: '#1b2631',
  steel: '#7f93a6',
  steelFill: '#16202a',
  cyan: '#22d3ee',
  cyanDim: '#0e7490',
};

const f = (n) => Number(n.toFixed(2));
const pt = (x, y) => `${f(x)} ${f(y)}`;

/** Spur gear outline: trapezoidal teeth on a pitch circle (SVG y-down coordinates). */
function gearPath(cx, cy, { teeth, rootR, tipR, phase = 0 }) {
  const step = (Math.PI * 2) / teeth;
  // Tooth occupies ~46% of the pitch at the root, ~26% at the tip (flank taper).
  const rootHalf = step * 0.25;
  const tipHalf = step * 0.13;
  let d = '';
  for (let i = 0; i < teeth; i++) {
    const a = phase + i * step;
    const p = [
      [rootR, a - step / 2 + 0.0001],
      [rootR, a - rootHalf],
      [tipR, a - tipHalf],
      [tipR, a + tipHalf],
      [rootR, a + rootHalf],
    ];
    p.forEach(([r, t], k) => {
      const x = cx + r * Math.cos(t);
      const y = cy + r * Math.sin(t);
      if (i === 0 && k === 0) d += `M${pt(x, y)}`;
      else if (k === 3) d += `A${f(tipR)} ${f(tipR)} 0 0 1 ${pt(x, y)}`;
      else if (k === 0) d += `A${f(rootR)} ${f(rootR)} 0 0 1 ${pt(x, y)}`;
      else d += `L${pt(x, y)}`;
    });
  }
  // close along the root circle back to the start
  const a0 = phase - step / 2 + 0.0001;
  d += `A${f(rootR)} ${f(rootR)} 0 0 1 ${pt(cx + rootR * Math.cos(a0), cy + rootR * Math.sin(a0))}Z`;
  return d;
}

/** Circle-circle intersection (upper/lower branch) for linkage closure. */
function intersect(p0, r0, p1, r1, branch = 1) {
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const d = Math.hypot(dx, dy);
  const a = (r0 * r0 - r1 * r1 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r0 * r0 - a * a));
  const mx = p0[0] + (a * dx) / d;
  const my = p0[1] + (a * dy) / d;
  return [mx + (branch * h * -dy) / d, my + (branch * h * dx) / d];
}

/** Mechanism art in a 512×512 frame. */
function art() {
  // Ground pivots and link lengths of a Grashof crank-rocker four-bar.
  const O2 = [206, 284]; // crank pivot = gear centre
  const O4 = [402, 320]; // rocker ground pivot
  const crank = 72;
  const coupler = 196;
  const rocker = 150;
  const theta = (-58 * Math.PI) / 180;
  const A = [O2[0] + crank * Math.cos(theta), O2[1] + crank * Math.sin(theta)];
  const B = intersect(A, coupler, O4, rocker, -1);
  // Coupler point P (rigidly attached to AB, offset perpendicular) and its traced path.
  const couplerPoint = (Ax, Ay, Bx, By) => {
    const ux = (Bx - Ax) / coupler;
    const uy = (By - Ay) / coupler;
    return [Ax + ux * 110 + uy * 58, Ay + uy * 110 - ux * 58];
  };
  const P = couplerPoint(A[0], A[1], B[0], B[1]);
  const trace = [];
  for (let k = 0; k <= 96; k++) {
    const t = (k / 96) * Math.PI * 2;
    const a = [O2[0] + crank * Math.cos(t), O2[1] + crank * Math.sin(t)];
    const b = intersect(a, coupler, O4, rocker, -1);
    trace.push(couplerPoint(a[0], a[1], b[0], b[1]));
  }
  const traceD = trace.map((p, i) => `${i ? 'L' : 'M'}${pt(p[0], p[1])}`).join('') + 'Z';

  const grid = [];
  for (let g = 32; g < 512; g += 32) {
    const col = g % 128 === 0 ? C.gridMajor : C.grid;
    grid.push(`<path d="M${g} 0V512M0 ${g}H512" stroke="${col}" stroke-width="2"/>`);
  }
  const gear = gearPath(O2[0], O2[1], { teeth: 14, rootR: 100, tipR: 124, phase: 0.11 });
  const ground = (x, y) =>
    `<path d="M${pt(x - 26, y + 34)}L${pt(x, y)}L${pt(x + 26, y + 34)}Z" fill="${C.steelFill}" stroke="${C.steel}" stroke-width="6" stroke-linejoin="round"/>` +
    `<path d="M${pt(x - 38, y + 34)}H${f(x + 38)}" stroke="${C.steel}" stroke-width="6" stroke-linecap="round"/>`;
  const pivot = (p, r = 15) =>
    `<circle cx="${f(p[0])}" cy="${f(p[1])}" r="${r}" fill="${C.bg}" stroke="${C.cyan}" stroke-width="7"/>`;
  const link = (p, q, w = 20) =>
    `<path d="M${pt(p[0], p[1])}L${pt(q[0], q[1])}" stroke="${C.cyan}" stroke-width="${w}" stroke-linecap="round"/>`;

  return {
    grid: grid.join(''),
    body: [
      `<path d="${traceD}" fill="none" stroke="${C.cyanDim}" stroke-width="5" stroke-dasharray="3 11" stroke-linecap="round"/>`,
      `<path d="${gear}" fill="${C.steelFill}" stroke="${C.steel}" stroke-width="7" stroke-linejoin="round"/>`,
      `<circle cx="${O2[0]}" cy="${O2[1]}" r="62" fill="none" stroke="${C.steel}" stroke-width="4" stroke-opacity=".5"/>`,
      ground(O4[0], O4[1] + 2),
      link(O2, A, 22),
      // coupler drawn as a rigid triangle A-B-P
      `<path d="M${pt(A[0], A[1])}L${pt(B[0], B[1])}L${pt(P[0], P[1])}Z" fill="${C.cyan}" fill-opacity=".14" stroke="${C.cyan}" stroke-width="12" stroke-linejoin="round"/>`,
      link(B, O4, 20),
      pivot(O2, 18),
      pivot(A),
      pivot(B),
      pivot(O4),
      `<circle cx="${f(P[0])}" cy="${f(P[1])}" r="11" fill="${C.cyan}"/>`,
    ].join(''),
  };
}

function svg({ rounded, safeScale = 1 }) {
  const { grid, body } = art();
  const s = safeScale;
  const tr = s === 1 ? '' : ` transform="translate(${f(256 - 256 * s)} ${f(256 - 256 * s)}) scale(${s})"`;
  const clip = rounded
    ? `<clipPath id="t"><rect width="512" height="512" rx="112"/></clipPath>`
    : `<clipPath id="t"><rect width="512" height="512"/></clipPath>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">` +
    `<title>Invention Machine</title><defs>${clip}</defs>` +
    `<g clip-path="url(#t)"><rect width="512" height="512" fill="${C.bg}"/>${grid}` +
    `<g${tr}>${body}</g></g></svg>\n`
  );
}

const master = svg({ rounded: true, safeScale: 0.92 });
const maskable = svg({ rounded: false, safeScale: 0.74 });
const opaque = svg({ rounded: false, safeScale: 0.86 });
writeFileSync(join(out, 'icon.svg'), master);
console.log('wrote public/icon.svg');

const { chromium } = await import('playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const raster = async (markup, size, file) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:transparent">` +
        markup.replace('width="512" height="512"', `width="${size}" height="${size}"`) +
        `</body></html>`,
    );
    await page.screenshot({ path: join(out, file), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    console.log(`wrote public/${file}`);
  };
  await raster(master, 192, 'icon-192.png');
  await raster(master, 512, 'icon-512.png');
  await raster(maskable, 512, 'icon-maskable-512.png');
  await raster(opaque, 180, 'apple-touch-icon.png');
} finally {
  await browser.close();
}
