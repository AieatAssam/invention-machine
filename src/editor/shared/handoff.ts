/**
 * Cross-screen hand-off between the Lab / Gallery and the editor tools.
 * Self-contained (no app-shell changes needed); the Lab can read
 * `useEditorHandoff.getState().lab` (or call `consumeLabHandoff()`) to select
 * the challenge of a seeded/injected run.
 */
import { create } from 'zustand';
import type { Genome } from '@/core';
import type { LabHandoff, ReferenceHandoff, WorkshopHandoff } from '@/app';

// the hand-off shapes are defined app-side (the app must not import the code-split editor)
export type { LabHandoff, ReferenceHandoff, WorkshopHandoff };

interface HandoffState {
  workshop: WorkshopHandoff | null;
  lab: LabHandoff | null;
  /** Genome sent back from the Workshop to the challenge editor as a reference invention. */
  reference: ReferenceHandoff | null;
  setWorkshop(h: WorkshopHandoff | null): void;
  setLab(h: LabHandoff | null): void;
  setReference(h: ReferenceHandoff | null): void;
}

export const useEditorHandoff = create<HandoffState>()((set) => ({
  workshop: null, lab: null, reference: null,
  setWorkshop: (workshop) => set({ workshop }),
  setLab: (lab) => set({ lab }),
  setReference: (reference) => set({ reference }),
}));

/** Open a genome in the Workshop (e.g. "Edit evolved invention" from the Lab or the Gallery). */
export function openInWorkshop(genome: Genome, challengeId: string | null, origin: WorkshopHandoff['origin'] = 'lab', extra: Partial<WorkshopHandoff> = {}): void {
  useEditorHandoff.getState().setWorkshop({ genome, challengeId, origin, ...extra });
  if (typeof location !== 'undefined') location.hash = challengeId ? `#/workshop?challenge=${encodeURIComponent(challengeId)}` : '#/workshop';
}

export function consumeWorkshopHandoff(): WorkshopHandoff | null {
  const h = useEditorHandoff.getState().workshop;
  if (h) useEditorHandoff.getState().setWorkshop(null);
  return h;
}

/** For the Lab: the most recent seed/inject request from the editor tools (cleared on read). */
export function consumeLabHandoff(): LabHandoff | null {
  const h = useEditorHandoff.getState().lab;
  if (h) useEditorHandoff.getState().setLab(null);
  return h;
}
