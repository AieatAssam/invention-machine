import type {
  ChallengePack, ChallengeSpec, EngineState, EvolutionConfig, GenerationStats, Genome, IntegrityFlag,
  LineageRecord, PhysicalSummary,
} from '@/core';

export type PerfModeSetting = 'battery' | 'balanced' | 'max';

export interface ExperimentRecord {
  id: string;
  name: string;
  challengeId: string;
  config: EvolutionConfig;
  perfMode: PerfModeSetting;
  robust: boolean;
  difficulty?: string;
  /** Branch parent experiment id (null for a root experiment). */
  parentId: string | null;
  /** Generation of the parent's checkpoint this branch started from. */
  branchedFromGeneration?: number;
  status: 'running' | 'paused' | 'stopped' | 'complete';
  createdAt: number;
  updatedAt: number;
  /** Per-generation statistics (compact; full populations live in checkpoints). */
  history: GenerationStats[];
  bestFitness: number;
  bestGenomeId?: string;
  notes?: string;
}

export interface CheckpointRecord {
  id: string;
  experimentId: string;
  generation: number;
  createdAt: number;
  /** Approximate serialized size in bytes (used for quota-aware pruning). */
  bytes: number;
  state: EngineState;
}

/** EvalResult without the heavy parts (no replay, no behaviour arrays needed for display). */
export interface InventionSummary {
  fitness: number;
  fitnessWorst: number;
  valid: boolean;
  success: boolean;
  integrity: IntegrityFlag[];
  objectives: Record<string, number>;
  normalized: Record<string, number>;
  penalties: Record<string, number>;
  metrics: Record<string, number>;
  physical: PhysicalSummary;
}

export interface InventionRecord {
  id: string;
  name: string;
  genome: Genome;
  challengeId: string;
  summary: InventionSummary;
  /** PNG/JPEG data URL. */
  thumbnail?: string;
  tags: string[];
  /** Ancestry records (nearest first) when known. */
  lineage: LineageRecord[];
  notes: string;
  experimentId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CustomChallengeRecord {
  id: string;
  spec: ChallengeSpec;
  source: 'user' | 'import';
  createdAt: number;
  updatedAt: number;
}

export interface PackRecord {
  id: string;
  pack: ChallengePack;
  importedAt: number;
}

export interface AppSettings {
  perfMode: PerfModeSetting;
  /** 'system' follows prefers-reduced-motion. */
  motion: 'system' | 'reduce' | 'full';
  animatePreviews: boolean;
  /** Save a checkpoint every N generations (0 = never). */
  checkpointEvery: number;
  maxCheckpointsPerExperiment: number;
  lastChallengeId?: string;
  /** Show the "?mock"/dev diagnostics strip. */
  showDiagnostics: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  perfMode: 'balanced',
  motion: 'system',
  animatePreviews: true,
  checkpointEvery: 10,
  maxCheckpointsPerExperiment: 5,
  showDiagnostics: false,
};

export interface SettingRow { key: string; value: unknown }

export const SNAPSHOT_FORMAT = 'invention-machine-snapshot' as const;

export interface LabSnapshot {
  format: typeof SNAPSHOT_FORMAT;
  version: 1;
  schemaVersion: number;
  exportedAt: number;
  experiments: ExperimentRecord[];
  checkpoints: CheckpointRecord[];
  inventions: InventionRecord[];
  challenges: CustomChallengeRecord[];
  packs: PackRecord[];
  settings: Partial<AppSettings>;
}
