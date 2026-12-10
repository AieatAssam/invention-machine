import type { ChallengeSpec } from '../../../core';
import { transAroundObstacle } from './aroundObstacle';
import { transCrankLift } from './crankLift';
import { transIntermittent } from './intermittent';
import { transLeverPress } from './leverPress';
import { transLinearToRotary } from './linearToRotary';
import { transReciprocator } from './reciprocator';
import { transReduction } from './reduction';
import { transReverser } from './reverser';
import { transSpeedUp } from './speedUp';
import { transTwinPistons } from './twinPistons';

export {
  transAroundObstacle, transCrankLift, transIntermittent, transLeverPress, transLinearToRotary, transReciprocator,
  transReduction, transReverser, transSpeedUp, transTwinPistons,
};

/** Built-in "transmission" challenges. One file per challenge in this directory; list them here. */
export const TRANSMISSION_CHALLENGES: readonly ChallengeSpec[] = [
  transCrankLift, transReciprocator, transLinearToRotary, transReverser, transLeverPress,
  transSpeedUp, transReduction, transTwinPistons, transIntermittent, transAroundObstacle,
];
