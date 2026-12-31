import { isStageExecutorSelected, workspaceToolForExecutor } from "#src/features/analysis/application/command-selection.js";
import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import { graphRuleIds, operationRequirements, portAdapterRuleIds, systemRuleIds } from "#src/features/architecture/contracts.js";
import { packagePortsEnabled, serverRuleIds } from "#src/features/architecture/index.js";
import { CODEGRAPH_SOURCE_INDEX_REQUIREMENTS } from "#src/features/architecture/primitives.js";
import { selectRuleExecutors } from "#src/features/rules/executor-selectors.js";
import {
  clientStageExecutors, lintMessageRegistry, vitestMessages,
} from "#src/features/rules/index.js";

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
interface StageRuleRegistry {
  [category: string]: Record<string, {
    readonly code: string;
    readonly executors: readonly { readonly provider: string; readonly integration: string; readonly rule: string }[];
  }>;
}

const executor = (provider: string, integration: string, rule: string, ruleId?: string) => ({ provider, integration, rule, ...(ruleId ? { ruleId } : {}) });
const native = (rule: string, ruleId: string) => executor("monoatlas", "native", rule, ruleId);
const repositoryCommands = ["check", "repo"];

/** Executor declarations used by inspection and owner-specific analysis. */
export function createAnalysisStages(registry: StageRuleRegistry): readonly AnalysisStage[] {
  const registeredNative = (rule: string) => selectRuleExecutors(registry, { provider: "monoatlas", integration: "native", rule });
  const oxlintExecutors = new Map<string, { provider: string; integration: string; rule: string }>();
  for (const { executors } of Object.values(vitestMessages)) for (const item of executors) {
    if (item.provider !== "oxlint" || item.integration !== "native") continue;
    oxlintExecutors.set(`${item.provider}\u0000${item.integration}\u0000${item.rule}`, item);
  }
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
    { id: "extension-realization", commands: ["check", "lint", "repo"],
      executors: registeredNative("extension-realization") },
    { id: "port-realization", commands: ["check", "lint", "repo"],
      executors: registeredNative("port-realization") },
    { id: "configuration-anchors", commands: ["check", "lint", "repo"],
      executors: registeredNative("configuration-anchors") },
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
      executors: [
        ...registeredNative("testing-system"),
        ...[
          ...registeredNative("testing-quality/node-test"),
          ...registeredNative("testing-quality/playwright"),
        ].sort((left, right) => left.ruleId.localeCompare(right.ruleId) || left.rule.localeCompare(right.rule)),
        ...[...oxlintExecutors.values()].flatMap((item) => selectRuleExecutors(registry, item)),
        ...registeredNative("testing-static-policy"),
        ...registeredNative("test-async-assertions"),
        ...registeredNative("playwright-async-operations"),
      ],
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
  return Object.freeze(definitions.map((stage) => Object.freeze({ ...stage, nativeChecks: !stage.tool && stage.id !== "lint", commands: Object.freeze([...stage.commands]),
    executors: Object.freeze(stage.executors.map((item) => Object.freeze(item))) })));
}

export const analysisStages = createAnalysisStages(lintMessageRegistry);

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
