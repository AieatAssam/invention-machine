import { useEffect, useMemo, useState } from 'react';
import { DOCS, MAX_DOC_BYTES, docPath } from '../docs/catalog';
import { renderMarkdown, type LinkResolver } from '../docs/markdown';
import { DEFAULT_EVOLUTION_CONFIG } from '@/core';
import { ALGORITHMS } from '../lab/algorithms';
import { href, useRoute } from '../router';

/** The Lab's default algorithm, as named in the Getting started list (rendered from the defaults, L1). */
const DEFAULT_ALG_TEXT = (() => {
  const a = ALGORITHMS.find((x) => x.id === DEFAULT_EVOLUTION_CONFIG.algorithm);
  return DEFAULT_EVOLUTION_CONFIG.algorithm === 'ga' ? 'a genetic algorithm' : `${a?.name ?? DEFAULT_EVOLUTION_CONFIG.algorithm}`;
})();

export { DOCS };

const BY_FILE = new Map(DOCS.map((d) => [d.file.toLowerCase(), d.slug]));

/**
 * Fetch a document shipped as a static asset (`docs/<FILE>.md`, copied there by the build).
 * The URL is relative to the page, so it works under any sub-path; the service worker
 * precaches the files, so the docs work offline too.
 */
async function loadDoc(file: string, signal: AbortSignal): Promise<string> {
  const url = new URL(docPath({ file }), document.baseURI);
  const res = await fetch(url, { signal, credentials: 'same-origin' });
  if (!res.ok) throw new Error(res.status === 404 ? 'This document is not part of this build.' : `Could not load the document (HTTP ${res.status}).`);
  const text = await res.text();
  if (text.length > MAX_DOC_BYTES) throw new Error('This document is too large to display.');
  return text;
}

function docLinks(current: string): LinkResolver {
  return (raw) => {
    if (/^https?:\/\//i.test(raw)) return { href: raw, external: true };
    if (raw.startsWith('#')) return { href: href('docs', [current], { h: raw.slice(1) }), external: false };
    const m = /^(?:\.{0,2}\/)*(?:docs\/)?([\w-]+\.md)(?:#([\w-]+))?$/i.exec(raw);
    const slug = m ? BY_FILE.get(m[1].toLowerCase()) : undefined;
    if (slug) return { href: href('docs', [slug], m![2] ? { h: m![2] } : undefined), external: false };
    return null; // source files and anything else: shown as plain text
  };
}

function DocPage({ slug, anchor }: { slug: string; anchor: string | null }) {
  const doc = DOCS.find((d) => d.slug === slug);
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setText(null); setErr(null);
    if (!doc) { setErr('This document is not part of this build.'); return; }
    const ctl = new AbortController();
    loadDoc(doc.file, ctl.signal)
      .then((t) => { if (!ctl.signal.aborted) setText(t); })
      .catch((e) => { if (!ctl.signal.aborted) setErr(e instanceof Error ? e.message : String(e)); });
    return () => ctl.abort();
  }, [doc]);
  const md = useMemo(() => (text ? renderMarkdown(text, docLinks(slug)) : null), [text, slug]);
  useEffect(() => {
    if (!md) return;
    const el = anchor ? document.getElementById(anchor) : null;
    if (el) el.scrollIntoView({ block: 'start' }); else document.querySelector('main')?.scrollTo?.(0, 0);
  }, [md, anchor]);
  return (
    <div className="page">
      <header className="page__head">
        <div>
          <a className="faint" href={href('docs')} style={{ fontSize: 'var(--fs-sm)' }}>← All docs</a>
          <h1 className="page__title">{doc?.title ?? 'Not found'}</h1>
        </div>
      </header>
      <div className="page__body docs-layout">
        {md && md.headings.filter((h) => h.level === 2).length > 2 && (
          <nav className="docs-toc" aria-label="On this page">
            <strong>On this page</strong>
            <ol>{md.headings.filter((h) => h.level === 2).map((h) => <li key={h.id}><a href={href('docs', [slug], { h: h.id })}>{h.text}</a></li>)}</ol>
          </nav>
        )}
        <article className="prose md">
          {err ? <p className="muted">{err}</p> : md ? md.nodes : <div className="loader-line" />}
        </article>
      </div>
    </div>
  );
}

export function DocsScreen() {
  const route = useRoute();
  const slug = route.name === 'docs' ? route.params[0] : undefined;
  if (slug) return <DocPage slug={slug} anchor={route.query.get('h')} />;
  return (
    <div className="page">
      <header className="page__head">
        <div>
          <h1 className="page__title">About the lab</h1>
          <p className="page__sub">How Invention Machine simulates, scores and evolves mechanisms — and where the physics is simplified.</p>
        </div>
      </header>
      <div className="page__body prose">
        <section className="docs-start" aria-labelledby="docs-start-h">
          <h2 id="docs-start-h">Getting started</h2>
          <ol>
            <li><strong>Pick a challenge.</strong> Open the <a href={href('lab')}>Lab</a> — the landing shows featured challenges by category, or <a href={href('challenges')}>browse all of them</a>.</li>
            <li><strong>Press Start.</strong> Defaults are sensible: {DEFAULT_ALG_TEXT} with a population of {DEFAULT_EVOLUTION_CONFIG.populationSize}. Change the algorithm or population in the Setup tab.</li>
            <li><strong>Watch.</strong> The best machine of each generation plays in the viewport (Follow keeps it centred; Fit scene shows the whole world). The Candidate tab explains its score: what each objective contributes, what limits it and how it compares with the population.</li>
            <li><strong>Keep what you like.</strong> Save designs to the <a href={href('gallery')}>Gallery</a>, branch a run to try another idea from the same point, or edit a design by hand in the <a href={href('workshop')}>Workshop</a>.</li>
          </ol>
          <div className="notice notice--info" style={{ margin: '8px 0 0' }}><span>Simulation ≠ validated engineering design. Evolved machines work in a simplified planar model; read <a href={href('docs', ['physics'])}>Physics and its limits</a> before trusting one.</span></div>
        </section>
        <h2>Documentation</h2>
        <ul className="docs-index">
          {DOCS.map((d) => <li key={d.slug}><a href={href('docs', [d.slug])}><strong>{d.title}</strong></a><span className="muted"> — {d.blurb}</span></li>)}
        </ul>
        <h2>What happens when you press Start</h2>
        <ol>
          <li>A population of random machines is built from beams, plates, wheels, gears, cams, weights and joints, inside the challenge’s build area.</li>
          <li>Each machine is simulated in a background worker for the challenge’s duration. The challenge’s objectives turn what happened into a fitness score.</li>
          <li>The chosen algorithm keeps, recombines and mutates the better designs — including adding and removing parts — to form the next generation.</li>
          <li>The best design is shown in the viewport. Everything runs in your browser; nothing is uploaded.</li>
        </ol>
        <h2>Physics and its limits</h2>
        <p>Mechanisms are simulated in the plane (2D rigid bodies with contact and friction, metres and seconds) and drawn as extruded parts. Parts on different layers can pass over each other like a real linkage built on offset planes.</p>
        <p>Components are marked <strong>physical</strong> or <strong>idealised</strong> in the Inspector:</p>
        <ul>
          <li><strong>Physical</strong>: beams, plates, wheels, cams, weights and polygons; hinges, sliders and welds; contacts; motors with torque and speed limits.</li>
          <li><strong>Idealised</strong>: gear meshing (a velocity coupling, not tooth contact), springs and rods (massless), torsion springs, sensors (noise-free) and controllers.</li>
        </ul>
        <p>An integrity monitor rejects runs that gain energy from nowhere, explode numerically, sink through each other or teleport, so evolution cannot win by exploiting the solver.</p>
        <h2>Search strategies</h2>
        <dl>
          {ALGORITHMS.map((a) => <div key={a.id} style={{ marginBottom: 8 }}><dt><strong>{a.name}</strong></dt><dd style={{ margin: 0 }} className="muted">{a.desc}</dd></div>)}
        </dl>
        <h2>Reading the Lab</h2>
        <ul>
          <li><strong>Fitness chart</strong>: best-ever (bold), this generation’s best, the median, and a band of mean ± one standard deviation.</li>
          <li><strong>Diversity</strong>: how different designs are (genotypic), how differently they behave (behavioural), and how many species coexist.</li>
          <li><strong>Lineage</strong>: the ancestors of the featured design, with the operator that produced each one. Dashed magenta links are second parents from crossover.</li>
          <li><strong>Colours</strong>: cyan measures, amber is energy and actuators, green succeeds, red fails, magenta marks sensors and idealised parts. Population tiles are coloured by species.</li>
        </ul>
        <h2>Keyboard</h2>
        <ul>
          <li><kbd>Space</kbd> play or pause the viewport · <kbd>.</kbd> step one frame · <kbd>[</kbd> <kbd>]</kbd> slower / faster · <kbd>Home</kbd> restart</li>
          <li>Charts: focus a chart and use <kbd>←</kbd> <kbd>→</kbd> to read values. Lineage: arrow keys pan, <kbd>+</kbd> <kbd>−</kbd> zoom, <kbd>0</kbd> fits.</li>
          <li>Panel dividers can be focused and moved with the arrow keys.</li>
        </ul>
        <h2>Your data</h2>
        <p>Experiments, checkpoints, saved inventions and custom challenges are stored in this browser (IndexedDB). Export everything as one JSON file from Settings; imported files are treated as data only and never executed.</p>
        <h2 id="licences">Open-source licences</h2>
        <p>Invention Machine is built on open-source software: React, Three.js, the Rapier physics engine (Apache-2.0), fflate, idb, zustand, and the IBM Plex Sans and JetBrains Mono fonts (SIL Open Font License 1.1). <a href="./THIRD_PARTY_LICENSES.txt" target="_blank" rel="noopener">Read the third-party licences</a> (plain text, shipped with the app).</p>
      </div>
    </div>
  );
}
