/**
 * src/genome — mechanical genome operators (component library, validation,
 * repair, random generation, mutation, crossover, distance) behind the
 * `GenomeOps` seam. See README section in docs / the final report for caveats.
 */
import type { GenomeOps } from '../core';
import { crossover } from './crossover';
import { genomeDistance } from './distance';
import { applyOperator, mutate, mutationOperators } from './mutate';
import { randomGenome } from './random';
import { repair } from './repair';
import { validate } from './validate';

export const genomeOps: GenomeOps = {
  validate,
  repair,
  random: randomGenome,
  mutate: (g, ctx, rng, strength) => mutate(g, ctx, rng, strength, () => randomGenome(ctx, rng)),
  crossover,
  distance: genomeDistance,
  mutationOperators,
  applyOperator,
};

// geometry & physics helpers
export {
  partArea, partMass, partInertia, partCentroid, genomeMass, genomeMaterialArea, genomeBounds, partAABB, partOutline,
  partWorldOutline, attachmentPoints, pointPartDistance, projectOntoPart, partBoundingRadius, partSize, polygonCentroid,
  polygonSignedArea, isConvexCCW, ANCHOR_TOLERANCE, JOINT_TOLERANCE, MOUNT_ANCHOR_TOLERANCE, MIN_TEETH, MAX_TEETH,
} from './geometry';
export type { AttachmentPoint } from './geometry';
export type { AABB } from './math';

// library
export { COMPONENT_LIBRARY, MODULE_KINDS } from './library';
export type { ComponentInfo, ModuleInfo, ModuleKind, ParamDef, Fidelity } from './library';

// modules
export { MODULE_BUILDERS, buildModule, availableModules } from './modules';
export type { ModuleBuilder, ModuleOptions, ModuleResult } from './modules';

// genome utilities
export {
  createEmptyGenome, cloneGenome, canonicalize, contentKey, genomeComplexity, motorCount, springCount, mountBuildPos,
  effectiveLimits, loopCount,
} from './util';
export type { GenomeContextExt, EffectiveLimits } from './util';
export { parseGenome, MAX_GENOME_JSON_BYTES } from './parse';
export type { ParseOptions } from './parse';
export { validate, validateStructure, hasErrors, partsOverlap } from './validate';
export { repair, sanitize, swapPartKind } from './repair';
export { randomGenome } from './random';
export { mutate, applyOperator, mutationOperators, PARAMETER_OPERATORS, TOPOLOGY_OPERATORS } from './mutate';
export { crossover, sameTopology, sharedFraction } from './crossover';
export { genomeDistance } from './distance';
// mount-aware constructions & operators
export {
  MOUNT_OPERATORS, BRIDGE_KINDS, applyMountOperator, attachToMount, bridgeMounts, detachMount, swapMount, buildBridge, bridgeRandomPair,
  mountPairs, mountReach, mountComponents, mountSiteKey,
} from './mountOps';
export type { BridgeKind } from './mountOps';
export { mountAnchor, usableMountsFor, buildScale, sceneryViolations, sceneryLimit, MOUNT_INSET } from './mountGeom';
