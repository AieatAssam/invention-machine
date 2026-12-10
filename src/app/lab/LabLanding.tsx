import { useMemo, useState } from 'react';
import { CHALLENGE_CATEGORIES, type ChallengeCategory, type ChallengeSpec } from '@/core';
import { Icon } from '../components/Icon';
import { href } from '../router';
import { SchematicPreview } from '../screens/SchematicPreview';
import { useServices } from '../services/context';
import { startExperiment } from '../state/labActions';
import { selectChallenge, useLab } from '../state/labStore';
import { useUi } from '../state/uiStore';

export const CAT_LABEL: Record<ChallengeCategory, string> = {
  locomotion: 'Locomotion', handling: 'Handling', transmission: 'Transmission', civil: 'Civil', energy: 'Energy',
  dexterity: 'Dexterity', robotics: 'Robotics', automation: 'Automation', precision: 'Precision', experimental: 'Experimental',
};
const DIFF = ['introductory', 'easy', 'moderate', 'hard', 'research-grade'];

export function Difficulty({ n }: { n: number }) {
  return <span className="diff" role="img" aria-label={`Difficulty ${n} of 5 (${DIFF[n - 1] ?? ''})`} title={`Difficulty ${n}/5 — ${DIFF[n - 1] ?? ''}`}>{[1, 2, 3, 4, 5].map((d) => <i key={d} data-on={d <= n} />)}</span>;
}

/** Up to `per` easiest challenges of each category, categories in canonical order. */
export function featuredByCategory(list: ChallengeSpec[], per = 1): { cat: ChallengeCategory; items: ChallengeSpec[] }[] {
  return CHALLENGE_CATEGORIES.map((cat) => ({
    cat, items: list.filter((c) => c.category === cat).sort((a, b) => a.difficulty - b.difficulty || a.title.localeCompare(b.title)).slice(0, per),
  })).filter((g) => g.items.length > 0);
}

/**
 * First-open Lab: a three-step guide, the selected challenge with a one-click Start, and featured
 * challenges per category (schematics drawn from the real specs).
 */
export function LabLanding({ compact = false }: { compact?: boolean }) {
  const services = useServices();
  const challenges = useLab((s) => s.challenges);
  const current = useLab(selectChallenge);
  const setChallengeId = useLab((s) => s.setChallengeId);
  const status = useLab((s) => s.status);
  const showToast = useUi((s) => s.showToast);
  const [starting, setStarting] = useState<string | null>(null);
  const groups = useMemo(() => featuredByCategory(challenges, 1), [challenges]);

  const start = async (c: ChallengeSpec) => {
    if (!services) return;
    setStarting(c.id);
    setChallengeId(c.id);
    try { await startExperiment(services); } catch (e) { showToast(`Could not start: ${e instanceof Error ? e.message : String(e)}`); } finally { setStarting(null); }
  };

  return (
    <section className={`landing${compact ? ' landing--compact' : ''}`} aria-labelledby="landing-h">
      <div className="landing__intro">
        <h2 id="landing-h">Evolve a machine in three steps</h2>
        <ol className="landing__steps">
          <li><strong>Pick a challenge</strong> — a physical problem with a world, build rules and a score.</li>
          <li><strong>Press Start</strong> — a population of random mechanisms is simulated, scored and bred.</li>
          <li><strong>Watch</strong> — the best design of each generation plays on the drawing above; the panel explains why it scores as it does.</li>
        </ol>
        {current && (
          <div className="landing__current">
            <div>
              <div className="faint" style={{ fontSize: 'var(--fs-xs)' }}>Selected · {CAT_LABEL[current.category]}</div>
              <div className="landing__title">{current.title} <Difficulty n={current.difficulty} /></div>
              <p className="muted" style={{ margin: 0 }}>{current.summary}</p>
            </div>
            <button type="button" className="btn btn--primary landing__go" disabled={!services || status === 'starting' || starting !== null} onClick={() => void start(current)}>
              <Icon name="play" />{starting === current.id ? 'Starting…' : 'Start evolving'}
            </button>
          </div>
        )}
      </div>
      <div className="landing__featured">
        <div className="landing__fhead">
          <h3>Featured challenges</h3>
          <a href={href('challenges')} className="btn btn--ghost btn--sm">Browse all {challenges.length}</a>
        </div>
        <ul className="landing__grid" role="list">
          {groups.map(({ cat, items }) => items.map((c) => (
            <li key={c.id} className="lcard" data-selected={c.id === current?.id}>
              <button type="button" className="lcard__pick" onClick={() => setChallengeId(c.id)} aria-pressed={c.id === current?.id} aria-label={`Select ${c.title}`}>
                <SchematicPreview spec={c} className="lcard__schem" />
              </button>
              <div className="lcard__body">
                <div className="lcard__cat">{CAT_LABEL[cat]} <Difficulty n={c.difficulty} /></div>
                <div className="lcard__title">{c.title}</div>
                <p className="lcard__sum">{c.summary}</p>
              </div>
              <button type="button" className="btn btn--sm lcard__start" disabled={!services || starting !== null || status === 'starting'} onClick={() => void start(c)} aria-label={`Start evolving ${c.title}`}>
                <Icon name="play" />Start
              </button>
            </li>
          )))}
        </ul>
      </div>
    </section>
  );
}
