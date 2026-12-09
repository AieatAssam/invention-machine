import { memo } from 'react';
import type { ChallengeSpec, Pose, ShapeSpec, Vec2 } from '@/core';

/** Static engineering schematic of a challenge: terrain, objects, regions, build envelope, mounts. */
export const SchematicPreview = memo(function SchematicPreview({ spec, className }: { spec: ChallengeSpec; className?: string }) {
  const cam = spec.visual.camera;
  const b = spec.world.bounds;
  const w = cam ? cam.width : Math.min(40, b.max.x - b.min.x);
  const h = w * (7 / 16);
  const cx = cam ? cam.center.x : (b.min.x + b.max.x) / 2;
  const cy = cam ? cam.center.y : h / 2 - 1;
  const vb = `${cx - w / 2} ${-(cy + h / 2)} ${w} ${h}`;
  const sw = w / 320; // ~1px hairline at card size

  return (
    <svg className={className} viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`Schematic: ${spec.visual.description}`}>
      <g transform="scale(1,-1)">
        <Grid x0={cx - w / 2} x1={cx + w / 2} y0={cy - h / 2} y1={cy + h / 2} sw={sw} />
        {spec.regions.map((r) => (
          <g key={r.id}>{shape(r.shape.type === 'box' ? { type: 'box', width: r.shape.width, height: r.shape.height } : { type: 'circle', radius: r.shape.radius }, r.pose,
            { fill: r.role === 'target' ? 'rgba(70,201,138,.12)' : r.role === 'forbidden' ? 'rgba(239,107,107,.14)' : 'rgba(165,176,186,.05)', stroke: r.role === 'target' ? '#46c98a' : r.role === 'forbidden' ? '#ef6b6b' : '#808c98', strokeWidth: sw, strokeDasharray: `${sw * 5} ${sw * 3}` })}</g>
        ))}
        <rect x={spec.build.envelope.min.x} y={spec.build.envelope.min.y} width={spec.build.envelope.max.x - spec.build.envelope.min.x} height={spec.build.envelope.max.y - spec.build.envelope.min.y}
          fill="rgba(92,200,236,.06)" stroke="#5cc8ec" strokeWidth={sw} strokeDasharray={`${sw * 3} ${sw * 2}`} />
        {spec.terrain.map((t) => <g key={t.id}>{shape(t.shape, t.pose ?? { x: 0, y: 0, angle: 0 }, { fill: open(t.shape) ? 'none' : '#262c33', stroke: '#5b6672', strokeWidth: sw * 1.4 })}</g>)}
        {spec.objects.map((o) => <g key={o.id}>{o.shapes.map((s, i) => <g key={i}>{shape(s, o.pose, { fill: o.body === 'static' ? '#2a3038' : '#38414b', stroke: o.sensor ? '#d77be6' : '#a7b3bf', strokeWidth: sw })}</g>)}</g>)}
        {spec.mounts.map((m) => <circle key={m.id} cx={m.position.x} cy={m.position.y} r={sw * 4} fill="#14171b" stroke="#f3a73b" strokeWidth={sw * 1.4} />)}
      </g>
    </svg>
  );
});

function Grid({ x0, x1, y0, y1, sw }: { x0: number; x1: number; y0: number; y1: number; sw: number }) {
  const lines = [];
  for (let x = Math.ceil(x0); x <= x1; x++) lines.push(<line key={`x${x}`} x1={x} x2={x} y1={y0} y2={y1} />);
  for (let y = Math.ceil(y0); y <= y1; y++) lines.push(<line key={`y${y}`} x1={x0} x2={x1} y1={y} y2={y} />);
  return <g stroke="rgba(140,160,180,.08)" strokeWidth={sw}>{lines}</g>;
}

const open = (s: ShapeSpec) => s.type === 'polyline' || s.type === 'heightfield';

function shape(s: ShapeSpec, pose: Pose, style: React.SVGProps<SVGElement>) {
  const tf = `translate(${pose.x} ${pose.y}) rotate(${(pose.angle * 180) / Math.PI})`;
  const st = style as React.SVGProps<SVGRectElement>;
  switch (s.type) {
    case 'box': {
      const o = s.offset ?? { x: 0, y: 0, angle: 0 };
      return <rect transform={`${tf} translate(${o.x} ${o.y}) rotate(${(o.angle * 180) / Math.PI})`} x={-s.width / 2} y={-s.height / 2} width={s.width} height={s.height} {...st} />;
    }
    case 'circle': return <circle transform={tf} cx={s.offset?.x ?? 0} cy={s.offset?.y ?? 0} r={s.radius} {...(style as React.SVGProps<SVGCircleElement>)} />;
    case 'polygon': return <polygon transform={tf} points={pts(s.vertices)} {...(style as React.SVGProps<SVGPolygonElement>)} />;
    case 'polyline': return <polyline transform={tf} points={pts(s.points)} {...(style as React.SVGProps<SVGPolylineElement>)} fill="none" />;
    case 'heightfield': return <polyline transform={tf} points={pts(s.heights.map((y, i) => ({ x: i * s.spacing, y })))} {...(style as React.SVGProps<SVGPolylineElement>)} fill="none" />;
  }
}
const pts = (v: Vec2[]) => v.map((p) => `${p.x},${p.y}`).join(' ');
