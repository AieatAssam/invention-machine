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
let applyUpdate: (() => void) | null = null;
const updateListeners = new Set<() => void>();
void registerServiceWorker({
  onOfflineReady: () => useUi.getState().showToast('Ready to work offline.'),
  onUpdate: (apply) => { applyUpdate = apply; updateListeners.forEach((l) => l()); },
  onError: (e) => console.warn('Service worker registration failed', e),
});

function UpdatePrompt() {
  const [ready, setReady] = useState(applyUpdate !== null);
  useEffect(() => { const l = () => setReady(true); updateListeners.add(l); return () => { updateListeners.delete(l); }; }, []);
  if (!ready) return null;
  return (
    <div className="notice notice--info update-banner" role="alert">
      <span style={{ flex: 1 }}>A new version of Invention Machine is available.</span>
      <button type="button" className="btn btn--primary btn--sm" onClick={() => applyUpdate?.()}>Reload to update</button>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setReady(false)}>Later</button>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App renderers={renderers} />
    <UpdatePrompt />
  </StrictMode>,
);
