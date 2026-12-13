export { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
export {
  CODEGRAPH_GITIGNORE_COMMENT, CODEGRAPH_GITIGNORE_LINES, CODEGRAPH_GITIGNORE_PATH,
  CODEGRAPH_SOURCE_INDEX_REQUIREMENTS, missingCodeGraphPatterns,
} from "#src/features/architecture/domain/codegraph-source-index.js";
export {
  CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER, CONSUMER_TYPESCRIPT_VERSION,
} from "#src/features/architecture/domain/consumer-typescript.js";
export { assertFeatureName } from "#src/features/architecture/domain/feature-name.js";
export { LINT_RULE_EXECUTOR_INTEGRATIONS, lintToolForRuleExecutor } from "#src/features/architecture/domain/lint-executor.js";
export { matchesPathGlob } from "#src/features/architecture/domain/path-glob.js";
export { seedContentFingerprint, seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
