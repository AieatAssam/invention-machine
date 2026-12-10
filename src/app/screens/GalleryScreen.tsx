import { useCallback, useEffect, useState } from 'react';
import type { InventionRecord } from '@/persist';
import { Icon } from '../components/Icon';
import { fmtFit, fmtSi } from '../format';
import { href, navigate } from '../router';
import { useServices } from '../services/context';
import { useLab } from '../state/labStore';
import { getDb } from '../state/persistence';
import { safeImageUrl } from '../state/safeImport';
import { useUi } from '../state/uiStore';

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function GalleryScreen() {
  const [items, setItems] = useState<InventionRecord[] | null>(null);
  const [persistent, setPersistent] = useState(true);
  const challenges = useLab((s) => s.challenges);
  const services = useServices();
  const showToast = useUi((s) => s.showToast);
  const reload = useCallback(async () => {
    const db = await getDb();
    setPersistent(db.persistent);
    setItems((await db.inventions.list()).sort((a, b) => b.createdAt - a.createdAt));
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const title = (id: string) => challenges.find((c) => c.id === id)?.title ?? id;

  return (
    <div className="page">
      <header className="page__head">
        <div>
          <h1 className="page__title">Gallery</h1>
          <p className="page__sub">Inventions you saved from the Lab, with their scores, ancestry and notes. Stored in this browser only.</p>
        </div>
      </header>
      <div className="page__body">
        {!persistent && <div className="notice" style={{ marginBottom: 16 }}><Icon name="warn" /><span>Browser storage is unavailable (private mode?). Saved inventions last until this tab closes — export them from Settings to keep them.</span></div>}
        {items === null ? <div className="loader-line" /> : items.length === 0 ? (
          <div className="empty">
            <h2>No inventions saved yet</h2>
            <p>In the Lab, open a candidate and choose “Save to gallery”. It keeps the design, its score and where it came from.</p>
            <a className="btn btn--primary" href={href('lab')}>Open the Lab</a>
          </div>
        ) : (
          <ul className="gal-grid" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {items.map((it) => (
              <li key={it.id} className="gal">
                {safeImageUrl(it.thumbnail) ? <img src={safeImageUrl(it.thumbnail)} alt={`Drawing of ${it.name}`} /> : <div className="gal__ph" />}
                <div className="gal__body">
                  <input className="input" aria-label="Invention name" defaultValue={it.name} style={{ fontWeight: 600 }}
                    onBlur={async (e) => { if (e.target.value !== it.name) { await (await getDb()).updateInvention(it.id, { name: e.target.value }); void reload(); } }} />
                  <div className="faint" style={{ fontSize: 'var(--fs-xs)' }}>{title(it.challengeId)} · {new Date(it.createdAt).toLocaleDateString()}</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span className="num">{fmtFit(it.summary.fitness)}</span>
                    {it.summary.success ? <span className="badge badge--good"><Icon name="check" />Solved</span> : <span className="badge">Not solved</span>}
                    <span className="badge">{it.summary.physical.partCount} parts</span>
                    <span className="badge">{fmtSi(it.summary.physical.mass)} kg</span>
                    {it.lineage.length > 0 && <span className="badge">{it.lineage.length} ancestors</span>}
                  </div>
                  <textarea className="input" aria-label="Notes" placeholder="Notes" defaultValue={it.notes} style={{ minHeight: 54 }}
                    onBlur={async (e) => { if (e.target.value !== it.notes) await (await getDb()).updateInvention(it.id, { notes: e.target.value }); }} />
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn--sm" disabled={!services} title="Add this design to the next generation of the running experiment"
                      onClick={() => { services?.experiment.inject([it.genome]); useLab.getState().setChallengeId(it.challengeId); showToast('Added to the next generation.'); navigate('lab'); }}>
                      <Icon name="lab" />Use in Lab
                    </button>
                    <button type="button" className="btn btn--sm" onClick={() => download(`${it.name.replace(/[^\w-]+/g, '_')}.genome.json`, JSON.stringify(it.genome, null, 2))}><Icon name="download" />Genome</button>
                    <button type="button" className="btn btn--sm btn--danger" onClick={async () => { if (confirm(`Delete “${it.name}”?`)) { await (await getDb()).inventions.delete(it.id); void reload(); } }}><Icon name="trash" />Delete</button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
