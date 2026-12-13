import { isStageExecutorSelected, workspaceToolForExecutor } from "#src/features/analysis/application/command-selection.js";
import type { Executor } from "#src/features/analysis/domain/evidence-plan.js";
import { operationRequirements, portAdapterRuleIds, systemRuleIds } from "#src/features/architecture/contracts.js";
import { packageFeatureRuleIds, packagePortsEnabled, serverRuleIds } from "#src/features/architecture/index.js";
import { CODEGRAPH_SOURCE_INDEX_REQUIREMENTS } from "#src/features/architecture/primitives.js";

interface StageConfig {
  tools: Record<string, { enabled: boolean }>;
  model?: {
    applications?: readonly { profile?: { id: string } | null }[];
    packages?: readonly { policy: Parameters<typeof packagePortsEnabled>[0] }[];
    system?: unknown;
    testingSystem?: unknown;
  };
  testing?: { client?: unknown; packages?: readonly unknown[] | null };
  testingSystem?: unknown;
}

interface SelectionContext {
  config: StageConfig;
  command: string;
  eslintArgs: readonly string[];
}

export interface AnalysisStage {
  id: string;
  commands: readonly string[];
  executors: readonly (Executor & { ruleId?: string })[];
  tool?: string;
  when?: (context: SelectionContext) => boolean;
  nativeChecks?: boolean;
}

const executor = (provider: string, integration: string, rule: string, ruleId?: string) => ({ provider, integration, rule, ...(ruleId ? { ruleId } : {}) });
const native = (rule: string, ruleId: string) => executor("monoatlas", "native", rule, ruleId);
const repositoryCommands = ["check", "repo"];

/** Executor declarations used by inspection and owner-specific analysis. */
const definitions: AnalysisStage[] = [
  { id: "lint", commands: ["check", "lint", "repo"], executors: [
    executor("eslint", "command", "eslint"),
  ] },
  { id: "type-locality", commands: ["check", "lint", "repo"],
    executors: ["TYPE-001", "TYPE-003", "TYPE-004"].map((ruleId) => executor("monoatlas", "repository-check", "type-locality", ruleId)) },
  { id: "workspace-graph", commands: ["check", "lint", "repo"],
    executors: ["DEPS-003", "DEPS-005", "DEPS-015", "BOUNDARY-017", "BOUNDARY-018", "BOUNDARY-043", "BOUNDARY-044",
      "BOUNDARY-010", "BOUNDARY-045", "BOUNDARY-046", "API-007", "API-015", "DEPS-016", ...packageFeatureRuleIds].map((ruleId) => native("workspace-graph", ruleId)) },
  { id: "operation-contracts", commands: ["check", "lint", "repo"],
    executors: Object.keys(operationRequirements).map((ruleId) => native("operation-contracts", ruleId)) },
  { id: "configuration-anchors", commands: ["check", "lint", "repo"],
    executors: [native("configuration-anchors", "TOOLING-013")] },
  { id: "server-architecture", commands: ["check", "lint", "repo"],
    when: ({ config }) => (config.model?.applications ?? []).some((app) => app.profile?.id === "node-server"),
    executors: serverRuleIds.map((ruleId) => native("server-architecture", ruleId)) },
  { id: "port-adapter-bindings", commands: ["check", "lint", "repo"],
    executors: [native("port-adapter-bindings", "BOUNDARY-063"),
      native("inbound-port-application-implementation", "API-011"),
      native("provider-public-operation-signature", "API-012")] },
  { id: "package-ports-and-adapters", commands: ["check", "lint", "repo"],
    when: ({ config }) => (config.model?.packages ?? []).some(({ policy }) => packagePortsEnabled(policy)),
    executors: portAdapterRuleIds.map((ruleId) => native("package-ports-and-adapters", ruleId)) },
  { id: "system-contract", commands: ["check", "lint", "repo"],
    when: ({ config }) => Boolean(config.model?.system),
    executors: systemRuleIds.map((ruleId) => native("system-contract", ruleId)) },
  { id: "client-testing", commands: repositoryCommands,
    when: ({ config }) => Object.hasOwn(config.testing ?? {}, "client") || (config.testing?.packages?.length ?? 0) > 0,
    executors: [
      ...["TEST-005", "TEST-008"].map((ruleId) => native("client-test-layout", ruleId)),
      native("client-test-required-files", "TEST-007"), native("repository-symlink", "STRUCTURE-003"),
      ...["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012"].map((ruleId) => native("client-test-tooling", ruleId)),
      native("client-test-tooling", "DEPS-014"),
    ] },
  { id: "testing-system", commands: ["check", "repo", "lint"],
    when: ({ config }) => Boolean(config.testingSystem ?? config.model?.testingSystem),
    executors: ["TEST-001", "TEST-005", "TEST-037", ...Array.from({ length: 20 }, (_, index) => `TEST-${String(index + 8).padStart(3, "0")}`)]
      .map((ruleId) => native("testing-system", ruleId)).concat(
        ...["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-018", "VITEST-019"].map((ruleId) => [
          native("testing-quality/node-test", ruleId), native("testing-quality/playwright", ruleId),
        ]),
        native("test-async-assertions", "TEST-035"), native("playwright-async-operations", "TEST-036")),
  },
  { id: "react-platform", commands: repositoryCommands, executors: [
    ...["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012", "DEPS-013"].map((ruleId) => native("react-platform", ruleId)),
  ] },
  { id: "reference-structure", commands: repositoryCommands, executors: [
    ...["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007"].map((ruleId) => native("reference-structure", ruleId)),
    native("reference-structure", "PLACEMENT-003"),
  ] },
  { id: "style-policy", commands: repositoryCommands, executors: [
    ...["STYLE-001", "STYLE-002", "STYLE-003", "STYLE-004", "STYLE-005", "STYLE-006",
      "BOUNDARY-003", "BOUNDARY-005", "BOUNDARY-007", "BOUNDARY-009",
      "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023"]
      .map((ruleId) => native("style-policy", ruleId)),
  ] },
  { id: "source-directory", commands: repositoryCommands, executors: [native("source-directory", "STRUCTURE-001")] },
  { id: "file-lines", commands: repositoryCommands, executors: [native("file-lines", "QUALITY-001")] },
  { id: "test-public-api", commands: repositoryCommands, executors: [native("test-only-public-export", "TEST-002")] },
  { id: "library-dependencies", commands: repositoryCommands, executors: [
    ...["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012"].map((ruleId) => native("library-dependencies", ruleId)),
  ] },
  { id: "codegraph-source-index", commands: repositoryCommands,
    executors: CODEGRAPH_SOURCE_INDEX_REQUIREMENTS.map(({ ruleId }) => native("codegraph-source-index", ruleId)) },
  { id: "typecheck", commands: ["check", "typecheck"], tool: "typecheck", executors: [executor("typescript", "cli", "tsc", "TYPECHECK-001")] },
  { id: "dead-code", commands: ["check", "dead-code"], tool: "knip", executors: [
    ...[["DEAD-001", "files"], ["DEAD-002", "exports"], ["DEAD-003", "types"], ["DEAD-004", "enumMembers"], ["DEAD-005", "duplicates"],
      ["DEPS-001", "dependencies"], ["DEPS-002", "devDependencies"], ["DEPS-003", "unlisted"], ["DEPS-004", "unresolved"], ["DEPS-005", "cycles"]]
      .map(([ruleId, rule]) => executor("knip", "cli", rule, ruleId)),
  ] },
];

export const analysisStages: readonly AnalysisStage[] = Object.freeze(definitions.map((stage) => Object.freeze({ ...stage, nativeChecks: !stage.tool && stage.id !== "lint", commands: Object.freeze([...stage.commands]),
  executors: Object.freeze(stage.executors.map((item) => Object.freeze(item))) })));

function stageCommandSelected(stage: AnalysisStage, context: SelectionContext) {
  return stage.commands.includes(context.command) && (!stage.when || stage.when(context));
}

/** The same descriptors drive availability and execution; no second builtin list. */
export function availableStageExecutors(stages = analysisStages): Executor[] {
  const available = new Map<string, Executor>();
  for (const stage of stages) for (const { provider, integration, rule } of stage.executors) {
    const key = `${provider}\u0000${integration}\u0000${rule}`;
    available.set(key, { provider, integration, rule });
  }
  return [...available.values()];
}

/** Describe selection independently of availability, rule controls and execution.
 */
export function stageExecutorState(executor: Executor, { config, command = null, eslintArgs = [] }: {
  config: StageConfig; command?: string | null; eslintArgs?: readonly string[];
}, stages = analysisStages): { enabled: boolean; selected?: boolean } {
  const workspaceTool = workspaceToolForExecutor(executor);
  let owners = stages.filter((stage) => stage.executors.some((candidate) =>
    candidate.provider === executor.provider && candidate.integration === executor.integration && candidate.rule === executor.rule));
  // ESLint rule executors and custom repository checks run inside the lint stage.
  // Built-in type-locality has its own stage and keeps its own command selection.
  const typeLocality = executor.provider === "monoatlas" &&
    executor.integration === "repository-check" && executor.rule === "type-locality";
  if (!owners.length && (workspaceTool || executor.integration === "repository-check" && !typeLocality)) {
    owners = stages.filter((stage) => stage.id === "lint");
  }
  const tool = workspaceTool ?? owners.find((stage) => stage.tool)?.tool;
  const enabled = tool ? config.tools[tool].enabled : true;
  const selected = command === null ? true : owners.length ? owners.some((stage) => {
    return stageCommandSelected(stage, { config, command, eslintArgs }) &&
      isStageExecutorSelected(stage, executor, command, eslintArgs);
  }) : null;
  return { enabled, ...(selected === null ? {} : { selected }) };
}
