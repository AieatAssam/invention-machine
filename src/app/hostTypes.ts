/**
 * Types shared between the app shell and the lazily loaded editor tools (src/editor).
 * They live on the app side so the app never depends on the editor module (the editor is
 * code-split and reached only through `import.meta.glob` in state/editorBridge.ts); the
 * editor imports them through the app barrel, '@/app'.
 */
import type { Genome } from '@/core';
import type { LabServices } from './services/LabServices';
import type { Route } from './router';

/** Props every editor screen receives from ExternalModule. */
export interface EditorHostProps {
  services: LabServices | null;
  route: Route;
}

/** A genome sent to the Invention Workshop (from the Lab, the Gallery or the challenge editor). */
export interface WorkshopHandoff { genome: Genome; challengeId: string | null; origin: 'lab' | 'gallery' | 'editor'; inventionId?: string; label?: string; experiment?: string }
/** Seeds (or an injection) sent from the editor tools to the Lab. */
export interface LabHandoff { challengeId: string; seeds: Genome[]; mode: 'seed' | 'inject'; at: number }
/** Genome sent back from the Workshop to the challenge editor as a reference invention. */
export interface ReferenceHandoff { challengeId: string; genome: Genome; at: number }
