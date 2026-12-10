/**
 * Lazily mounts components owned by src/editor (Workshop / Challenge editor).
 * Uses import.meta.glob so the app builds whether or not src/editor exists yet.
 * Contract for src/editor/index.ts:
 *   export function Workshop(props: EditorHostProps): JSX.Element
 *   export function ChallengeEditor(props: EditorHostProps): JSX.Element
 */
import { lazy, Suspense, useMemo, type ComponentType } from 'react';
import { useServices } from '../services/context';
import type { Route } from '../router';
import { editorAvailable, loadEditor } from '../state/editorBridge';
import type { EditorHostProps } from '../hostTypes';

export type { EditorHostProps };

const lazyCache = new Map<string, ComponentType<EditorHostProps>>();

export function ExternalModule({ exportName, title, description, route }: { exportName: 'Workshop' | 'ChallengeEditor'; title: string; description: string; route: Route }) {
  const services = useServices();
  const Comp = useMemo(() => {
    if (!editorAvailable()) return null;
    // One lazy component per export for the whole session: re-creating it on every mount
    // would show the loading placeholder again each time the user returns to the screen.
    let C = lazyCache.get(exportName);
    if (!C) {
      C = lazy(async () => {
        const mod = (await loadEditor()) ?? {};
        const E: ComponentType<EditorHostProps> | undefined = mod[exportName];
        return { default: E ?? ((() => <Placeholder title={title} description={description} note={`src/editor does not export ${exportName} yet.`} />) as ComponentType<EditorHostProps>) };
      });
      lazyCache.set(exportName, C);
    }
    return C;
  }, [exportName, title, description]);

  if (!Comp) return <Placeholder title={title} description={description} note="This tool is still being built." />;
  return (
    <Suspense fallback={<Placeholder title={title} description={description} note="Loading…" loading />}>
      <Comp services={services} route={route} />
    </Suspense>
  );
}

function Placeholder({ title, description, note, loading }: { title: string; description: string; note: string; loading?: boolean }) {
  return (
    <div className="page">
      <header className="page__head"><div><h1 className="page__title">{title}</h1><p className="page__sub">{description}</p></div></header>
      <div className="page__body">
        <div className="empty">
          {loading && <div className="loader-line" style={{ width: '100%' }} />}
          <h2>{note}</h2>
          <p>Meanwhile, evolve designs in the Lab and save the ones you like to the Gallery.</p>
          <a className="btn" href="#/lab">Open the Lab</a>
        </div>
      </div>
    </div>
  );
}
