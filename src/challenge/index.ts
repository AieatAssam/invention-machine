/**
 * src/challenge — challenge format: validation of untrusted JSON, the safe
 * expression language, the ObjectiveTracker, difficulty/variation resolution,
 * packs and the share-link codec. No eval / Function / dynamic import.
 * See docs/CHALLENGE_FORMAT.md.
 */
export type { ValidationIssue, IssueSeverity } from './util';
export { FORBIDDEN_KEYS, ID_PATTERN, RESERVED_IDS } from './util';

// expression language
export * from './expr';

// validation
export {
  validateChallenge, parseChallengeJson, validatePack, parsePackJson, validateStructure,
  shapeAabb, polygonProblem, ALLOWED_TIMESTEPS, PACK_MAX_JSON_BYTES,
} from './validate';
export type { ChallengeValidationResult, PackValidationResult, ValidateOptions } from './validate';
export { EVENT_TARGET_PATTERN, PART_INDEX_TARGET_PATTERN, partIndexTarget } from './specSchema';

// defaults
export { normalizeChallenge, createBlankChallenge, STANDARD_MATERIALS, DEFAULT_BUILD_LIMITS } from './normalize';
export type { ChallengeDraft } from './normalize';

// scoring
export { createObjectiveTracker, normalizeObjective } from './tracker';
export type { ChallengeObjectiveTracker } from './tracker';
export { splitSuccessTerms } from './successTerms';
export type { SuccessTerms } from './successTerms';

// difficulty + variations
export { resolveChallenge, sampleDistribution, variationSeed } from './resolve';
export type { ResolveOptions } from './resolve';
export { applyMergePatch } from './mergePatch';
export { parseSpecPath } from './specPath';
export type { PathSeg } from './specPath';

// sharing
export { encodeChallengeToFragment, decodeChallengeFromFragment, FRAGMENT_PREFIX, MAX_FRAGMENT_CHARS } from './codec';

// schemas
export { buildChallengeJsonSchema, buildPackJsonSchema, CHALLENGE_SCHEMA_ID, PACK_SCHEMA_ID } from './schema';
