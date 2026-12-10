/** GenomeContext for a (resolved) challenge: build rules, mounts and challenge object poses. */
import type { ChallengeSpec, GenomeContext } from '../core';

export function genomeContextFor(resolved: ChallengeSpec): GenomeContext {
  const objectPoses: Record<string, { x: number; y: number; angle: number }> = {};
  for (const o of resolved.objects ?? []) {
    if (o && typeof o.id === 'string' && o.pose) objectPoses[o.id] = { x: o.pose.x, y: o.pose.y, angle: o.pose.angle ?? 0 };
  }
  return { build: resolved.build, mounts: resolved.mounts, objectPoses };
}
