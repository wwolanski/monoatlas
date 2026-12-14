/** Stable public rule identities shared by provider integrations and their consumers. */
export const CLIENT_TEST_LAYOUT_RULE_ID = "TEST-005";
export const CLIENT_TEST_MIRROR_RULE_ID = "TEST-008";
export const CLIENT_TEST_FILES_RULE_ID = "TEST-007";
export const CLIENT_TEST_SYMLINK_RULE_ID = "STRUCTURE-003";
export const FILE_LINES_RULE_ID = "QUALITY-001";
export const SOURCE_DIRECTORY_RULE_ID = "STRUCTURE-001";
export const TEST_ONLY_PUBLIC_EXPORT_RULE_ID = "TEST-002";
export const TYPECHECK_RULE_ID = "TYPECHECK-001";
export const KNIP_ISSUE_RULES = Object.freeze({
  files: {
    ruleId: "DEAD-001",
    capability: "project.dead-code.files",
    severity: "warning",
  },
  exports: {
    ruleId: "DEAD-002",
    capability: "project.dead-code.exports",
    severity: "warning",
  },
  types: {
    ruleId: "DEAD-003",
    capability: "project.dead-code.types",
    severity: "warning",
  },
  enumMembers: {
    ruleId: "DEAD-004",
    capability: "project.dead-code.enum-members",
    severity: "warning",
  },
  duplicates: {
    ruleId: "DEAD-005",
    capability: "project.exports.duplicates",
    severity: "warning",
  },
  dependencies: {
    ruleId: "DEPS-001",
    capability: "project.dependencies.unused",
    severity: "warning",
  },
  devDependencies: {
    ruleId: "DEPS-002",
    capability: "project.dependencies.dev-unused",
    severity: "warning",
  },
  unlisted: {
    ruleId: "DEPS-003",
    capability: "project.dependencies.unlisted",
    severity: "error",
  },
  unresolved: {
    ruleId: "DEPS-004",
    capability: "project.dependencies.unresolved",
    severity: "error",
  },
  cycles: {
    ruleId: "DEPS-005",
    capability: "project.dependencies.cycles",
    severity: "warning",
  },
} as const);

export const KNIP_UNMAPPED_ISSUE_TYPES = Object.freeze([
  "optionalPeerDependencies", "binaries", "nsExports", "nsTypes", "namespaceMembers", "catalog", "catalogReferences",
] as const);
