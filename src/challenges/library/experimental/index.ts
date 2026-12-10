import type { ChallengeSpec } from '../../../core';
import { expHighGravity } from './highGravity';
import { expDisturbances } from './disturbances';
import { expDamage } from './damage';
import { expVibrobot } from './vibrobot';
import { expThreeParts } from './threeParts';
import { expMinimalCarrier } from './minimalCarrier';
import { expMultitask } from './multitask';
import { expChangingWorld } from './changingWorld';
import { expThreeRoutes } from './threeRoutes';
import { expProcedural } from './procedural';

export {
  expHighGravity, expDisturbances, expDamage, expVibrobot, expThreeParts, expMinimalCarrier, expMultitask,
  expChangingWorld, expThreeRoutes, expProcedural,
};

/** Built-in "experimental" challenges. One file per challenge in this directory; list them here. */
export const EXPERIMENTAL_CHALLENGES: readonly ChallengeSpec[] = [
  expHighGravity, expDisturbances, expDamage, expVibrobot, expThreeParts, expMinimalCarrier, expMultitask,
  expChangingWorld, expThreeRoutes, expProcedural,
];
