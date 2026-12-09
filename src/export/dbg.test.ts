import { it } from 'vitest';
import { triangulate, convexHull, circlePoints, signedArea, profileArea } from './geometry';
it('dbg', () => {
  const outer = convexHull([{"x":-5.470024205293828e-266,"y":0.9618516776608597},{"x":0,"y":0},{"x":-0.08820849265072031,"y":0}]);
  const cx = outer.reduce((s, p) => s + p.x, 0) / outer.length, cy = outer.reduce((s, p) => s + p.y, 0) / outer.length;
  const holes: any[] = []; const centres: any[] = [];
  for (const h of [{"u":0,"v":0,"r":0.01},{"u":0,"v":-0.14624565829984157,"r":0.01}]) {
          const c = { x: cx + h.u * 0.5, y: cy + h.v * 0.5, r: h.r };
          let inside = Infinity;
          for (let i = 0; i < outer.length; i++) {
            const a = outer[i], b = outer[(i + 1) % outer.length];
            const l = Math.hypot(b.x - a.x, b.y - a.y);
            inside = Math.min(inside, ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / l);
          }
          console.log('inside', inside);
          if (inside < c.r * 1.2 + 1e-3) continue;
          if (centres.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < q.r + c.r + 1e-3)) continue;
          centres.push(c);
          holes.push(circlePoints(c.x, c.y, c.r, 6).reverse());
  }
  console.log(JSON.stringify(holes));
  const t = triangulate(outer, holes);
  const pts = [...outer, ...holes.flat()];
  let a = 0; for (let i = 0; i < t.length; i += 3) { const p = pts[t[i]], q = pts[t[i+1]], r = pts[t[i+2]]; const c=((q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x))/2; a += c; console.log(t[i],t[i+1],t[i+2],c); }
  console.log(a, profileArea(outer, holes), t.length/3, pts.length);
});
