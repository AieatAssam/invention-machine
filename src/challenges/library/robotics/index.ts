import type { ChallengeSpec } from '../../../core';
import { roboWalker } from './walker';
import { roboHopper } from './hopper';
import { roboCrawler } from './crawler';
import { roboSelfRighting } from './selfRighting';
import { roboPassiveWalker } from './passiveWalker';
import { roboShapeShifter } from './shapeShifter';
import { roboSensorDocking } from './sensorDocking';
import { roboObstacleCourse } from './obstacleCourse';
import { roboActuatorLoss } from './actuatorLoss';
import { roboBalancePlatform } from './balancePlatform';

export {
  roboWalker, roboHopper, roboCrawler, roboSelfRighting, roboPassiveWalker, roboShapeShifter, roboSensorDocking,
  roboObstacleCourse, roboActuatorLoss, roboBalancePlatform,
};

/** Built-in "robotics" challenges. One file per challenge in this directory; list them here. */
export const ROBOTICS_CHALLENGES: readonly ChallengeSpec[] = [
  roboWalker, roboHopper, roboCrawler, roboSelfRighting, roboPassiveWalker, roboShapeShifter, roboSensorDocking,
  roboObstacleCourse, roboActuatorLoss, roboBalancePlatform,
];
