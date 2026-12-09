import { ParetoScatter, MapElitesHeatmap } from '../charts/ArchiveCharts';
import { DiversityChart } from '../charts/DiversityChart';
import { FitnessChart } from '../charts/FitnessChart';
import { LineageTree } from '../charts/LineageTree';
import { fmtFit, fmtPct } from '../format';
import { selectChallenge, selectFeatured, useLab } from '../state/labStore';

export function ProgressView() {
  const history = useLab((s) => s.history);
  return <FitnessChart history={history} />;
}

export function DiversityView() {
  const history = useLab((s) => s.history);
  return <DiversityChart history={history} />;
}

export function ArchiveView() {
  const report = useLab((s) => s.report);
  const cfg = useLab((s) => s.config);
  const spec = useLab(selectChallenge);
  const feature = useLab((s) => s.feature);
  const featuredId = useLab((s) => s.featuredId);
  if (!report) return <p className="muted">Waiting for the first generation.</p>;
  if (cfg.algorithm === 'map-elites') return <MapElitesHeatmap archive={report.archive} dims={cfg.mapElitesDims} resolution={cfg.mapElitesResolution} onFeature={feature} featuredId={featuredId} />;
  return (
    <>
      {cfg.algorithm !== 'nsga2' && <p className="chart-caption" style={{ marginBottom: 8 }}>Objective trade-offs in the current population. Run NSGA-II to maintain an explicit trade-off front.</p>}
      <ParetoScatter population={report.population} archive={cfg.algorithm === 'nsga2' ? report.archive : paretoFront(report.population, spec?.objectives.map((o) => o.id) ?? [])}
        spec={spec} objectiveIds={cfg.paretoObjectives} onFeature={feature} featuredId={featuredId} />
    </>
  );
}

/** Non-dominated subset on the first two objectives (normalised, maximise). */
function paretoFront(pop: import('@/core').Individual[], ids: string[]) {
  if (ids.length < 2) return [];
  const [a, b] = ids;
  const v = pop.filter((i) => i.result.valid);
  return v.filter((p) => !v.some((q) => q !== p && (q.result.score.normalized[a] ?? 0) >= (p.result.score.normalized[a] ?? 0) && (q.result.score.normalized[b] ?? 0) >= (p.result.score.normalized[b] ?? 0)
    && ((q.result.score.normalized[a] ?? 0) > (p.result.score.normalized[a] ?? 0) || (q.result.score.normalized[b] ?? 0) > (p.result.score.normalized[b] ?? 0))));
}

export function LineageView() {
  const lineage = useLab((s) => s.lineage);
  const version = useLab((s) => s.lineageVersion);
  const featured = useLab(selectFeatured);
  const feature = useLab((s) => s.feature);
  const individuals = useLab((s) => s.individuals);
  return <LineageTree lineage={lineage} version={version} focusId={featured?.genome.id ?? null} onFeature={feature} canFeature={(id) => individuals.has(id)} />;
}

export function StatsView() {
  const s = useLab((st) => st.history.at(-1));
  const events = useLab((st) => st.events);
  if (!s) return <p className="muted">No statistics yet.</p>;
  const rows: [string, string][] = [
    ['Generation', String(s.generation)], ['Evaluations', s.evaluations.toLocaleString()], ['Best (this gen)', fmtFit(s.best)], ['Best ever', fmtFit(s.bestEver)],
    ['Mean', fmtFit(s.mean)], ['Median', fmtFit(s.median)], ['Worst', fmtFit(s.worst)], ['Std dev', s.std.toFixed(3)],
    ['Valid', fmtPct(s.validFraction)], ['Solved', fmtPct(s.successFraction)], ['Species', String(s.speciesCount)], ['Archive', String(s.archiveSize)],
    ['Coverage', fmtPct(s.coverage)], ['Mutation σ', s.mutationStrength.toFixed(3)], ['Stagnation', `${s.stagnation} gen`], ['Mean size', `${s.meanParts.toFixed(1)} parts · ${s.meanJoints.toFixed(1)} joints`],
  ];
  return (
    <div>
      <dl className="kv" style={{ marginBottom: 16 }}>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="section">
        <h3>Events</h3>
        {events.length === 0 ? <p className="faint">None yet.</p> : (
          <ol style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 2, fontSize: 'var(--fs-sm)' }} aria-label="Evolution events, newest first">
            {events.slice().reverse().slice(0, 20).map((e, i) => <li key={i}><span className="num faint">g{String(e.generation).padStart(4, ' ')}</span> {e.text.replace(/-/g, ' ')}</li>)}
          </ol>
        )}
      </div>
    </div>
  );
}
