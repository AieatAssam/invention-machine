import type { ChallengeSpec } from '../../../core';
import { assemble } from './assemble';
import { corner } from './corner';
import { counter } from './counter';
import { distributor } from './distributor';
import { elevator } from './elevator';
import { feeder } from './feeder';
import { orient } from './orient';
import { spacing } from './spacing';
import { transfer } from './transfer';
import { untangle } from './untangle';

export { assemble, corner, counter, distributor, elevator, feeder, orient, spacing, transfer, untangle };

/** Built-in "automation" challenges. One file per challenge in this directory; list them here. */
export const AUTOMATION_CHALLENGES: readonly ChallengeSpec[] = [
  feeder, distributor, untangle, corner, assemble, orient, spacing, counter, elevator, transfer,
];
