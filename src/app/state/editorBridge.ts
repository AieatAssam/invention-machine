/**
 * Lazy bridge to src/editor (Workshop + Challenge editor). The editor is code-split, so the app
 * never imports it statically: everything goes through `loadEditor()`, which resolves the same
 * module instance the editor screens use (so hand-off stores are shared).
 */
import type { ComponentType } from 'react';
import type { Genome } from '@/core';
import type { LabHandoff, WorkshopHandoff } from '@/editor';
import type { EditorHostProps } from '../screens/ExternalModule';

export interface EditorModule {
  Workshop?: ComponentType<EditorHostProps>;
  ChallengeEditor?: ComponentType<EditorHostProps>;
  openInWorkshop?: (genome: Genome, challengeId: string | null, origin?: WorkshopHandoff['origin'], extra?: Partial<WorkshopHandoff>) => void;
  consumeLabHandoff?: () => LabHandoff | null;
}

const modules = import.meta.glob<EditorModule>('../../editor/index.ts');
let loaded: EditorModule | null = null;

export const editorAvailable = (): boolean => !!modules['../../editor/index.ts'];
/** True once the editor chunk has been loaded in this page (only then can it have left a hand-off). */
export const editorLoaded = (): boolean => loaded !== null;

export async function loadEditor(): Promise<EditorModule | null> {
  if (loaded) return loaded;
  const load = modules['../../editor/index.ts'];
  if (!load) return null;
  loaded = await load();
  return loaded;
}

/** Open a genome in the Invention Workshop (falls back to the plain route if the editor is missing). */
export async function editInWorkshop(genome: Genome, challengeId: string | null, origin: WorkshopHandoff['origin'], extra: Partial<WorkshopHandoff> = {}): Promise<void> {
  const m = await loadEditor().catch(() => null);
  if (m?.openInWorkshop) m.openInWorkshop(genome, challengeId, origin, extra);
  else location.hash = extra.inventionId ? `#/workshop?invention=${encodeURIComponent(extra.inventionId)}` : '#/workshop';
}

/** The pending Lab hand-off from the editor tools, if the editor has been used in this page. */
export async function takeLabHandoff(): Promise<LabHandoff | null> {
  if (!loaded) return null;
  return loaded.consumeLabHandoff?.() ?? null;
}
