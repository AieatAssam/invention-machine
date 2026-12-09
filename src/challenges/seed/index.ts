import type { ChallengeSpec } from '../../core';
import { bridge } from './bridge';
import { crateLift } from './crateLift';
import { sprint } from './sprint';

export { bridge, crateLift, sprint };

/** The three seed challenges (validated by src/challenge tests). */
export const SEED_CHALLENGES: readonly ChallengeSpec[] = [sprint, crateLift, bridge];
