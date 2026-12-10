import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Tabs, TabPanel } from '../components/controls';
import { Panel, Splitter } from '../components/Panel';
import { useLab } from '../state/labStore';
import { useUi, type AnalyticsTab, type MobileTab, type SideTab } from '../state/uiStore';
import { ArchiveView, DiversityView, LineageView, ProgressView, StatsView } from './Analytics';
import { BestCard } from './BestCard';
import { ExperimentControls } from './ExperimentControls';
import { FeaturedViewport } from './FeaturedViewport';
import { Inspector } from './Inspector';
import { LabBar } from './LabBar';
import { PopulationGrid } from './PopulationGrid';
import { ResumeBanner } from './ResumeBanner';

const MOBILE_Q = '(max-width: 760px)';
function useIsMobile(): boolean {
  return useSyncExternalStore(
    (cb) => { const m = matchMedia(MOBILE_Q); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
    () => matchMedia(MOBILE_Q).matches,
    () => false,
  );
}

export function LabScreen() {
  const mobile = useIsMobile();
  return (
    <div className="lab">
      <h1 className="sr-only">Lab</h1>
      <LabBar />
      <ResumeBanner />
      {mobile ? <MobileLab /> : <DesktopLab />}
    </div>
  );
}

function archiveLabel(alg: string) { return alg === 'map-elites' ? 'Elite map' : 'Trade-offs'; }

function DesktopLab() {
  const ui = useUi();
  const alg = useLab((s) => s.config.algorithm);
  const popCount = useLab((s) => s.report?.population.length ?? 0);
  const gridRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const analyticsTabs: { id: AnalyticsTab; label: string }[] = [
    { id: 'progress', label: 'Fitness' }, { id: 'diversity', label: 'Diversity' }, { id: 'map', label: archiveLabel(alg) }, { id: 'lineage', label: 'Lineage' }, { id: 'stats', label: 'Statistics' },
  ];
  const sideTabs: { id: SideTab; label: string }[] = [{ id: 'best', label: 'Candidate' }, { id: 'inspect', label: 'Inspector' }, { id: 'setup', label: 'Setup' }];
  const gridH = () => gridRef.current?.getBoundingClientRect().height ?? 800;
  const bottomW = () => bottomRef.current?.getBoundingClientRect().width ?? 1000;

  return (
    <div ref={gridRef} className="lab__grid" data-side={ui.sideCollapsed ? 'collapsed' : 'open'} data-bottom={ui.bottomCollapsed ? 'collapsed' : 'open'}
      style={{ ['--side-w' as string]: `${ui.sideW}px`, ['--top-h' as string]: `${ui.topH}%` }}>
      <section className="lab__view" aria-label="Featured candidate viewport"><FeaturedViewport /></section>
      <Splitter orientation="vertical" className="lab__vs" label="Resize side panel" value={ui.sideW} min={300} max={640} invert onChange={(v) => ui.setLayout({ sideW: v })} />
      <Splitter orientation="horizontal" className="lab__hs" label="Resize viewport height" value={ui.topH} min={30} max={80} step={16}
        pxToUnit={100 / gridH()} onChange={(v) => ui.setLayout({ topH: v, bottomCollapsed: false })} />
      <div ref={bottomRef} className="lab__bottom" data-collapsed={ui.bottomCollapsed} style={{ ['--pop-w' as string]: `${ui.popW}%` }}>
        {ui.bottomCollapsed ? (
          <div className="panel" style={{ flexDirection: 'row', alignItems: 'center', padding: '0 12px', gap: 8 }}>
            <span className="panel__title">Population and analytics</span>
            <button type="button" className="btn btn--ghost btn--sm" style={{ marginLeft: 'auto' }} aria-expanded="false" onClick={() => ui.setLayout({ bottomCollapsed: false })}><Icon name="up" />Expand</button>
          </div>
        ) : (
          <>
            <Panel title="Population" id="pop" flush meta={<span className="num">{popCount}</span>} collapsible collapsed={false} onCollapse={() => ui.setLayout({ bottomCollapsed: true })}>
              <PopulationGrid />
            </Panel>
            <Splitter orientation="vertical" label="Resize population panel" value={ui.popW} min={25} max={70} pxToUnit={100 / bottomW()} onChange={(v) => ui.setLayout({ popW: v })} />
            <section className="panel" aria-label="Analytics">
              <Tabs idBase="an" label="Analytics" tabs={analyticsTabs} value={ui.analyticsTab} onChange={ui.setAnalyticsTab} />
              <TabPanel idBase="an" id={ui.analyticsTab} className={`panel__body${ui.analyticsTab === 'lineage' ? ' panel__body--flush' : ''}`}>
                <AnalyticsBody tab={ui.analyticsTab} />
              </TabPanel>
            </section>
          </>
        )}
      </div>
      <aside className="lab__side" aria-label="Candidate details and setup">
        {ui.sideCollapsed ? (
          <div className="side-collapsed">
            <button type="button" className="btn btn--ghost btn--icon" aria-label="Expand side panel" aria-expanded="false" onClick={() => ui.setLayout({ sideCollapsed: false })}><Icon name="collapseLeft" /></button>
            <span>Candidate · Inspector · Setup</span>
          </div>
        ) : (
          <section className="panel" style={{ height: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'stretch' }}>
              <div style={{ flex: 1, minWidth: 0 }}><Tabs idBase="side" label="Side panel" tabs={sideTabs} value={ui.sideTab} onChange={ui.setSideTab} /></div>
              <button type="button" className="btn btn--ghost btn--icon" style={{ borderBottom: '1px solid var(--rule)', borderRadius: 0, minHeight: 35 }} aria-label="Collapse side panel" aria-expanded="true" onClick={() => ui.setLayout({ sideCollapsed: true })}><Icon name="collapseRight" /></button>
            </div>
            <TabPanel idBase="side" id={ui.sideTab} className="panel__body">
              {ui.sideTab === 'best' ? <BestCard /> : ui.sideTab === 'inspect' ? <Inspector /> : <ExperimentControls />}
            </TabPanel>
          </section>
        )}
      </aside>
    </div>
  );
}

function AnalyticsBody({ tab }: { tab: AnalyticsTab }) {
  switch (tab) {
    case 'progress': return <ProgressView />;
    case 'diversity': return <DiversityView />;
    case 'map': return <ArchiveView />;
    case 'lineage': return <LineageView />;
    case 'stats': return <StatsView />;
  }
}

const MOBILE_TABS: { id: MobileTab; label: string; icon: IconName }[] = [
  { id: 'population', label: 'Population', icon: 'population' },
  { id: 'best', label: 'Candidate', icon: 'trophy' },
  { id: 'progress', label: 'Charts', icon: 'chart' },
  { id: 'lineage', label: 'Lineage', icon: 'tree' },
  { id: 'inspect', label: 'Inspect', icon: 'inspect' },
  { id: 'setup', label: 'Setup', icon: 'sliders' },
];

function MobileLab() {
  const tab = useUi((s) => s.mobileTab);
  const setTab = useUi((s) => s.setMobileTab);
  const alg = useLab((s) => s.config.algorithm);
  let body: ReactNode;
  switch (tab) {
    case 'population': body = <PopulationGrid compact />; break;
    case 'best': body = <div className="panel__body"><BestCard /></div>; break;
    case 'progress': body = <div className="panel__body charts-stack"><ProgressView /><DiversityView /><div><ArchiveView /></div><StatsView /></div>; break;
    case 'lineage': body = <div style={{ height: '100%' }}><LineageView /></div>; break;
    case 'inspect': body = <div className="panel__body"><Inspector /></div>; break;
    case 'setup': body = <div className="panel__body"><ExperimentControls /></div>; break;
  }
  void alg;
  return (
    <div className="lab__grid">
      <section className="lab__view" aria-label="Featured candidate viewport"><FeaturedViewport /></section>
      <div className="lab__mobile" role="tabpanel" id={`m-panel-${tab}`} aria-labelledby={`m-tab-${tab}`} style={{ overflowY: 'auto' }}>{body}</div>
      <nav className="mtabs" role="tablist" aria-label="Lab panels">
        {MOBILE_TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`m-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`m-panel-${t.id}`} onClick={() => setTab(t.id)}>
            <Icon name={t.icon} />{t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
