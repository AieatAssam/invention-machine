// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { genomeToSvg } from './svg';
import { genomeArb, sampleGenome } from './testFixtures';
import { escapeXml } from './util';

function parse(svg: string): Document {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const err = doc.getElementsByTagName('parsererror');
  if (err.length) throw new Error('XML parse error: ' + err[0].textContent);
  return doc;
}

describe('SVG diagram', () => {
  it('produces a well-formed engineering drawing with all sections', () => {
    const g = sampleGenome();
    const svg = genomeToSvg(g, { date: '2026-12-09', mounts: { m1: { x: 1.2, y: 1.6 } } });
    const doc = parse(svg);
    const root = doc.documentElement;
    expect(root.tagName).toBe('svg');
    for (const id of ['parts', 'centre-marks', 'joints', 'gear-couplings', 'sensors', 'dimensions', 'scale-bar', 'legend', 'title-block']) {
      expect(doc.getElementById(id), id).not.toBeNull();
    }
    expect(root.querySelectorAll('[data-part-id]').length).toBe(g.parts.length);
    expect(root.querySelectorAll('.joint').length).toBe(g.joints.length);
    expect(root.querySelectorAll('.joint.revolute').length).toBe(5);
    expect(root.querySelectorAll('.joint.prismatic').length).toBe(1);
    expect(root.querySelectorAll('.joint.weld').length).toBe(1);
    expect(root.querySelectorAll('.joint.spring polyline').length).toBe(1);
    expect(root.querySelectorAll('.joint.rope').length).toBe(1);
    expect(root.querySelectorAll('.joint.link').length).toBe(1);
    expect(root.querySelectorAll('.motor').length).toBe(2);
    expect(root.querySelectorAll('.sensor').length).toBe(g.sensors.length);
    expect(root.querySelectorAll('.sensor-ray').length).toBe(1);
    expect(root.querySelectorAll('.pitch-circle').length).toBe(2);
    expect(root.querySelectorAll('.mount').length).toBe(1);
    expect(root.querySelectorAll('.dimension').length).toBeGreaterThan(4);
    const tb = doc.getElementById('title-block')!.textContent!;
    expect(tb).toContain(g.name);
    expect(tb).toContain(g.id);
    expect(tb).toContain('kg');
    expect(tb).toContain('9 parts');
    expect(tb).toContain('10 joints');
    expect(tb).toContain('2026-12-09');
    expect(tb).toContain('NOT a validated');
    expect(svg).toContain('i = -1 (reversing)');
    const legend = doc.getElementById('legend')!.textContent!;
    expect(legend).toContain('IDEALISED');
    expect(legend).toContain('PHYSICAL');
  });

  it('light and dark variants differ in palette', () => {
    const g = sampleGenome();
    const light = genomeToSvg(g, { date: 'x' }), dark = genomeToSvg(g, { theme: 'dark', date: 'x' });
    parse(dark);
    expect(light).toContain('fill="#ffffff"');
    expect(dark).toContain('fill="#12161c"');
    expect(dark).toContain('data-theme="dark"');
  });

  it('escapes hostile strings everywhere', () => {
    const g = sampleGenome('<script>alert(1)</script>&"\'\u0001]]>');
    g.parts[0].id = '"><script>x</script>';
    g.joints.forEach((j) => { if ('part' in j.a && j.a.part === 'chassis') j.a = { part: g.parts[0].id }; if ('part' in j.b && j.b.part === 'chassis') j.b = { part: g.parts[0].id }; });
    g.sensors = g.sensors.map((s) => ('part' in s && s.part === 'chassis' ? { ...s, part: g.parts[0].id } : s));
    const svg = genomeToSvg(g, { date: '<b>' });
    const doc = parse(svg);
    expect(doc.getElementsByTagName('script').length).toBe(0);
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('<b>');
    expect(doc.querySelector('[data-part-id]')!.getAttribute('data-part-id')).toBe('"><script>x</script>');
  });

  it('escapeXml handles specials and illegal characters', () => {
    expect(escapeXml('a<b>&"\'')).toBe('a&lt;b&gt;&amp;&quot;&#39;');
    expect(escapeXml('x\u0000\u0008y\ud800z😀')).toBe('xyz😀');
  });

  it('handles an empty genome', () => {
    const g = { ...sampleGenome(), parts: [], joints: [], gears: [], sensors: [], controllers: [] };
    parse(genomeToSvg(g));
  });

  it('property: random genomes give well-formed SVG', async () => {
    await fc.assert(fc.property(genomeArb, fc.boolean(), (g, dark) => {
      const svg = genomeToSvg(g, { theme: dark ? 'dark' : 'light', date: '2026-01-01' });
      const doc = parse(svg);
      expect(doc.getElementsByTagName('script').length).toBe(0);
      expect(svg).not.toMatch(/NaN|Infinity|undefined/);
      expect(doc.getElementById('title-block')!.textContent).toContain(`${g.parts.length} parts`);
    }), { numRuns: 60 });
  });
});
