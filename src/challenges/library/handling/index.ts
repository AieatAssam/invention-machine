import type { ChallengeSpec } from '../../../core';
import { fragileCargo } from './fragileCargo';
import { irregularLift } from './irregularLift';
import { pickPlace } from './pickPlace';
import { pitExtract } from './pitExtract';
import { platformTransfer } from './platformTransfer';
import { retrieveAlcove } from './retrieveAlcove';
import { sortMass } from './sortMass';
import { sortSize } from './sortSize';
import { stack } from './stack';
import { steadyHold } from './steadyHold';

export { fragileCargo, irregularLift, pickPlace, pitExtract, platformTransfer, retrieveAlcove, sortMass, sortSize, stack, steadyHold };

/** Built-in "handling" challenges. One file per challenge in this directory; list them here. */
export const HANDLING_CHALLENGES: readonly ChallengeSpec[] = [
  pickPlace, irregularLift, stack, sortSize, sortMass, retrieveAlcove, pitExtract, platformTransfer, fragileCargo, steadyHold,
];
