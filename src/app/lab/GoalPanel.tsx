import { useId, useMemo } from 'react';
import { Icon } from '../components/Icon';
import { fmtPct } from '../format';
import { selectChallenge, selectFeatured, useLab } from '../state/labStore';
import { deriveGoal, FITNESS_LEGEND, liveView, type ConditionState, type LiveView } from './goal';
import { useGoalUi } from './goalState';

const STATE_WORD: Record<ConditionState, string> = { met: 'Met', unmet: 'Not met', open: 'Not met', unknown: 'Not confirmed' };

/**
 * "Goal": what the selected challenge asks for, in plain language, derived from its spec
 * (see ./goal.ts), plus the live status of the featured candidate. Collapsible on desktop
 * (state remembered); on phones it is the Goal tab, which has no toggle of its own.
 */
export function GoalPanel({ collapsible = true }: { collapsible?: boolean }) {
  const spec = useLab(selectChallenge);
  const ind = useLab(selectFeatured);
  const collapsedPref = useGoalUi((s) => s.collapsed);
  const setCollapsed = useGoalUi((s) => s.setCollapsed);
  const collapsed = collapsible && collapsedPref;
  const headId = useId();
  const bodyId = useId();
  const goal = useMemo(() => (spec ? deriveGoal(spec) : null), [spec]);
  const live = useMemo<LiveView | null>(() => (spec && goal ? liveView(spec, goal, ind?.result ?? null) : null), [spec, goal, ind?.result]);

  if (!spec || !goal || !live) {
    return (
      <section className="goal goal--empty" aria-labelledby={headId}>
        <h2 id={headId} className="goal__title">Goal</h2>
        <p className="muted">Choose a challenge to see what it asks for, how success is judged and what limits apply.</p>
      </section>
    );
  }

  const hasStatus = live.state !== 'none';
  const unknownCount = live.conditions.filter((c) => c.state === 'unknown').length;

  return (
    <section className="goal" aria-labelledby={headId} data-collapsed={collapsed}>
      <header className="goal__head">
        <div className="goal__titles">
          <h2 id={headId} className="goal__title">Goal</h2>
          <span className="goal__name">{goal.title}</span>
        </div>
        {collapsible && (
          <button type="button" className="btn btn--ghost btn--sm goal__toggle" aria-expanded={!collapsed} aria-controls={bodyId}
            onClick={() => setCollapsed(!collapsed)}>
            <Icon name={collapsed ? 'down' : 'up'} />{collapsed ? 'Show' : 'Hide'}<span className="sr-only"> goal</span>
          </button>
        )}
      </header>

      <div id={bodyId} className="goal__body" hidden={collapsed}>
        <p className="goal__brief"><strong className="goal__k">To achieve:</strong> {goal.brief}</p>

        <h3 className="goal__h">Success means</h3>
        {goal.success.author && <p className="goal__quote">{goal.success.author}</p>}
        {goal.success.constant !== null && (
          <p className="goal__rule">{goal.success.constant ? 'This challenge has no success test.' : 'This challenge has no reachable success test.'}</p>
        )}
        {goal.success.rule && <p className="goal__rule">{goal.success.rule}</p>}
        {goal.success.items.length > 0 && (
          <ul className="goal__list goal__checks" aria-label="Success conditions">
            {goal.success.items.map((text, i) => {
              const st = hasStatus ? live.conditions[i]?.state : undefined;
              return (
                <li key={i} className="goal__check" data-state={st}>
                  {st && <span className="goal__state"><Icon name={st === 'met' ? 'check' : st === 'unmet' || st === 'open' ? 'cross' : 'info'} /><span>{STATE_WORD[st]}</span></span>}
                  <span className="goal__text">{text}</span>
                  {st && live.conditions[i]?.detail && <span className="goal__reading num">{live.conditions[i].detail}</span>}
                </li>
              );
            })}
          </ul>
        )}
        {hasStatus && live.hold && (
          <p className="goal__check goal__hold" data-state={live.hold.state}>
            <span className="goal__state"><Icon name={live.hold.state === 'met' ? 'check' : 'cross'} /><span>{STATE_WORD[live.hold.state]}</span></span>
            <span className="goal__text">{live.hold.text}</span>
          </p>
        )}
        {hasStatus && unknownCount > 0 && live.state !== 'solved' && (
          <p className="goal__note">The evaluator reports only the overall result for a design, so single conditions are shown as met only once the whole test passes.</p>
        )}

        <h3 className="goal__h">Scored on</h3>
        <p className="goal__note">{goal.scoring.formula}</p>
        {goal.scoring.objectives.length > 0 && (
          <ul className="goal__list">
            {goal.scoring.objectives.map((o) => (
              <li key={o.id}>
                <strong className="goal__k">{o.label}</strong>: {o.emphasis}; {o.direction.toLowerCase()}{o.range ? ` (${o.range})` : ''}.
              </li>
            ))}
          </ul>
        )}
        {goal.scoring.penalties.length > 0 && (
          <>
            <p className="goal__sub">Penalties</p>
            <ul className="goal__list">{goal.scoring.penalties.map((p) => <li key={p}>{p}</li>)}</ul>
          </>
        )}
        {goal.scoring.disqualify.length > 0 && (
          <>
            <p className="goal__sub">Disqualified if</p>
            <ul className="goal__list">{goal.scoring.disqualify.map((d) => <li key={d}>{d}</li>)}</ul>
          </>
        )}

        <h3 className="goal__h">Limits</h3>
        <ul className="goal__list">
          {goal.limits.map((l) => <li key={l}>{l}</li>)}
          {goal.conditions.map((c) => <li key={c}>{c}</li>)}
          {goal.variations && <li>{goal.variations}</li>}
        </ul>
        {goal.events.length > 0 && (
          <>
            <p className="goal__sub">During the run</p>
            <ul className="goal__list">{goal.events.map((ev) => <li key={ev}>{ev}</li>)}</ul>
          </>
        )}

        <h3 className="goal__h">Live status</h3>
        {live.state === 'none' ? (
          <p className="muted goal__note">{live.detail}</p>
        ) : (
          <>
            <p className="goal__headline">
              <span className={`badge${live.state === 'solved' ? ' badge--good' : live.state === 'invalid' || live.state === 'disqualified' ? ' badge--bad' : ''}`}>
                {live.state === 'solved' ? <Icon name="check" /> : live.state === 'invalid' || live.state === 'disqualified' ? <Icon name="cross" /> : null}
                {live.headline}
              </span>
            </p>
            {live.detail && <p className="goal__note">{live.detail}</p>}
            <p className="goal__fitness">
              Fitness <strong className="num">{live.fitness ?? '—'}</strong>
              {live.fitnessWorst && <span className="faint"> · worst case <span className="num">{live.fitnessWorst}</span></span>}
            </p>
            {live.objectives.length > 0 && (
              <ul className="goal__list goal__measures">
                {live.objectives.map((o) => (
                  <li key={o.label}>
                    <span>{o.label}</span>
                    <span className="num">{o.value ?? '—'}</span>
                    {o.normalised !== null && <span className="faint num">{fmtPct(o.normalised)} of range</span>}
                  </li>
                ))}
              </ul>
            )}
            {live.measures.length > 0 && (
              <ul className="goal__list goal__measures">
                {live.measures.map((m) => <li key={m.label}><span>{m.label}</span><span className="num">{m.value}</span></li>)}
              </ul>
            )}
          </>
        )}

        <h3 className="goal__h">Legend</h3>
        <ul className="goal__list goal__legend">
          {FITNESS_LEGEND.map((l) => <li key={l}>{l}</li>)}
          {live.legend.map((l) => <li key={l}>{l}</li>)}
          {goal.zones.map((z) => <li key={z.label + z.role}>{z.text}</li>)}
        </ul>
      </div>
    </section>
  );
}
