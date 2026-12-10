import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { useServices } from '../services/context';
import { dismissResumable, findResumable, resumeExperiment } from '../state/labActions';
import { useLab } from '../state/labStore';
import { useUi } from '../state/uiStore';

/**
 * Offers to continue the experiment that was running (or paused) when the page
 * was last closed or reloaded, from its latest auto-checkpoint.
 */
export function ResumeBanner() {
  const services = useServices();
  const status = useLab((s) => s.status);
  const [offer, setOffer] = useState<{ id: string; name: string; generation: number } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!services) return;
    let alive = true;
    void findResumable().then((r) => {
      if (alive && r && services.experiment.status() === 'idle') setOffer({ id: r.experiment.id, name: r.experiment.name, generation: r.generation });
    });
    return () => { alive = false; };
  }, [services]);

  useEffect(() => { if (status !== 'idle' && !busy) setOffer(null); }, [status, busy]);

  if (!offer || !services) return null;
  const resume = async () => {
    setBusy(true);
    try { await resumeExperiment(services, offer.id); setOffer(null); } catch (e) {
      useUi.getState().showToast(`Could not resume: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };
  const dismiss = () => { void dismissResumable(offer.id); setOffer(null); };
  return (
    <div className="notice notice--info resume-banner" role="region" aria-label="Resume last experiment">
      <Icon name="info" />
      <span style={{ flex: 1 }}>
        <strong>Resume last experiment?</strong> {offer.name} was interrupted. Its last checkpoint is generation {offer.generation}.
      </span>
      <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void resume()}>Resume from checkpoint</button>
      <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={dismiss}>Dismiss</button>
    </div>
  );
}
