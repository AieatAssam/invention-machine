import { useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { fmtFit, fmtSi, isDisqualified, shortId } from '../format';
import { useRenderers, useServices } from '../services/context';
import { saveToGallery } from '../state/labActions';
import { selectChallenge, selectFeatured, useLab } from '../state/labStore';
import { explain } from './explain';

export function BestCard() {
  const ind = useLab(selectFeatured);
  const best = useLab((s) => s.bestEver);
  const spec = useLab(selectChallenge);
  const setFollowBest = useLab((s) => s.setFollowBest);
  const pinned = useLab((s) => (ind ? s.pinned.includes(ind.genome.id) : false));
  const togglePin = useLab((s) => s.togglePin);
  const services = useServices();
  const { mini } = useRenderers();
  const [saving, setSaving] = useState(false);
  const findings = useMemo(() => (ind ? explain(ind.result, spec) : []), [ind, spec]);

  if (!ind) return <p className="muted">No candidate yet. Start an experiment to see the best design, its score breakdown and why it works.</p>;
  const r = ind.result, ph = r.physical;
  const isBest = best?.genome.id === ind.genome.id;
  const objectives = spec?.objectives ?? Object.keys(r.score.normalized).map((id) => ({ id, label: id, unit: undefined, weight: 1, goal: 'maximize' as const }));
  const totalW = objectives.reduce((s, o) => s + Math.abs(o.weight), 0) || 1;

  return (
    <div>
      <div className="hero-fit">
        <div>
          <div className="faint" style={{ fontSize: 'var(--fs-xs)' }}>{isBest ? 'Best so far' : 'Featured candidate'} · {ind.genome.name ?? shortId(ind.genome.id)}</div>
          <div className="hero-fit__v" style={{ color: isDisqualified(r.fitness) ? 'var(--red)' : 'var(--ink)' }}>{fmtFit(r.fitness)}</div>
          <div className="faint" style={{ fontSize: 'var(--fs-xs)' }}>fitness{r.fitnessWorst !== r.fitness && <> · worst case <span className="num">{fmtFit(r.fitnessWorst)}</span></>}</div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {r.score.success ? <span className="badge badge--good"><Icon name="check" />Solved</span> : <span className="badge">Not solved</span>}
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
      </div>

      <div className="section">
        <h3>Score breakdown</h3>
        {objectives.map((o) => {
          const n = r.score.normalized[o.id];
          const raw = r.score.objectives[o.id];
          const share = Math.abs(o.weight) / totalW;
          return (
            <div className="objbar" key={o.id}>
              <span title={`weight ${o.weight}`}>{o.label}<span className="faint"> ×{o.weight}</span></span>
              <span className="objbar__track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((n ?? 0) * 100)} aria-label={`${o.label}: ${Math.round((n ?? 0) * 100)}% of target range`}>
                <span className="objbar__fill" style={{ width: `${Math.max(0, Math.min(1, n ?? 0)) * 100}%`, opacity: 0.45 + share * 0.55 }} />
                <span className="objbar__tick" style={{ left: '100%' }} />
              </span>
              <span className="num">{raw !== undefined ? fmtSi(raw) : '—'}{o.unit ? ` ${o.unit}` : ''}</span>
            </div>
          );
        })}
        {Object.entries(r.score.penalties).filter(([, v]) => v > 0).map(([id, v]) => (
          <div className="objbar" key={id}>
            <span style={{ color: 'var(--amber)' }}>− {spec?.penalties.find((p) => p.id === id)?.label ?? id}</span>
            <span className="objbar__track"><span className="objbar__fill" style={{ width: `${Math.min(1, v) * 100}%`, background: 'var(--amber)' }} /></span>
            <span className="num">{fmtSi(v)}</span>
          </div>
        ))}
      </div>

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

      <div className="section">
        <h3>Physical measurements</h3>
        <dl className="kv">
          <div><dt>Mass</dt><dd>{fmtSi(ph.mass)}<small>kg</small></dd></div>
          <div><dt>Energy used</dt><dd>{fmtSi(ph.energyUsed)}<small>J</small></dd></div>
          <div><dt>Work done</dt><dd>{fmtSi(ph.workDone)}<small>J</small></dd></div>
          <div><dt>Peak power</dt><dd>{fmtSi(ph.peakPower)}<small>W</small></dd></div>
          <div><dt>Efficiency</dt><dd>{(ph.efficiency * 100).toFixed(0)}<small>%</small></dd></div>
          <div><dt>Complexity</dt><dd>{fmtSi(ph.complexity)}</dd></div>
          <div><dt>Displacement</dt><dd>{fmtSi(ph.displacement.x)}<small>m</small></dd></div>
          <div><dt>Top speed</dt><dd>{fmtSi(ph.maxSpeed)}<small>m/s</small></dd></div>
          <div><dt>Parts · joints · motors</dt><dd>{ph.partCount}·{ph.jointCount}·{ph.motorCount}</dd></div>
          <div><dt>Peak joint force</dt><dd>{fmtSi(ph.peakJointForce)}<small>N</small></dd></div>
        </dl>
      </div>
    </div>
  );
}
