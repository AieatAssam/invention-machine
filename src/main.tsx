import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/ibm-plex-sans';
import '@fontsource-variable/jetbrains-mono';
import { App } from './app/App';

// Renderer injection point: once src/viz is ready, pass
//   renderers={{ main: (host, opts) => new LabViewport(host, opts), mini: thumbnailRenderer }}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
