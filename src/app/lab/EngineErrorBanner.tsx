import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { useServices } from '../services/context';
import { resumeExperiment, startExperiment } from '../state/labActions';
import { useLab } from '../state/labStore';
import { useUi } from '../state/uiStore';
import { getDb } from '../state/persistence';

/**
 * Engine failure, made visible (H4): the reason in plain text (not only in a tooltip), announced as an
 * alert, with ways out — retry (from the last checkpoint when there is one), retry with a single
 * worker (Battery mode), or reload the page.
 */
export function EngineErrorBanner() {
  const services = useServices();
  const status = useLab((s) => s.status);
  const message = useLab((s) => s.statusMessage);
  const experimentId = useLab((s) => s.experimentId);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => { if (status !== 'error') setDismissed(false); }, [status]);
  if (status !== 'error' || dismissed) return null;

  const retry = async (battery: boolean) => {
    if (!services) return;
    setBusy(true);
    try {
      if (battery) { useLab.getState().setPerfMode('battery'); services.experiment.setPerfMode('battery'); }
      const cp = experimentId ? await getDb().then((db) => db.latestCheckpoint(experimentId)).catch(() => undefined) : undefined;
      if (experimentId && cp) await resumeExperiment(services, experimentId);
      else await startExperiment(services);
    } catch (e) {
      useUi.getState().showToast(`Retry failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };

  return (
    <div ref={ref} className="notice notice--bad engine-error" role="alert" aria-label="Engine error">
      <Icon name="warn" />
      <div className="engine-error__text">
        <strong>The simulation engine stopped.</strong>{' '}
        <span className="engine-error__reason">{message || 'An evaluation failed and the experiment could not continue.'}</span>
        <span className="engine-error__hint"> Your run so far is kept; retrying continues from its last checkpoint.</span>
      </div>
      <div className="engine-error__actions">
        <button type="button" className="btn btn--primary btn--sm" disabled={busy || !services} onClick={() => void retry(false)}><Icon name="reset" />Retry</button>
        <button type="button" className="btn btn--sm" disabled={busy || !services} onClick={() => void retry(true)} title="Retry with one worker (Battery mode): slower but lighter on memory and CPU">Retry in Battery mode</button>
        <button type="button" className="btn btn--sm" onClick={() => location.reload()}>Reload page</button>
        <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Dismiss engine error" onClick={() => setDismissed(true)}><Icon name="close" /></button>
      </div>
    </div>
  );
}
