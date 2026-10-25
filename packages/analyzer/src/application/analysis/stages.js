import { getRuleControl } from "#src/domain/rules/rule-controls.js";

const executor = (provider, integration, rule, ruleId) => ({ provider, integration, rule, ...(ruleId ? { ruleId } : {}) });
const native = (rule, ruleId) => executor("repoatlas", "native", rule, ruleId);
const repositoryCommands = ["check", "repo"];

/** Ordered stage declarations. Composition supplies run operations; registry owns rule metadata. */
export const analysisStages = Object.freeze([
  { id: "lint", commands: ["check", "lint", "repo"], executors: [
    executor("eslint", "command", "eslint"), executor("repoatlas", "repository-check", "type-locality"),
  ] },
  { id: "client-testing", commands: repositoryCommands,
    when: ({ config }) => Object.hasOwn(config.testing ?? {}, "client") || (config.testing?.packages?.length ?? 0) > 0,
    executors: [
      ...["TEST-005", "TEST-006"].map((ruleId) => native("client-test-layout", ruleId)),
      native("client-test-required-files", "TEST-007"), native("repository-symlink", "STRUCTURE-003"),
      ...["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012"].map((ruleId) => native("client-test-tooling", ruleId)),
      native("client-test-tooling", "DEPS-014"),
    ] },
  { id: "react-platform", commands: repositoryCommands, executors: [
    ...["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012", "DEPS-013"].map((ruleId) => native("react-platform", ruleId)),
  ] },
  { id: "reference-structure", commands: repositoryCommands, executors: [
    ...["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007"].map((ruleId) => native("reference-structure", ruleId)),
    native("reference-structure", "PLACEMENT-003"),
  ] },
  { id: "source-directory", commands: repositoryCommands, executors: [native("source-directory", "STRUCTURE-001")] },
  { id: "file-lines", commands: repositoryCommands, executors: [native("file-lines", "QUALITY-001")] },
  { id: "test-public-api", commands: repositoryCommands, executors: [native("test-only-public-export", "TEST-002")] },
  { id: "library-dependencies", commands: repositoryCommands, executors: [
    ...["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012"].map((ruleId) => native("library-dependencies", ruleId)),
  ] },
  { id: "typecheck", commands: ["check", "typecheck"], tool: "typecheck", executors: [executor("typescript", "library", "tsc", "TYPECHECK-001")] },
  { id: "dead-code", commands: ["check", "dead-code"], tool: "knip", executors: [
    ...[["DEAD-001", "files"], ["DEAD-002", "exports"], ["DEAD-003", "types"], ["DEAD-004", "enumMembers"], ["DEAD-005", "duplicates"],
      ["DEPS-001", "dependencies"], ["DEPS-002", "devDependencies"], ["DEPS-003", "unlisted"], ["DEPS-004", "unresolved"], ["DEPS-005", "cycles"]]
      .map(([ruleId, rule]) => executor("knip", "cli", rule, ruleId)),
  ] },
].map((stage) => Object.freeze({ ...stage, commands: Object.freeze([...stage.commands]),
  executors: Object.freeze(stage.executors.map(Object.freeze)) })));

export function stageSelected(stage, context) {
  return stage.commands.includes(context.command) && (!stage.tool || context.config.tools[stage.tool].enabled) && (!stage.when || stage.when(context));
}

export function stageExecutors(stage, config) {
  return stage.executors.filter(({ ruleId }) => !ruleId || getRuleControl(config.rules, ruleId).enabled)
    .map(({ provider, integration, rule, ruleId }) => ({ provider, integration, rule, ...(ruleId ? { ruleId } : {}) }));
}

/** The same descriptors drive availability and execution; no second builtin list. */
export function availableStageExecutors(stages = analysisStages) {
  const available = new Map();
  for (const stage of stages) for (const { provider, integration, rule } of stage.executors) {
    const key = `${provider}\u0000${integration}\u0000${rule}`;
    available.set(key, { provider, integration, rule });
  }
  return [...available.values()];
}
