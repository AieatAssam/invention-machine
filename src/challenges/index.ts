/**
 * The built-in challenge library. Data only — every entry is a plain
 * ChallengeSpec that passes src/challenge validateChallenge.
 */
import type { ChallengeSpec } from '../core';
import { SEED_CHALLENGES } from './seed';
import { LOCOMOTION_CHALLENGES } from './library/locomotion';
import { HANDLING_CHALLENGES } from './library/handling';
import { TRANSMISSION_CHALLENGES } from './library/transmission';
import { CIVIL_CHALLENGES } from './library/civil';
import { ENERGY_CHALLENGES } from './library/energy';
import { DEXTERITY_CHALLENGES } from './library/dexterity';
import { ROBOTICS_CHALLENGES } from './library/robotics';
import { AUTOMATION_CHALLENGES } from './library/automation';
import { PRECISION_CHALLENGES } from './library/precision';
import { EXPERIMENTAL_CHALLENGES } from './library/experimental';

export const ALL_CHALLENGES: readonly ChallengeSpec[] = [
  ...SEED_CHALLENGES,
  ...LOCOMOTION_CHALLENGES, ...HANDLING_CHALLENGES, ...TRANSMISSION_CHALLENGES, ...CIVIL_CHALLENGES,
  ...ENERGY_CHALLENGES, ...DEXTERITY_CHALLENGES, ...ROBOTICS_CHALLENGES, ...AUTOMATION_CHALLENGES,
  ...PRECISION_CHALLENGES, ...EXPERIMENTAL_CHALLENGES,
];

export function getChallenge(id: string): ChallengeSpec | undefined {
  return ALL_CHALLENGES.find((c) => c.id === id);
}
