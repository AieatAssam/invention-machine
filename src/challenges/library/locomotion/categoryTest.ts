/**
 * Compatibility re-export (M7): the shared category test suite moved out of the data-only
 * src/challenges tree to tests/support/challengeCategory.testkit.ts. Import it from there in new
 * code; this shim exists only so the category *.test.ts files keep their import path.
 */
export { categorySuite } from '../../../../tests/support/challengeCategory.testkit';
