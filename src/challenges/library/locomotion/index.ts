import type { ChallengeSpec } from '../../../core';
import { locoStairs } from './stairs';
import { locoSlope } from './slope';
import { locoRough } from './rough';
import { locoGaps } from './gaps';
import { locoTunnel } from './tunnel';
import { locoLimbo } from './limbo';
import { locoSteppingStones } from './steppingStones';
import { locoLunar } from './lunar';
import { locoSlippery } from './slippery';
import { locoDescent } from './descent';

export { locoStairs, locoSlope, locoRough, locoGaps, locoTunnel, locoLimbo, locoSteppingStones, locoLunar, locoSlippery, locoDescent };

/** Built-in "locomotion" challenges. One file per challenge in this directory; list them here. */
export const LOCOMOTION_CHALLENGES: readonly ChallengeSpec[] = [
  locoStairs, locoSlope, locoRough, locoGaps, locoTunnel, locoLimbo, locoSteppingStones, locoLunar, locoSlippery, locoDescent,
];
