import { createContext, useContext } from 'react';
import { create } from 'zustand';
import type { ChallengeSpec, EvalResult, Frame, SceneDescription } from '@/core';
import type { ValidationIssue } from '@/challenge';
import type { LabServices } from '../shared/services';

export interface EdContext {
  services: LabServices | null;
  issues: ValidationIssue[];
  valid: boolean;
  /** Validation is pending (debounced). */
  checking: boolean;
  toast(msg: string): void;
  library: { builtIn: ChallengeSpec[]; custom: ChallengeSpec[] } | null;
  refreshLibrary(): void;
  /** Jump to a validation path (switches to the JSON tab and selects it). */
  gotoPath(path: string): void;
  setSim(sim: { scene: SceneDescription; frame: Frame | null } | null): void;
  /** Validate and save the current spec to "My challenges". */
  save(): Promise<boolean>;
}

export const EdCtx = createContext<EdContext | null>(null);
export function useEd(): EdContext {
  const c = useContext(EdCtx);
  if (!c) throw new Error('useEd outside the challenge editor');
  return c;
}

/** Last test-run results, shared by the Test tab and the objectives "auto-range" button. */
interface TestResults {
  baseline: EvalResult | null;
  reference: EvalResult | null;
  setBaseline(r: EvalResult | null): void;
  setReference(r: EvalResult | null): void;
}
export const useTestResults = create<TestResults>()((set) => ({
  baseline: null, reference: null,
  setBaseline: (baseline) => set({ baseline }),
  setReference: (reference) => set({ reference }),
}));

/** JSON tab navigation request (path to reveal). */
interface JsonNav { path: string | null; at: number; go(path: string): void }
export const useJsonNav = create<JsonNav>()((set) => ({ path: null, at: 0, go: (path) => set({ path, at: Date.now() }) }));
