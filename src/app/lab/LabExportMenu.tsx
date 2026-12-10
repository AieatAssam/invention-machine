import { DISCLAIMER_SHORT, downloadFile, encodeReplay, encodeSnapshot, generationHistoryToCsv, MIME, replayToGlb, resultRow, resultsToCsv } from '@/export';
import type { EvolutionConfig } from '@/core';
import { MenuButton } from '../components/MenuButton';
import { useServices } from '../services/context';
import { selectChallenge, selectFeatured, useLab } from '../state/labStore';
import { useUi } from '../state/uiStore';

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

/** Lab exports: experiment snapshot, CSV tables, featured replay (.imrp) and its animated GLB. */
export function LabExportMenu({ className }: { className?: string }) {
  const services = useServices();
  const spec = useLab(selectChallenge);
  const featured = useLab(selectFeatured);
  // only whether there is any history: subscribing to the array re-rendered this menu every generation
  const hasHistory = useLab((s) => s.history.length > 0);
  const report = useLab((s) => s.report);
  const showToast = useUi((s) => s.showToast);
  const base = spec?.id ?? 'lab';
  const guard = async (f: () => Promise<void> | void) => { try { await f(); } catch (e) { showToast(`Export failed: ${e instanceof Error ? e.message : String(e)}`); } };

  return (
    <MenuButton label="Export" icon="download" className={className ?? 'btn btn--sm'} items={[
      {
        label: 'Experiment snapshot (.imsn)', hint: 'challenge, config, full population — re-importable', disabled: !services || !spec || !hasHistory,
        onSelect: () => guard(() => {
          const st = services!.experiment.snapshot();
          if (!st || !spec) throw new Error('No run to export yet.');
          const bytes = encodeSnapshot({ challenge: spec, config: { ...st.config } as EvolutionConfig & Record<string, unknown>, engineState: st, meta: { name: `${spec.title} · gen ${st.generation}`, app: 'invention-machine', exportedAt: new Date().toISOString() } });
          downloadFile(`${base}-gen${st.generation}-${stamp()}.imsn`, bytes, MIME.snapshot);
        }),
      },
      {
        label: 'Generation history (CSV)', hint: 'one row per generation', disabled: !hasHistory,
        onSelect: () => guard(() => { downloadFile(`${base}-history-${stamp()}.csv`, generationHistoryToCsv(useLab.getState().history), MIME.csv); }),
      },
      {
        label: 'Population results (CSV)', hint: 'current generation, every candidate', disabled: !report,
        onSelect: () => guard(() => {
          if (!report) return;
          downloadFile(`${base}-gen${report.stats.generation}-population.csv`, resultsToCsv(report.population.map((i, k) => resultRow(i, { rank: k + 1, generation: report.stats.generation }))), MIME.csv);
        }),
      },
      {
        label: 'Replay of featured (.imrp)', hint: 'compact recording of the run shown', disabled: !services || !featured || !spec,
        onSelect: () => guard(async () => {
          const r = await services!.recordReplay(featured!.genome, spec!.id);
          downloadFile(`${base}-${featured!.genome.id.slice(0, 10)}.imrp`, encodeReplay(r), MIME.replay);
        }),
      },
      {
        label: 'Animated 3D model (.glb)', hint: 'featured replay, opens in any glTF viewer', disabled: !services || !featured || !spec,
        onSelect: () => guard(async () => {
          const r = await services!.recordReplay(featured!.genome, spec!.id);
          downloadFile(`${base}-${featured!.genome.id.slice(0, 10)}.glb`, replayToGlb(r), MIME.glb);
        }),
      },
    ]} footer={<span>{DISCLAIMER_SHORT}</span>} />
  );
}
