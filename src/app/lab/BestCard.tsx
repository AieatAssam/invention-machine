import { useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { fmtFit, fmtSi, isDisqualified, shortId } from '../format';
import { useRenderers, useServices } from '../services/context';
import { editInWorkshop, editorAvailable } from '../state/editorBridge';
import { saveToGallery } from '../state/labActions';
import { selectChallenge, selectFeatured, useLab } from '../state/labStore';
import { analyse } from './explain';
import { PARTIAL_LABEL, isPartial } from './candidateStatus';

export function BestCard() {
  const ind = useLab(selectFeatured);
  const best = useLab((s) => s.bestEver);
  const spec = useLab(selectChallenge);
  const setFollowBest = useLab((s) => s.setFollowBest);
  const pinned = useLab((s) => (ind ? s.pinned.includes(ind.genome.id) : false));
  const togglePin = useLab((s) => s.togglePin);
  const experimentId = useLab((s) => s.experimentId);
  const services = useServices();
  const { mini } = useRenderers();
  const [saving, setSaving] = useState(false);
  const population = useLab((s) => s.report?.population);
  const champion = useLab((s) => (ind ? s.champions.get(ind.genome.id) ?? null : null));
  const runRobust = useLab((s) => s.runRobust);
  const a = useMemo(() => (ind ? analyse(ind, spec, { population, champion, robustRun: runRobust }) : null), [ind, spec, population, champion, runRobust]);

  if (!ind || !a) return <p className="muted">No candidate yet. Start an experiment to see the best design, its score breakdown and why it works.</p>;

  const r = ind.result, ph = r.physical;
  const partial = isPartial(r);
  const isBest = best?.genome.id === ind.genome.id;
  const findings = a.findings;

  return (
    <div>
      <div className="hero-fit">
        <div>
          <div className="faint" style={{ fontSize: 'var(--fs-xs)' }}>{isBest ? 'Best so far' : 'Featured candidate'} · {ind.genome.name ?? shortId(ind.genome.id)}</div>
          <div className="hero-fit__v" style={{ color: isDisqualified(r.fitness) ? 'var(--red)' : 'var(--ink)' }}>{fmtFit(r.fitness)}</div>
          <div className="faint" style={{ fontSize: 'var(--fs-xs)' }}>fitness{r.fitnessWorst !== r.fitness && <> · worst case <span className="num">{fmtFit(r.fitnessWorst)}</span></>}</div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {partial ? <span className="badge" title="Staged robust evaluation: this design was judged on the standard world only"><Icon name="info" />{PARTIAL_LABEL}</span>
            : r.score.success ? <span className="badge badge--good"><Icon name="check" />Solved{a.robust?.source === 'run' ? ' (all variations)' : ''}</span> : <span className="badge">Not solved</span>}
          {a.robust?.memorised && (
            <span className="badge badge--warn" role="status" title={a.robust.text}><Icon name="warn" />Memorised the nominal course</span>
          )}
          {!r.valid && <span className="badge badge--bad"><Icon name="cross" />Invalid</span>}
          {r.score.disqualified && <span className="badge badge--bad">Disqualified</span>}
          {ind.species !== undefined && <span className="badge">Species {ind.species}</span>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16 }}>
        <button type="button" className="btn btn--sm" disabled={!services || saving} onClick={async () => { if (!services) return; setSaving(true); await saveToGallery(services, ind, mini).finally(() => setSaving(false)); }}>
          <Icon name="save" />{saving ? 'Saving…' : 'Save to gallery'}
        </button>
        <button type="button" className="btn btn--sm" aria-pressed={pinned} onClick={() => togglePin(ind.genome.id)}><Icon name="pin" />{pinned ? 'Pinned' : 'Pin'}</button>
        {!isBest && <button type="button" className="btn btn--sm" onClick={() => setFollowBest(true)}><Icon name="trophy" />Show best</button>}
        {editorAvailable() && (
          <button type="button" className="btn btn--sm" title="Open this design in the Invention Workshop to edit it by hand; from there you can send it back into evolution"
            onClick={() => void editInWorkshop(ind.genome, spec?.id ?? null, 'lab', { experiment: experimentId ?? undefined, label: ind.genome.name ?? `candidate ${shortId(ind.genome.id)}` })}>
            <Icon name="workshop" />Edit in workshop
          </button>
        )}
      </div>

      {!a.rejected && (
        <div className="section">
          <h3>Score breakdown</h3>
          <p className="faint score-formula">Fitness = weighted mean of objectives (each 0–1 across its range) − penalties.</p>
          {a.contributions.map((c) => (
            <div className="objbar objbar--pts" key={c.id}>
              <span title={c.range ? `${c.goal === 'maximize' ? 'More is better' : 'Less is better'}: ${fmtSi(c.range.worst)} → 0 %, ${fmtSi(c.range.best)} → 100 %` : undefined}>
                {c.label}<span className="faint"> ×{c.weight}</span>
                <span className="objbar__raw num">{c.raw !== undefined ? fmtSi(c.raw) : '—'}{c.unit ? ` ${c.unit}` : ''}</span>
              </span>
              <span className="objbar__track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(c.normalized * 100)}
                aria-label={`${c.label}: ${Math.round(c.normalized * 100)}% of its range${c.popMedian !== undefined ? `, population median ${Math.round(c.popMedian * 100)}%` : ''}`}>
                <span className="objbar__fill" style={{ width: `${Math.max(0, Math.min(1, c.normalized)) * 100}%` }} />
                {c.popMedian !== undefined && <span className="objbar__median" style={{ left: `${Math.max(0, Math.min(1, c.popMedian)) * 100}%` }} title="Population median" />}
                <span className="objbar__tick" style={{ left: '100%' }} />
              </span>
              <span className="num" title="Fitness points earned / available">+{c.points.toFixed(3)}<span className="faint">/{c.max.toFixed(2)}</span></span>
            </div>
          ))}
          {a.penalties.map((p) => (
            <div className="objbar objbar--pts" key={p.id}>
              <span style={{ color: 'var(--amber)' }}>− {p.label}</span>
              <span className="objbar__track"><span className="objbar__fill" style={{ width: `${Math.min(1, p.points / Math.max(0.05, a.objectivePoints)) * 100}%`, background: 'var(--amber)' }} /></span>
              <span className="num" style={{ color: 'var(--amber)' }}>−{p.points.toFixed(3)}</span>
            </div>
          ))}
          <div className="score-sum num">
            <span className="score-sum__k">Total</span>
            <span>{a.objectivePoints.toFixed(3)}</span>{a.penaltyPoints > 0 && <><span className="faint"> − </span><span style={{ color: 'var(--amber)' }}>{a.penaltyPoints.toFixed(3)}</span></>}
            <span className="faint"> = </span><strong>{a.disqualified ? 'DQ' : fmtFit(r.fitness)}</strong>
          </div>
          {a.contributions.some((c) => c.popMedian !== undefined) && <p className="faint score-sum__legend"><i aria-hidden="true" />Tick on each bar: population median this generation</p>}
          {a.limitingText && <p className="limiting"><strong>Limiting factor.</strong> {a.limitingText}</p>}
        </div>
      )}

      <div className="section">
        <h3>Why it {r.score.success ? 'succeeds' : 'falls short'}</h3>
        <ul className="explain">
          {findings.map((f, i) => (
            <li key={i} data-tone={f.tone}>
              <Icon name={f.tone === 'good' ? 'check' : f.tone === 'bad' ? 'cross' : f.tone === 'warn' ? 'warn' : 'info'} />
              <span><strong>{f.title}</strong>{f.detail && <><br />{f.detail}</>}</span>
            </li>
          ))}
        </ul>
      </div>

      {a.robust ? (
        <div className="section">
          <h3>Nominal vs robust</h3>
          <dl className="kv kv--3">
            <div><dt>Nominal course</dt><dd>{a.robust.nominal !== null ? fmtFit(a.robust.nominal) : 'checking…'}{a.robust.nominalSuccess !== null && <span className="faint"> · {a.robust.nominalSuccess ? 'solved' : 'not solved'}</span>}</dd></div>
            <div><dt>Mean over {a.robust.variations || ''} variations</dt><dd>{fmtFit(a.robust.mean)}</dd></div>
            <div><dt>Worst case</dt><dd style={{ color: a.robust.fragile || a.robust.memorised ? 'var(--amber)' : undefined }}>{fmtFit(a.robust.worst)}{a.robust.robustSuccess !== null && <span className="faint"> · {a.robust.robustSuccess ? 'all solved' : 'not all solved'}</span>}</dd></div>
          </dl>
          <p className={a.robust.memorised ? 'limiting' : 'faint'} style={{ marginTop: 6, fontSize: 'var(--fs-sm)' }}>{a.robust.text}</p>
        </div>
      ) : isBest && (spec?.variations.count ?? 0) > 1 && r.valid ? (
        <div className="section">
          <h3>Nominal vs robust</h3>
          <p className="faint" style={{ fontSize: 'var(--fs-sm)' }}>This champion is being re-checked on all {spec!.variations.count} variations of the challenge…</p>
        </div>
      ) : null}

      <div className="section">
        <h3>Energy and work</h3>
        <dl className="kv">
          {a.facts.map((f) => <div key={f.label} title={f.note}><dt>{f.label}</dt><dd>{f.value}{f.unit && <small>{f.unit}</small>}</dd></div>)}
        </dl>
        <details className="chart-data"><summary>How these are defined</summary>
          <ul className="defs">{a.facts.map((f) => <li key={f.label}><strong>{f.label}:</strong> {f.note}</li>)}</ul>
        </details>
      </div>

      {a.metrics.length > 0 && (
        <div className="section">
          <h3>Challenge measurements</h3>
          <dl className="kv">
            {a.metrics.map((m) => <div key={m.id}><dt>{m.label}</dt><dd>{fmtSi(m.value)}{m.unit && <small>{m.unit}</small>}</dd></div>)}
          </dl>
        </div>
      )}

      <div className="section">
        <h3>Physical measurements</h3>
        <dl className="kv">
          <div><dt>Mass</dt><dd>{fmtSi(ph.mass)}<small>kg</small></dd></div>
          <div><dt>Complexity</dt><dd>{fmtSi(ph.complexity)}</dd></div>
          <div><dt>Displacement</dt><dd>{fmtSi(ph.displacement.x)}<small>m</small></dd></div>
          <div><dt>Top speed</dt><dd>{fmtSi(ph.maxSpeed)}<small>m/s</small></dd></div>
          <div><dt>Parts · joints · motors</dt><dd>{ph.partCount}·{ph.jointCount}·{ph.motorCount}</dd></div>
          <div><dt>Peak joint force</dt><dd>{fmtSi(ph.peakJointForce)}<small>N</small></dd></div>
          <div title="Deepest overlap between parts or with the ground"><dt>Max penetration</dt><dd>{fmtSi(ph.maxPenetration * 1000)}<small>mm</small></dd></div>
          {ph.brokenJoints > 0 && <div><dt>Broken joints</dt><dd style={{ color: 'var(--amber)' }}>{ph.brokenJoints}</dd></div>}
        </dl>
      </div>
    </div>
  );
}
