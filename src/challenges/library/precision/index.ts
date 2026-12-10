import type { ChallengeSpec } from '../../../core';
import { camProfile } from './camProfile';
import { comTrace } from './comTrace';
import { gimbal } from './gimbal';
import { holdAngle } from './holdAngle';
import { indexing } from './indexing';
import { isolation } from './isolation';
import { pressForce } from './pressForce';
import { speed } from './speed';
import { stage } from './stage';
import { sync } from './sync';

export { camProfile, comTrace, gimbal, holdAngle, indexing, isolation, pressForce, speed, stage, sync };

/** Built-in "precision" challenges. One file per challenge in this directory; list them here. */
export const PRECISION_CHALLENGES: readonly ChallengeSpec[] = [
  stage, speed, camProfile, comTrace, gimbal, isolation, indexing, holdAngle, pressForce, sync,
];
