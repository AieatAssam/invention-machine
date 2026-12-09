/**
 * Viz-local types. Everything here is optional sugar on top of the core
 * contracts in src/core/types/sim.ts — the renderer works with plain
 * SceneDescription data and degrades gracefully when the extras are absent.
 */
import type { SceneBody, SceneDescription, SceneJoint, Vec2 } from '../core';

/**
 * Optional render hints a scene producer MAY attach to a body.
 * (Proposed as optional additions to `SceneBody`; read defensively.)
 */
export interface SceneBodyHints {
  /** Gear tooth count (gears only). Estimated from the radius when absent. */
  teeth?: number;
}
/** Optional render hints a scene producer MAY attach to a joint. */
export interface SceneJointHints {
  /** Prismatic slide axis, unit vector in body A's local frame. */
  axis?: Vec2;
  /** Prismatic travel limits along the axis (m). */
  limits?: [number, number];
  /** Spring rest length / distance-joint length (m). */
  restLength?: number;
  /** Distance joint is a rope (max length only). */
  rope?: boolean;
  /** Motor torque/force limit — used to normalise the glow. */
  maxTorque?: number;
}
export type VizBody = SceneBody & SceneBodyHints;
export type VizJoint = SceneJoint & SceneJointHints;

export interface OverlayOptions {
  /** Joint reaction force gauges (log-scaled rings). */
  forces: boolean;
  /** Body velocity vectors. */
  velocities: boolean;
  /** Contact points + normal-force arrows. */
  contacts: boolean;
  /** Emit energy HUD data through onHud (and glow motors by |power|). */
  energy: boolean;
  /** Joint glyphs (pins, rails, springs…). */
  joints: boolean;
  /** Challenge regions. */
  regions: boolean;
  /** Mount anchor glyphs. */
  mounts: boolean;
  /** Engineering grid + metre ticks. */
  grid: boolean;
  /** Centre-of-mass marker + trail. */
  trails: boolean;
  /** Text labels (regions, mounts, labelled bodies, gear ratios). */
  labels: boolean;
  /** Separate collision layers in depth (false = flatten to one plane). */
  layers: boolean;
  /** Part colouring: material finish, or heat-map by speed / joint stress. */
  heat: 'none' | 'speed' | 'stress';
}

export const DEFAULT_OVERLAYS: OverlayOptions = {
  forces: false,
  velocities: false,
  contacts: true,
  energy: true,
  joints: true,
  regions: true,
  mounts: true,
  grid: true,
  trails: true,
  labels: true,
  layers: true,
  heat: 'none',
};

export type Quality = 'low' | 'medium' | 'high';

export interface PickResult { kind: 'body' | 'joint'; id: string; index: number }

/** Live HUD data, delivered by callback (never DOM). Object is reused between calls — copy what you keep. */
export interface HudData {
  time: number;
  kinetic: number;
  potential: number;
  elastic: number;
  actuatorEnergy: number;
  actuatorPower: number;
  /** Centre of mass of the machine (world). */
  com: Vec2;
  /** Peak joint reaction force in this frame (N). */
  peakJointForce: number;
  /** Fastest body speed in this frame (m/s). */
  maxSpeed: number;
  /** Count of joints flagged broken. */
  brokenJoints: number;
  /** Legend for log-scaled force glyphs: glyph size ∝ log10(1 + F / forceRef). */
  forceRef: number;
  /** Legend for velocity arrows: arrow length (m) per (m/s). */
  velocityScale: number;
}

export type SceneLike = SceneDescription;
