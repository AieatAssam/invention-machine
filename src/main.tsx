import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/ibm-plex-sans';
import '@fontsource-variable/jetbrains-mono';
import { App } from './app/App';
import { useUi } from './app/state/uiStore';
import { vizMiniRenderer, vizViewportFactory } from './app/services/vizRenderers';
import { registerServiceWorker } from './pwa';

const renderers = { main: vizViewportFactory, mini: vizMiniRenderer };

// ── service worker: offline-ready toast + in-app update prompt ──
// 'waiting': a new version is installed; reloading applies it (all tabs switch to it).
// 'switched': the update was applied in another tab, so this tab still runs the old code and
// its lazy chunks may be gone from the server — it should reload soon.
type UpdateState = { kind: 'waiting'; apply: () => void } | { kind: 'switched'; reload: () => void } | null;
let updateState: UpdateState = null;
const updateListeners = new Set<() => void>();
const setUpdate = (s: UpdateState) => { updateState = s; updateListeners.forEach((l) => l()); };
void registerServiceWorker({
  onOfflineReady: () => useUi.getState().showToast('Ready to work offline.'),
  onUpdate: (apply) => setUpdate({ kind: 'waiting', apply }),
  onControllerChange: (reload) => setUpdate({ kind: 'switched', reload }),
  onError: (e) => console.warn('Service worker registration failed', e),
});

function UpdatePrompt() {
  const [state, setState] = useState<UpdateState>(updateState);
  useEffect(() => { const l = () => setState(updateState); updateListeners.add(l); return () => { updateListeners.delete(l); }; }, []);
  if (!state) return null;
  return (
    <div className="notice notice--info update-banner" role="alert">
      <span style={{ flex: 1 }}>
        {state.kind === 'waiting'
          ? 'A new version of Invention Machine is available. Reloading updates every open tab.'
          : 'Invention Machine was updated in another tab. Reload this tab to keep working (a running experiment resumes from its last checkpoint).'}
      </span>
      <button type="button" className="btn btn--primary btn--sm" onClick={() => (state.kind === 'waiting' ? state.apply() : state.reload())}>Reload to update</button>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setState(null)}>Later</button>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App renderers={renderers} />
    <UpdatePrompt />
  </StrictMode>,
);
