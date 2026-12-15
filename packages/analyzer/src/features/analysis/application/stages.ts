import { isStageExecutorSelected, workspaceToolForExecutor } from "#src/features/analysis/application/command-selection.js";
import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import { graphRuleIds, operationRequirements, portAdapterRuleIds, systemRuleIds } from "#src/features/architecture/contracts.js";
import { packagePortsEnabled, serverRuleIds } from "#src/features/architecture/index.js";
import { CODEGRAPH_SOURCE_INDEX_REQUIREMENTS } from "#src/features/architecture/primitives.js";
import { clientStageExecutors, vitestMessages } from "#src/features/rules/index.js";

interface StageConfig {
  tools: Record<string, { enabled: boolean }>;
  model?: {
    applications?: readonly { profile?: { id: string } | null; testing?: unknown }[];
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

interface AnalysisStage {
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
    executors: graphRuleIds.map((ruleId) => native("workspace-graph", ruleId)) },
  { id: "operation-contracts", commands: ["check", "lint", "repo"],
    executors: Object.keys(operationRequirements).map((ruleId) => native("operation-contracts", ruleId)) },
  { id: "configuration-anchors", commands: ["check", "lint", "repo"],
    executors: [native("configuration-anchors", "TOOLING-013")] },
  { id: "server-architecture", commands: ["check", "lint", "repo"],
    when: ({ config }) => (config.model?.applications ?? []).some((app) => app.profile?.id === "node-server"),
    executors: serverRuleIds.map((ruleId) => native("server-architecture", ruleId)) },
  { id: "port-adapter-bindings", commands: ["check", "lint", "repo"],
    executors: clientStageExecutors["port-adapter-bindings"] },
  { id: "package-ports-and-adapters", commands: ["check", "lint", "repo"],
    when: ({ config }) => (config.model?.packages ?? []).some(({ policy }) => packagePortsEnabled(policy)),
    executors: portAdapterRuleIds.map((ruleId) => native("package-ports-and-adapters", ruleId)) },
  { id: "system-contract", commands: ["check", "lint", "repo"],
    when: ({ config }) => Boolean(config.model?.system),
    executors: systemRuleIds.map((ruleId) => native("system-contract", ruleId)) },
  { id: "client-testing", commands: repositoryCommands,
    when: ({ config }) => Boolean(config.testingSystem ?? config.model?.testingSystem) ||
      config.model?.applications?.some((app) => app.testing != null) || Object.hasOwn(config.testing ?? {}, "client") || (config.testing?.packages?.length ?? 0) > 0,
    executors: clientStageExecutors["client-testing"] },
  { id: "testing-system", commands: ["check", "repo", "lint"],
    when: ({ config }) => Boolean(config.testingSystem ?? config.model?.testingSystem),
    executors: ["TEST-001", "TEST-005", "TEST-037", ...Array.from({ length: 20 }, (_, index) => `TEST-${String(index + 8).padStart(3, "0")}`)]
      .map((ruleId) => native("testing-system", ruleId)).concat(
        ...["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-018", "VITEST-019"].map((ruleId) => [
          native("testing-quality/node-test", ruleId), native("testing-quality/playwright", ruleId),
        ]),
        ...Object.values(vitestMessages).flatMap(({ code, executors }) => executors
          .filter(({ provider }) => provider === "oxlint")
          .map(({ provider, integration, rule }) => executor(provider, integration, rule, code))),
        ...["TEST-038", "TEST-039", "TEST-040", "TEST-041", "TEST-044"].map((id) => native("testing-static-policy", id)),
        native("test-async-assertions", "TEST-035"), native("playwright-async-operations", "TEST-036")),
  },
  { id: "react-platform", commands: repositoryCommands, executors: clientStageExecutors["react-platform"] },
  { id: "reference-structure", commands: repositoryCommands, executors: clientStageExecutors["reference-structure"] },
  { id: "style-policy", commands: repositoryCommands, executors: clientStageExecutors["style-policy"] },
  { id: "source-directory", commands: repositoryCommands, executors: clientStageExecutors["source-directory"] },
  { id: "file-lines", commands: repositoryCommands, executors: clientStageExecutors["file-lines"] },
  { id: "test-public-api", commands: repositoryCommands, executors: clientStageExecutors["test-public-api"] },
  { id: "library-dependencies", commands: repositoryCommands, executors: clientStageExecutors["library-dependencies"] },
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
