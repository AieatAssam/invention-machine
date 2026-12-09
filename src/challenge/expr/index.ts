export { OPS, OP_LIST, OP_NAMES, MACHINE_MEASURES, CONSTANT_NAMES, REF_PATTERN, TARGET_PATH_S, arity, argType } from './ops';
export type { OpDef, ParamDef, ValType, ArgType, RefKind, OpCategory } from './ops';
export { checkExprStructure, typeCheckExpr, exprStats, isTemporalExpr, parseRef, EXPR_LITERAL_MAX } from './check';
export type { ExprEnv } from './check';
export { compileExpression, compileNode, createScope, buildExprEnv, NULL_PROBE } from './compile';
export type { CompiledExpression, ExprRuntime, CompileScope, NumFn, BoolFn } from './compile';
export { buildPathGeometry } from './paths';
export type { TargetPath, PathGeometry } from './paths';
