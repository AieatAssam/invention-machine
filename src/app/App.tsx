import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BrandMark, Icon, type IconName } from './components/Icon';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import { useFocusTrap } from './components/focusTrap';
import { LabScreen } from './lab/LabScreen';
import { href, ROUTES, useRoute, type Route } from './router';
import { ChallengesScreen } from './screens/ChallengesScreen';
import { CompareScreen } from './screens/CompareScreen';
import { DocsScreen } from './screens/DocsScreen';
import { ExternalModule } from './screens/ExternalModule';
import { GalleryScreen } from './screens/GalleryScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { RenderersProvider, ServicesProvider, useServicesState } from './services/context';
import { mockRequested, resolveServices, type ServicesState } from './services/resolve';
import { connectServices } from './state/labActions';
import { useLab } from './state/labStore';
import { getDb } from './state/persistence';
import { useUi } from './state/uiStore';
import type { Renderers } from './viewport/types';
import './styles/app.css';
import './styles/lab.css';

export interface AppProps {
  /** Inject the Three.js viewport / mini renderer (src/viz). Defaults to the Canvas2D stand-in. */
  renderers?: Renderers;
  /** Override service resolution (tests, storybook-like harnesses). */
  services?: ServicesState;
}

export function App({ renderers, services: injected }: AppProps) {
  const [services, setServices] = useState<ServicesState>(injected ?? { state: 'loading' });

  useEffect(() => {
    if (injected) return;
    let alive = true;
    void resolveServices().then((s) => alive && setServices(s));
    return () => { alive = false; };
  }, [injected]);

  useEffect(() => {
    if (services.state !== 'ready') return;
    return connectServices(services.services);
  }, [services]);

  // restore settings
  useEffect(() => {
    void getDb().then((db) => db.getSettings()).then((s) => {
      useUi.getState().setSettings(s);
      useLab.getState().setPerfMode(s.perfMode);
    }).catch(() => undefined);
  }, []);

  return (
    <ServicesProvider value={services}>
      <RenderersProvider value={renderers}>
        <Shell />
      </RenderersProvider>
    </ServicesProvider>
  );
}

function Shell() {
  const route = useRoute();
  const drawerOpen = useUi((s) => s.drawerOpen);
  const setDrawer = useUi((s) => s.setDrawer);
  const toast = useUi((s) => s.toast);
  const mainRef = useRef<HTMLElement>(null);
  const label = ROUTES.find((r) => r.name === route.name)?.label ?? 'Lab';

  useEffect(() => { document.title = `${label} · Invention Machine`; setDrawer(false); }, [label, setDrawer]);
  const drawerRef = useRef<HTMLElement>(null);
  const closeDrawer = useCallback(() => setDrawer(false), [setDrawer]);
  useFocusTrap(drawerRef, drawerOpen, closeDrawer, 'first');

  return (
    <div className="shell">
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>Skip to content</a>
      <nav className="rail" aria-label="Main">
        <div className="rail__brand" title="Invention Machine"><BrandMark /><span className="sr-only">Invention Machine</span></div>
        {ROUTES.slice(0, 6).map((r) => <NavLink key={r.name} route={r} current={route.name} />)}
        <div className="rail__spacer" />
        {ROUTES.slice(6).map((r) => <NavLink key={r.name} route={r} current={route.name} />)}
        <EngineBadge />
      </nav>
      {drawerOpen && (
        <>
          <div className="drawer-backdrop" onClick={() => setDrawer(false)} />
          <nav ref={drawerRef} className="drawer" aria-label="Main" role="dialog" aria-modal="true" tabIndex={-1}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <div className="mobile-top__brand"><BrandMark /><span>Invention Machine</span></div>
              <button type="button" className="btn btn--ghost btn--icon" style={{ marginLeft: 'auto' }} aria-label="Close navigation" onClick={() => setDrawer(false)}><Icon name="close" /></button>
            </div>
            {ROUTES.map((r) => (
              <a key={r.name} href={href(r.name)} aria-current={route.name === r.name ? 'page' : undefined}><Icon name={r.icon as IconName} />{r.label}</a>
            ))}
          </nav>
        </>
      )}
      <main id="main" ref={mainRef} tabIndex={-1} className="main" style={{ outline: 'none' }}>
        {route.name !== 'lab' && (
          <div className="mobile-top">
            <button type="button" className="btn btn--ghost btn--icon" aria-label="Open navigation" onClick={() => setDrawer(true)}><Icon name="menu" /></button>
            <div className="mobile-top__brand"><BrandMark /><span>{label}</span></div>
          </div>
        )}
        {/* one boundary per route (keyed): a crash in one screen never blanks the app */}
        <RouteErrorBoundary key={route.name} route={route.name}><Screen route={route} /></RouteErrorBoundary>
      </main>
      {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
    </div>
  );
}

function NavLink({ route, current }: { route: (typeof ROUTES)[number]; current: string }) {
  return (
    <a href={href(route.name)} aria-current={current === route.name ? 'page' : undefined}>
      <Icon name={route.icon as IconName} />{route.label}
    </a>
  );
}

function EngineBadge() {
  const s = useServicesState();
  const runStatus = useLab((x) => x.status);
  const runMessage = useLab((x) => x.statusMessage);
  const failed = s.state === 'ready' && runStatus === 'error';
  const state = failed ? 'error' : s.state === 'ready' ? (s.services.kind === 'mock' ? 'mock' : 'ok') : s.state === 'loading' ? 'loading' : 'offline';
  const text = failed ? 'error' : s.state === 'ready' ? (s.services.kind === 'mock' ? 'mock' : 'engine') : s.state === 'loading' ? 'loading' : 'offline';
  const title = s.state === 'unavailable' ? s.reason : failed ? `Engine error: ${runMessage ?? 'the experiment stopped'}` : `Engine: ${text}`;
  return (
    <div className="engine-badge" data-state={state} title={title}>
      <span className="dot" aria-hidden="true" />{text}
      {failed && <span className="sr-only">: {title}</span>}
    </div>
  );
}

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'lab': return <EngineGate><LabScreen /></EngineGate>;
    case 'challenges': return <EngineGate soft><ChallengesScreen /></EngineGate>;
    case 'workshop': return <ExternalModule exportName="Workshop" title="Workshop" description="Build or modify an invention by hand, then test it or seed evolution with it." route={route} />;
    case 'editor': return <ExternalModule exportName="ChallengeEditor" title="Challenge editor" description="Design a world, build rules and objectives; validate and share it as JSON." route={route} />;
    case 'gallery': return <GalleryScreen />;
    case 'compare': return <EngineGate soft><CompareScreen /></EngineGate>;
    case 'docs': return <DocsScreen />;
    case 'settings': return <SettingsScreen />;
  }
}

/** Shows a graceful "engine loading / unavailable" state. `soft` renders children anyway with a notice. */
function EngineGate({ children, soft }: { children: ReactNode; soft?: boolean }) {
  const s = useServicesState();
  if (s.state === 'ready') return <>{children}</>;
  const card = (
    <div className="boot__card" role="status" aria-live="polite">
      {s.state === 'loading' ? (
        <>
          <h1>Starting the engine…</h1>
          <p className="muted">Loading the physics simulator and worker pool.</p>
          <div className="loader-line" />
        </>
      ) : (
        <>
          <h1>The simulation engine isn’t available</h1>
          <p className="muted">{s.reason}</p>
          <p className="muted">You can still browse the docs, your gallery and settings.{import.meta.env.DEV && !mockRequested() ? ' In development, add “?mock” to the address to use simulated data.' : ''}</p>
        </>
      )}
    </div>
  );
  if (soft) return <div className="page"><div className="page__body">{card}</div></div>;
  return <div className="boot">{card}</div>;
}
