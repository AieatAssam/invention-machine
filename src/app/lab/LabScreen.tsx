import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Tabs, TabPanel } from '../components/controls';
import { Panel, Splitter } from '../components/Panel';
import { navigate, useRoute } from '../router';
import { useServices } from '../services/context';
import { takeLabHandoff } from '../state/editorBridge';
import { useLab } from '../state/labStore';
import { useUi, type AnalyticsTab, type MobileTab, type SideTab } from '../state/uiStore';
import { ArchiveView, DiversityView, LineageView, ProgressView, StatsView } from './Analytics';
import { BestCard } from './BestCard';
import { ExperimentControls } from './ExperimentControls';
import { FeaturedViewport } from './FeaturedViewport';
import { GoalPanel } from './GoalPanel';
import { useGoalUi } from './goalState';
import { Inspector } from './Inspector';
import { LabBar } from './LabBar';
import { PopulationGrid } from './PopulationGrid';
import { ResumeBanner } from './ResumeBanner';
import { EngineErrorBanner, InfrastructureNotice } from './EngineErrorBanner';
import { useIsMobile } from './useIsMobile';
import { LabLanding } from './LabLanding';
import { LabExportMenu } from './LabExportMenu';

/** Show the first-open landing: nothing has run (or been opened) yet in this session. */
function useLanding(): boolean {
  return useLab((s) => s.status === 'idle' && s.history.length === 0 && !s.bestEver && !s.experimentId);
}

/** `#/lab?challenge=<id>` selects a challenge; a pending hand-off from the Workshop / editor is acknowledged. */
function useLabRouteParams() {
  const route = useRoute();
  const services = useServices();
  const want = route.name === 'lab' ? route.query.get('challenge') : null;
  useEffect(() => {
    if (!want) return;
    let alive = true;
    void (async () => {
      const lab = useLab.getState();
      if (!lab.challenges.some((c) => c.id === want) && services) {
        try { lab.setChallenges(await services.listChallenges()); } catch { /* keep the list */ }
      }
      if (!alive) return;
      const st = useLab.getState();
      const busy = st.status === 'running' || st.status === 'paused' || st.status === 'starting';
      if (st.challenges.some((c) => c.id === want)) {
        if (!busy) st.setChallengeId(want);
        else if (st.challengeId !== want) useUi.getState().showToast('An experiment is running on another challenge; stop it to switch.');
      } else useUi.getState().showToast(`Unknown challenge “${want}”.`);
      const h = await takeLabHandoff().catch(() => null);
      if (h && h.challengeId === want) {
        const n = h.seeds.length;
        useUi.getState().showToast(h.mode === 'inject'
          ? `${n} design${n === 1 ? '' : 's'} from the Workshop will join the next generation.`
          : `Started with ${n} seed design${n === 1 ? '' : 's'} from the Workshop.`);
      }
      navigate('lab', [], undefined, true);
    })();
    return () => { alive = false; };
  }, [want, services]);
}


export function LabScreen() {
  const mobile = useIsMobile();
  useLabRouteParams();
  return (
    <div className="lab">
      <h1 className="sr-only">Lab</h1>
      <LabBar />
      <EngineErrorBanner />
      <InfrastructureNotice />
      <ResumeBanner />
      {mobile ? <MobileLab /> : <DesktopLab />}
    </div>
  );
}

function archiveLabel(alg: string) { return alg === 'map-elites' ? 'Elite map' : 'Trade-offs'; }

function DesktopLab() {
  const ui = useUi();
  const alg = useLab((s) => s.config.algorithm);
  const popCount = useLab((s) => s.report?.population.length ?? s.early.length);
  const gridRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const analyticsTabs: { id: AnalyticsTab; label: string }[] = [
    { id: 'progress', label: 'Fitness' }, { id: 'diversity', label: 'Diversity' }, { id: 'map', label: archiveLabel(alg) }, { id: 'lineage', label: 'Lineage' }, { id: 'stats', label: 'Statistics' },
  ];
  const sideTabs: { id: SideTab; label: string }[] = [{ id: 'best', label: 'Candidate' }, { id: 'inspect', label: 'Inspector' }, { id: 'setup', label: 'Setup' }];
  const landing = useLanding();
  const gridH = () => gridRef.current?.getBoundingClientRect().height ?? 800;
  const bottomW = () => bottomRef.current?.getBoundingClientRect().width ?? 1000;

  return (
    <div ref={gridRef} className="lab__grid" data-side={ui.sideCollapsed ? 'collapsed' : 'open'} data-bottom={ui.bottomCollapsed ? 'collapsed' : 'open'}
      style={{ ['--side-w' as string]: `${ui.sideW}px`, ['--top-h' as string]: `${ui.topH}%` }}>
      <a className="skip-link" href="#lab-side" onClick={(e) => { e.preventDefault(); document.getElementById('lab-side')?.focus(); }}>Skip to candidate panel</a>
      <section className="lab__view" aria-label="Featured candidate viewport"><FeaturedViewport /></section>
      <Splitter orientation="vertical" className="lab__vs" label="Resize side panel" value={ui.sideW} min={300} max={640} invert onChange={(v) => ui.setLayout({ sideW: v })} />
      <Splitter orientation="horizontal" className="lab__hs" label="Resize viewport height" value={ui.topH} min={30} max={80} step={16}
        pxToUnit={100 / gridH()} onChange={(v) => ui.setLayout({ topH: v, bottomCollapsed: false })} />
      <div ref={bottomRef} className="lab__bottom" data-collapsed={landing || ui.bottomCollapsed} style={{ ['--pop-w' as string]: `${ui.popW}%` }}>
        {landing ? (
          <div className="panel lab__landing"><LabLanding /></div>
        ) : ui.bottomCollapsed ? (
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
      <aside className="lab__side" id="lab-side" tabIndex={-1} aria-label="Candidate details and setup">
        {ui.sideCollapsed ? (
          <div className="side-collapsed">
            <button type="button" className="btn btn--ghost btn--icon" aria-label="Expand side panel" aria-expanded="false" onClick={() => ui.setLayout({ sideCollapsed: false })}><Icon name="collapseLeft" /></button>
            <span>Candidate · Inspector · Setup</span>
          </div>
        ) : (
          <section className="panel" style={{ height: '100%' }}>
            <GoalPanel />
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

/** Matches the CSS short-screen block (lab.css): the lab scrolls as one page there. */
const SHORT_Q = '(max-width: 760px) and (max-height: 560px)';

const MOBILE_TABS: { id: MobileTab; label: string; icon: IconName }[] = [
  { id: 'goal', label: 'Goal', icon: 'info' },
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
  const landing = useLanding();
  // The goal of a newly opened challenge is shown once, automatically, on the phone.
  const challengeId = useLab((s) => s.challengeId);
  useEffect(() => {
    if (challengeId && useGoalUi.getState().markSeen(challengeId)) setTab('goal');
  }, [challengeId, setTab]);
  let body: ReactNode;
  switch (tab) {
    case 'goal': body = <div className="panel__body"><GoalPanel collapsible={false} /></div>; break;
    case 'population': body = <PopulationGrid compact />; break;
    case 'best': body = <div className="panel__body"><BestCard /></div>; break;
    case 'progress': body = <div className="panel__body charts-stack"><ProgressView /><DiversityView /><div><ArchiveView /></div><StatsView /></div>; break;
    case 'lineage': body = <div style={{ height: '100%' }}><LineageView /></div>; break;
    case 'inspect': body = <div className="panel__body"><Inspector /></div>; break;
    case 'setup': body = <div className="panel__body"><ExperimentControls /><div className="mobile-export"><LabExportMenu className="btn" /></div></div>; break;
  }
  if (landing && tab !== 'setup' && tab !== 'goal') body = <LabLanding compact />;
  void alg;
  const panelRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const open = (id: MobileTab) => {
    setTab(id);
    // short screens scroll the whole lab: bring the chosen panel into view under the drawing
    if (typeof matchMedia === 'function' && matchMedia(SHORT_Q).matches) {
      // scroll only the lab's own scroller (scrollIntoView would also nudge the page and push the header away)
      requestAnimationFrame(() => {
        const panel = panelRef.current, scroller = panel?.closest<HTMLElement>('.lab__grid');
        if (!panel || !scroller) return;
        scroller.scrollTop += panel.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      });
    }
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % MOBILE_TABS.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + MOBILE_TABS.length) % MOBILE_TABS.length;
    else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = MOBILE_TABS.length - 1;
    if (n < 0) return;
    e.preventDefault(); open(MOBILE_TABS[n].id); tabRefs.current[n]?.focus();
  };
  return (
    <div className="lab__grid">
      <section className="lab__view" aria-label="Featured candidate viewport"><FeaturedViewport /></section>
      <div ref={panelRef} className="lab__mobile" role="tabpanel" id={`m-panel-${tab}`} aria-labelledby={`m-tab-${tab}`} tabIndex={-1}>{body}</div>
      <nav className="mtabs" role="tablist" aria-label="Lab panels">
        {MOBILE_TABS.map((t, i) => (
          <button key={t.id} ref={(el) => { tabRefs.current[i] = el; }} type="button" role="tab" id={`m-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`m-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1} onClick={() => open(t.id)} onKeyDown={(e) => onTabKey(e, i)}>
            <Icon name={t.icon} />{t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
