/**
 * Generates the published JSON Schemas (draft 2020-12) from the same
 * descriptors the validator interprets. public/schema/*.json are snapshots of
 * these functions (a test keeps them in sync).
 *
 * The schema expresses structure; the validator additionally enforces
 * semantics the schema cannot (reference integrity, expression types,
 * geometry, nesting/size budgets). Anything the validator accepts, the
 * schema accepts.
 */
import { CHALLENGE_LIMITS } from '../core';
import { toJsonSchema, type JsonSchema } from './dsl';
import { EXPR_LITERAL_MAX } from './expr/check';
import { arity, OP_LIST, OP_NAMES } from './expr/ops';
import { CHALLENGE_PACK_HEAD_S, CHALLENGE_SPEC_S, DEFS } from './specSchema';
import { FORBIDDEN_KEYS } from './util';

const EXPR_REF = '#/$defs/expr';
export const CHALLENGE_SCHEMA_ID = 'urn:invention-machine:schema:challenge:1';
export const PACK_SCHEMA_ID = 'urn:invention-machine:schema:challenge-pack:1';

function exprDefs(): Record<string, JsonSchema> {
  const variants = OP_LIST.map((d) => {
    const [amin, amax] = arity(d);
    const props: JsonSchema = { op: { const: d.op } };
    const req = ['op'];
    props.args = amax === 0
      ? { type: 'array', maxItems: 0 }
      : { type: 'array', items: { $ref: EXPR_REF }, minItems: amin, maxItems: amax };
    if (amin > 0) req.push('args');
    for (const [name, pd] of Object.entries(d.params)) {
      props[name] = { ...toJsonSchema(pd.s, EXPR_REF), description: pd.doc };
      if (!pd.optional) req.push(name);
    }
    return { title: d.op, description: d.summary, type: 'object', properties: props, required: req, additionalProperties: false };
  });
  return {
    expr: {
      description: `Safe expression: a number, a boolean, or an operator node {"op", "args", …params}. Max ${CHALLENGE_LIMITS.maxExprNodes} nodes, depth ${CHALLENGE_LIMITS.maxExprDepth}; number vs boolean typing and id references are checked by the validator.`,
      anyOf: [
        { type: 'number', minimum: -EXPR_LITERAL_MAX, maximum: EXPR_LITERAL_MAX },
        { type: 'boolean' },
        { $ref: '#/$defs/exprNode' },
      ],
    },
    exprNode: {
      type: 'object',
      required: ['op'],
      properties: { op: { enum: [...OP_NAMES] } },
      oneOf: variants,
    },
  };
}

function safeJsonDef(): JsonSchema {
  return {
    description: 'Opaque JSON data (forbidden keys rejected; depth and size are capped by the validator).',
    anyOf: [
      { type: ['null', 'boolean', 'number'] },
      { type: 'string', maxLength: 4000 },
      { type: 'array', items: { $ref: '#/$defs/safeJson' } },
      { type: 'object', propertyNames: { maxLength: 200, not: { enum: [...FORBIDDEN_KEYS] } }, additionalProperties: { $ref: '#/$defs/safeJson' } },
    ],
  };
}

function sharedDefs(): Record<string, JsonSchema> {
  const defs: Record<string, JsonSchema> = {};
  for (const [k, v] of Object.entries(DEFS)) defs[k] = toJsonSchema(v, EXPR_REF);
  Object.assign(defs, exprDefs());
  defs.safeJson = safeJsonDef();
  return defs;
}

export function buildChallengeJsonSchema(): JsonSchema {
  const root = toJsonSchema(CHALLENGE_SPEC_S, EXPR_REF);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: CHALLENGE_SCHEMA_ID,
    title: 'Invention Machine challenge',
    ...root,
    $defs: sharedDefs(),
  };
}

export function buildPackJsonSchema(): JsonSchema {
  const head = toJsonSchema(CHALLENGE_PACK_HEAD_S, EXPR_REF) as JsonSchema & { properties: Record<string, JsonSchema> };
  const challenge = toJsonSchema(CHALLENGE_SPEC_S, EXPR_REF);
  head.properties.challenges = { type: 'array', maxItems: CHALLENGE_LIMITS.maxPackChallenges, items: { $ref: '#/$defs/challenge' } };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: PACK_SCHEMA_ID,
    title: 'Invention Machine challenge pack',
    ...head,
    $defs: { ...sharedDefs(), challenge },
  };
}
