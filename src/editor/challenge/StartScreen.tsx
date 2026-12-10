/** Challenge editor landing: new / restore draft / clone a library challenge / edit "My challenges" / import. */
import { useMemo, useState } from 'react';
import type { ChallengeSpec } from '@/core';
import { createBlankChallenge } from '@/challenge';
import { Dialog, FileButton, Icon, IssueList } from '../shared/ui';
import { db, withoutBuiltInId } from '../shared/services';
import { cloneId, importChallengeText, readFileText } from './io';
import { DRAFT_KEY, useEditor } from './store';
import { textToSpec } from './jsonSync';
import type { ValidationIssue } from '@/challenge';

export interface Draft { spec: ChallengeSpec; at: number; origin?: { kind: string; id?: string; title?: string } }

export function readDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw || raw.length > 600_000) return null;
    const o = JSON.parse(raw) as { text?: unknown; at?: unknown; origin?: unknown };
    if (typeof o.text !== 'string' || typeof o.at !== 'number') return null;
    const r = textToSpec(o.text); // untrusted: structural validation, never evaluated
    if (r.kind !== 'ok') return null;
    const origin = o.origin && typeof o.origin === 'object' ? o.origin as Draft['origin'] : undefined;
    return { spec: r.spec, at: o.at, origin };
  } catch { return null; }
}

export function writeDraft(spec: ChallengeSpec, origin: Draft['origin']): void {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ text: JSON.stringify(spec), at: Date.now(), origin })); } catch { /* quota / private mode */ }
}
export function clearDraft(): void { try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ } }

export function newBlank(taken: Set<string>): ChallengeSpec {
  const b = createBlankChallenge();
  let id = 'my-challenge';
  for (let i = 2; taken.has(id); i++) id = `my-challenge-${i}`;
  return { ...b, id, title: 'My challenge' };
}

export function cloneSpec(src: ChallengeSpec, taken: Set<string>): ChallengeSpec {
  const c = structuredClone(src);
  return { ...c, id: cloneId(src.id, taken), title: `${src.title} (copy)`.slice(0, 200) };
}

export function StartScreen({ library, onRefresh, toast }: { library: { builtIn: ChallengeSpec[]; custom: ChallengeSpec[] } | null; onRefresh: () => void; toast: (m: string) => void }) {
  const [q, setQ] = useState('');
  const [importErr, setImportErr] = useState<ValidationIssue[] | null>(null);
  const [confirmDel, setConfirmDel] = useState<ChallengeSpec | null>(null);
  const draft = useMemo(readDraft, []);
  const taken = useMemo(() => new Set([...(library?.builtIn ?? []), ...(library?.custom ?? [])].map((c) => c.id)), [library]);
  const load = useEditor.getState().load;
  const match = (c: ChallengeSpec) => !q || `${c.title} ${c.id} ${c.category} ${c.tags.join(' ')}`.toLowerCase().includes(q.toLowerCase());
  const builtIn = (library?.builtIn ?? []).filter(match);
  const custom = (library?.custom ?? []).filter(match);
  return (
    <div className="estart page">
      <header className="estart__head">
        <h1>Challenge editor</h1>
        <p className="muted">Design a world, its build rules and how inventions are scored — then evolve machines to solve it. Everything stays in this browser.</p>
      </header>
      <div className="estart__cards">
        <button type="button" className="estart__card" onClick={() => load(newBlank(taken), { kind: 'new' })}>
          <Icon name="editor" /><strong>New blank challenge</strong><span>Flat floor, a spawn point and one “distance” objective.</span>
        </button>
        {draft && (
          <button type="button" className="estart__card estart__card--draft" onClick={() => load(withoutBuiltInId(draft.spec, taken), { kind: 'restored', id: draft.origin?.id, title: draft.spec.title })}>
            <Icon name="reset" /><strong>Restore draft</strong><span>“{draft.spec.title}” · autosaved {new Date(draft.at).toLocaleString()}</span>
          </button>
        )}
        <div className="estart__card estart__card--import">
          <Icon name="upload" /><strong>Import a challenge file</strong><span>JSON challenge (or a pack — open it from the Share tab).</span>
          <FileButton label="Choose file…" accept=".json,application/json" onFile={async (f) => {
            const t = await readFileText(f, 600 * 1024);
            if (!t.ok) { toast(t.message); return; }
            const r = importChallengeText(t.text);
            if (r.status === 'invalid') { setImportErr(r.issues); return; }
            load(withoutBuiltInId(r.spec, taken), { kind: 'import', id: r.spec.id, title: r.spec.title });
          }} />
        </div>
      </div>
      <div className="estart__search">
        <label className="sr-only" htmlFor="es-q">Search challenges</label>
        <input id="es-q" className="input" type="search" placeholder="Search challenges to clone or edit…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <section aria-labelledby="es-mine">
        <h2 id="es-mine" className="estart__h">My challenges <span className="faint">{library?.custom.length ?? '…'}</span></h2>
        {custom.length === 0 ? <p className="faint">{library ? 'Nothing saved yet.' : 'Loading…'}</p> : (
          <ul className="estart__list">
            {custom.map((c) => (
              <li key={c.id} className="estart__item">
                <div><strong>{c.title}</strong> <span className="faint mono">{c.id}</span><p className="muted">{c.summary}</p></div>
                <div className="ebar">
                  <button type="button" className="btn btn--sm btn--primary" onClick={() => load(c, { kind: 'custom', id: c.id, title: c.title }, { saved: true })}>Edit</button>
                  <button type="button" className="btn btn--sm" onClick={() => load(cloneSpec(c, taken), { kind: 'library', id: c.id, title: c.title })}>Clone</button>
                  <button type="button" className="btn btn--sm btn--ghost btn--icon" aria-label={`Delete ${c.title}`} onClick={() => setConfirmDel(c)}><Icon name="trash" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="es-lib">
        <h2 id="es-lib" className="estart__h">Clone a library challenge <span className="faint">{builtIn.length}</span></h2>
        <ul className="estart__grid">
          {builtIn.slice(0, 120).map((c) => (
            <li key={c.id}>
              <button type="button" className="estart__lib" onClick={() => load(cloneSpec(c, taken), { kind: 'library', id: c.id, title: c.title })}>
                <span className="estart__cat">{c.category} · {'●'.repeat(Math.max(1, Math.min(5, c.difficulty)))}</span>
                <strong>{c.title}</strong>
                <span className="muted">{c.summary}</span>
              </button>
            </li>
          ))}
        </ul>
        {builtIn.length > 120 && <p className="faint">Showing 120 of {builtIn.length} — refine the search.</p>}
      </section>
      {importErr && <Dialog title="This file is not a valid challenge" onClose={() => setImportErr(null)} actions={<button type="button" className="btn" onClick={() => setImportErr(null)}>Close</button>}><IssueList issues={importErr} /></Dialog>}
      {confirmDel && (
        <Dialog title={`Delete “${confirmDel.title}”?`} onClose={() => setConfirmDel(null)} actions={<>
          <button type="button" className="btn" onClick={() => setConfirmDel(null)}>Cancel</button>
          <button type="button" className="btn btn--danger" onClick={async () => {
            try { await (await db()).challenges.delete(confirmDel.id); toast(`Deleted ${confirmDel.title}.`); } catch { toast('Delete failed.'); }
            setConfirmDel(null); onRefresh();
          }}><Icon name="trash" />Delete</button>
        </>}>
          <p>It is removed from My challenges in this browser. Experiments and inventions that used it keep their data. Export it first if you may need it again.</p>
        </Dialog>
      )}
    </div>
  );
}
