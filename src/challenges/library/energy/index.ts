import type { ChallengeSpec } from '../../../core';
import { energyCostOfTransport } from './costOfTransport';
import { energyCounterweightCrane } from './counterweightCrane';
import { energyEfficientLift } from './efficientLift';
import { energyFlywheel } from './flywheel';
import { energyPowerClimb } from './powerClimb';
import { energyRegenerative } from './regenerative';
import { energySlowRelease } from './slowRelease';
import { energyStoreSpring } from './storeSpring';
import { energyTransmissionEfficiency } from './transmissionEfficiency';
import { energyVibration } from './vibration';

export {
  energyCostOfTransport, energyCounterweightCrane, energyEfficientLift, energyFlywheel, energyPowerClimb, energyRegenerative,
  energySlowRelease, energyStoreSpring, energyTransmissionEfficiency, energyVibration,
};

/** Built-in "energy" challenges. One file per challenge in this directory; list them here. */
export const ENERGY_CHALLENGES: readonly ChallengeSpec[] = [
  energyStoreSpring, energySlowRelease, energyCostOfTransport, energyEfficientLift, energyRegenerative,
  energyFlywheel, energyCounterweightCrane, energyVibration, energyPowerClimb, energyTransmissionEfficiency,
];
