import type { ChallengeSpec } from '../../../core';
import { ballCourse } from './ballCourse';
import { carryUpright } from './carryUpright';
import { catchBall } from './catchBall';
import { narrowOpening } from './narrowOpening';
import { openDoor } from './openDoor';
import { rotateObject } from './rotateObject';
import { separateHooks } from './separateHooks';
import { slidingLatch } from './slidingLatch';
import { turnHandle } from './turnHandle';
import { twoControls } from './twoControls';

export { ballCourse, carryUpright, catchBall, narrowOpening, openDoor, rotateObject, separateHooks, slidingLatch, turnHandle, twoControls };

/** Built-in "dexterity" challenges. One file per challenge in this directory; list them here. */
export const DEXTERITY_CHALLENGES: readonly ChallengeSpec[] = [
  turnHandle, openDoor, slidingLatch, ballCourse, catchBall, narrowOpening, rotateObject, separateHooks, carryUpright, twoControls,
];
