/**
 * Per-route error boundary (M2): one bad record or a bug in one screen must never blank the
 * whole app. The fallback keeps the navigation rail usable and offers recovery: retry the
 * route, reload, export all data (so nothing is lost), and — as a last resort — reset only
 * the store(s) that route reads.
 */
import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import type { LabDb } from '@/persist';
import type { RouteName } from '../router';
import { getDb } from '../state/persistence';

type DbStore = 'experiments' | 'checkpoints' | 'inventions' | 'challenges' | 'packs' | 'settings';

export interface RouteReset {
  label: string;
  /** What will be deleted, in plain words. */
  detail: string;
  stores: readonly DbStore[];
  /** localStorage keys removed too (drafts). */
  localKeys?: readonly string[];
}

/** What "reset this store" means on each route. Routes without stored data get none. */
export const ROUTE_RESETS: Partial<Record<RouteName, RouteReset>> = {
  lab: { label: 'Reset saved runs', detail: 'every saved experiment and checkpoint', stores: ['experiments', 'checkpoints'] },
  gallery: { label: 'Reset the gallery', detail: 'every saved invention', stores: ['inventions'] },
  challenges: { label: 'Reset my challenges', detail: 'your custom challenges and imported packs', stores: ['challenges', 'packs'] },
  editor: { label: 'Discard the editor draft', detail: 'the unsaved challenge-editor draft (saved challenges are kept)', stores: [], localKeys: ['im.editor.draft.v1'] },
  workshop: { label: 'Discard the workshop draft', detail: 'the unsaved workshop draft (gallery inventions are kept)', stores: [], localKeys: ['im.workshop.draft.v1'] },
  settings: { label: 'Reset settings', detail: 'your settings (back to defaults)', stores: ['settings'] },
};

interface Props {
  route: RouteName;
  children: ReactNode;
  /** Injected in tests. */
  openDb?: () => Promise<LabDb>;
}
interface State { error: Error | null; attempt: number }

export class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.warn(`[${this.props.route}] screen crashed; showing recovery options`, error, info.componentStack);
  }

  private retry = () => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));

  render() {
    if (!this.state.error) return <RouteKey key={this.state.attempt}>{this.props.children}</RouteKey>;
    return <RecoveryPanel route={this.props.route} error={this.state.error} onRetry={this.retry} openDb={this.props.openDb ?? getDb} />;
  }
}

function RouteKey({ children }: { children: ReactNode }) { return <>{children}</>; }

function RecoveryPanel({ route, error, onRetry, openDb }: { route: RouteName; error: Error; onRetry: () => void; openDb: () => Promise<LabDb> }) {
  const reset = ROUTE_RESETS[route];
  const [msg, setMsg] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const exportData = async () => {
    setBusy(true);
    try {
      const json = await (await openDb()).exportJson();
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `invention-machine-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMsg('Exported all your data to a JSON file.');
    } catch (e) {
      setMsg(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };

  const doReset = async () => {
    if (!reset) return;
    setBusy(true);
    try {
      if (reset.stores.length) await (await openDb()).clearStores(reset.stores);
      for (const k of reset.localKeys ?? []) { try { localStorage.removeItem(k); } catch { /* storage blocked */ } }
      setConfirming(false);
      setMsg(`Done: removed ${reset.detail}.`);
      onRetry();
    } catch (e) {
      setMsg(`Reset failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };

  return (
    <div className="page">
      <div className="page__body">
        <section className="boot__card route-error" role="alert" aria-labelledby="route-error-h">
          <h1 id="route-error-h">This screen ran into a problem</h1>
          <p className="muted">The rest of the lab still works — use the navigation, or try one of these. Your data has not been changed.</p>
          <p className="faint mono route-error__detail">{error.message.slice(0, 300) || error.name}</p>
          <div className="route-error__actions">
            <button type="button" className="btn btn--primary" disabled={busy} onClick={onRetry}>Try again</button>
            <button type="button" className="btn" disabled={busy} onClick={() => window.location.reload()}>Reload the page</button>
            <button type="button" className="btn" disabled={busy} onClick={() => void exportData()}>Export my data</button>
            {reset && !confirming && <button type="button" className="btn btn--danger" disabled={busy} onClick={() => setConfirming(true)}>{reset.label}…</button>}
          </div>
          {reset && confirming && (
            <div className="notice notice--bad" style={{ marginTop: 12 }}>
              <span style={{ flex: 1 }}>This permanently deletes {reset.detail} from this browser. Export your data first if you may want it back.</span>
              <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => void doReset()}>Delete and retry</button>
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
            </div>
          )}
          {msg && <p role="status" className="muted" style={{ marginTop: 12 }}>{msg}</p>}
        </section>
      </div>
    </div>
  );
}
