/**
 * The documents shown on the in-app Docs route.
 *
 * Single source of truth: the Markdown files in the repository (`/docs/*.md`,
 * `/ARCHITECTURE.md`). They are NOT bundled into JavaScript: the build copies each
 * one verbatim to `dist/docs/<file>` (src/app/docs/vite-plugin.ts), the service
 * worker precaches them like any other emitted file, and DocsScreen fetches them
 * at runtime with a URL relative to the page. Keeping prose out of the code chunks
 * means `scripts/check-dist.mjs` can audit code strictly (no `eval(`, no absolute
 * `/assets/` strings, no third-party URLs) while the docs are audited under
 * documentation rules.
 *
 * Pure data — imported by the app and by the (Node-only) build plugin.
 */
export interface DocEntry {
  slug: string;
  /** Source path, relative to the repository root. */
  source: string;
  /** File name under `docs/` in the build output (and the dev server). */
  file: string;
  title: string;
  blurb: string;
}

export const DOCS: readonly DocEntry[] = [
  { slug: 'physics', source: 'docs/PHYSICS.md', file: 'PHYSICS.md', title: 'Physics and its limits', blurb: 'The planar rigid-body model, idealised parts, the integrity monitor — and why a simulated design is not a validated one.' },
  { slug: 'evolution', source: 'docs/EVOLUTION.md', file: 'EVOLUTION.md', title: 'Evolution', blurb: 'Genomes, mutation and crossover operators, the six search algorithms, robustness checks and throughput.' },
  { slug: 'challenge-format', source: 'docs/CHALLENGE_FORMAT.md', file: 'CHALLENGE_FORMAT.md', title: 'Challenge format', blurb: 'Writing your own challenge: world, build rules, objectives, the expression language, variations and packs.' },
  { slug: 'fabrication', source: 'docs/FABRICATION.md', file: 'FABRICATION.md', title: 'Fabrication and exports', blurb: 'What the SVG / GLB / STL exports contain, and what would have to change before building anything.' },
  { slug: 'architecture', source: 'ARCHITECTURE.md', file: 'ARCHITECTURE.md', title: 'Architecture', blurb: 'How the app is put together: modules, workers, determinism and storage.' },
  { slug: 'deployment', source: 'docs/DEPLOYMENT.md', file: 'DEPLOYMENT.md', title: 'Deployment', blurb: 'Building and hosting the static site.' },
];

/** Directory (relative to the app root) the documents are served from. */
export const DOCS_DIR = 'docs';

/** Third-party licence notices emitted into the build root (src/app/docs/vite-plugin.ts). */
export const LICENSES_FILE = 'THIRD_PARTY_LICENSES.txt';

/** Largest document the Docs route will render (defensive; the real files are far smaller). */
export const MAX_DOC_BYTES = 2 * 1024 * 1024;

/** URL of a document relative to the app root, e.g. `docs/PHYSICS.md`. */
export const docPath = (d: Pick<DocEntry, 'file'>): string => `${DOCS_DIR}/${d.file}`;
