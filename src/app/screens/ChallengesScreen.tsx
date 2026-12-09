import { useDeferredValue, useId, useMemo, useState } from 'react';
import { CHALLENGE_CATEGORIES, type ChallengeCategory, type ChallengeSpec } from '@/core';
import { Icon } from '../components/Icon';
import { href, navigate, useRoute } from '../router';
import { useLab } from '../state/labStore';
import { SchematicPreview } from './SchematicPreview';

const CAT_LABEL: Record<ChallengeCategory, string> = {
  locomotion: 'Locomotion', handling: 'Handling', transmission: 'Transmission', civil: 'Civil', energy: 'Energy',
  dexterity: 'Dexterity', robotics: 'Robotics', automation: 'Automation', precision: 'Precision', experimental: 'Experimental',
};

export function filterChallenges(list: ChallengeSpec[], q: string, cat: ChallengeCategory | null, diff: number | null, sort: 'difficulty' | 'title'): ChallengeSpec[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out = list.filter((c) => (!cat || c.category === cat) && (!diff || c.difficulty === diff)
    && terms.every((t) => c.title.toLowerCase().includes(t) || c.summary.toLowerCase().includes(t) || c.tags.some((g) => g.toLowerCase().includes(t)) || c.id.includes(t)));
  return out.sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title) : a.difficulty - b.difficulty || a.title.localeCompare(b.title)));
}

export function ChallengesScreen() {
  const challenges = useLab((s) => s.challenges);
  const setChallengeId = useLab((s) => s.setChallengeId);
  const status = useLab((s) => s.status);
  const route = useRoute();
  const cat = (route.query.get('cat') as ChallengeCategory | null) ?? null;
  const [q, setQ] = useState(route.query.get('q') ?? '');
  const [diff, setDiff] = useState<number | null>(null);
  const [sort, setSort] = useState<'difficulty' | 'title'>('difficulty');
  const dq = useDeferredValue(q);
  const list = useMemo(() => filterChallenges(challenges, dq, cat, diff, sort), [challenges, dq, cat, diff, sort]);
  const counts = useMemo(() => Object.fromEntries(CHALLENGE_CATEGORIES.map((c) => [c, challenges.filter((x) => x.category === c).length])), [challenges]);
  const sid = useId();
  const busy = status === 'running' || status === 'paused';

  const open = (c: ChallengeSpec) => {
    if (!busy) setChallengeId(c.id);
    navigate('lab');
  };

  return (
    <div className="page">
      <header className="page__head">
        <div>
          <h1 className="page__title">Challenges</h1>
          <p className="page__sub">{challenges.length} physical problems across ten disciplines. Each one defines a world, build rules and how a design is scored. Pick one to evolve solutions for it.</p>
        </div>
        <a className="btn" href={href('editor')}><Icon name="editor" />Create a challenge</a>
      </header>
      <div className="page__body">
        <div className="lib-filters">
          <div className="field" style={{ flex: '1 1 240px' }}>
            <label className="field__label" htmlFor={sid}>Search</label>
            <input id={sid} className="input" type="search" placeholder="Title, tag or id" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor={`${sid}-d`}>Difficulty</label>
            <select id={`${sid}-d`} className="select" value={diff ?? ''} onChange={(e) => setDiff(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Any</option>{[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{d} — {['introductory', 'easy', 'moderate', 'hard', 'research-grade'][d - 1]}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field__label" htmlFor={`${sid}-s`}>Sort</label>
            <select id={`${sid}-s`} className="select" value={sort} onChange={(e) => setSort(e.target.value as 'difficulty' | 'title')}>
              <option value="difficulty">Easiest first</option><option value="title">A–Z</option>
            </select>
          </div>
        </div>
        <div className="chips" role="group" aria-label="Category" style={{ marginBottom: 16 }}>
          <button type="button" className="chip" aria-pressed={!cat} onClick={() => navigate('challenges', [], { q: q || undefined }, true)}>All <span className="num faint">{challenges.length}</span></button>
          {CHALLENGE_CATEGORIES.map((c) => (
            <button key={c} type="button" className="chip" aria-pressed={cat === c} onClick={() => navigate('challenges', [], { cat: cat === c ? undefined : c, q: q || undefined }, true)}>
              {CAT_LABEL[c]} <span className="num faint">{counts[c]}</span>
            </button>
          ))}
        </div>
        <p className="faint" role="status" aria-live="polite" style={{ fontSize: 'var(--fs-sm)' }}>{list.length} shown{busy ? ' · an experiment is running; opening a challenge will not switch it' : ''}</p>
        {list.length === 0 ? (
          <div className="empty"><h2>No challenges match</h2><p>Try a broader search or another category.</p><button type="button" className="btn" onClick={() => { setQ(''); setDiff(null); navigate('challenges', [], {}, true); }}>Clear filters</button></div>
        ) : (
          <ul className="lib-grid" role="list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {list.map((c) => (
              <li key={c.id} style={{ display: 'flex' }}>
                <a className="cc" href={href('lab')} onClick={(e) => { e.preventDefault(); open(c); }} style={{ flex: 1 }}>
                  <SchematicPreview spec={c} className="cc__schem" />
                  <div className="cc__body">
                    <h2 className="cc__title" style={{ fontSize: 'var(--fs-md)' }}>{c.title}</h2>
                    <p className="cc__sum">{c.summary}</p>
                    <div className="cc__foot">
                      <span>{CAT_LABEL[c.category]}</span>
                      <span className="diff" role="img" aria-label={`Difficulty ${c.difficulty} of 5`}>{[1, 2, 3, 4, 5].map((d) => <i key={d} data-on={d <= c.difficulty} />)}</span>
                      <span className="cc__id">{c.simulation.duration}s</span>
                    </div>
                  </div>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
