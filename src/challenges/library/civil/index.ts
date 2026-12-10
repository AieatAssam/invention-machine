import type { ChallengeSpec } from '../../../core';
import { civilCantilever } from './cantilever';
import { civilDeployableBridge } from './deployableBridge';
import { civilEvenPads } from './evenPads';
import { civilFoldingMast } from './foldingMast';
import { civilImpactBarrier } from './impactBarrier';
import { civilLightTower } from './lightTower';
import { civilOffCentreLoad } from './offCentreLoad';
import { civilUnevenGap } from './unevenGap';
import { civilWindTower } from './windTower';

export {
  civilCantilever, civilDeployableBridge, civilEvenPads, civilFoldingMast, civilImpactBarrier, civilLightTower, civilOffCentreLoad,
  civilUnevenGap, civilWindTower,
};

/** Built-in "civil" challenges. One file per challenge in this directory; list them here. */
export const CIVIL_CHALLENGES: readonly ChallengeSpec[] = [
  civilLightTower, civilUnevenGap, civilWindTower, civilImpactBarrier, civilCantilever,
  civilEvenPads, civilDeployableBridge, civilFoldingMast, civilOffCentreLoad,
];
