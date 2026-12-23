import { builtinEslintExecutorAvailability } from "#src/features/analysis/executors.js";
import { analysisStages, availableStageExecutors, stageExecutorState } from "#src/features/analysis/stages.js";
import type { ControlCoverage, ControlExecutor } from "#src/features/architecture/index.js";
import { lintToolForRuleExecutor } from "#src/features/architecture/primitives.js";
import { ignoredPathRuleIds, isIgnoredPath } from "#src/features/configuration/index.js";
import { getControlCoverage } from "#src/features/inspection/domain/control-coverage.js";
import { isRuleExcepted } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";
import { testingOperationExecutors } from "#src/features/testing/operations.js";

type DomainOptions = NonNullable<Parameters<typeof getControlCoverage>[0]>;
type StageOptions = Parameters<typeof stageExecutorState>[1];
type Application = NonNullable<DomainOptions["ruleApplications"]>["applications"][number];
interface CoverageOptions extends Pick<DomainOptions, "rules" | "reviews" | "path" | "execution" | "diagnostics" | "assessmentEvidence"> {
  discoveryExcluded?: boolean;
  config: StageOptions["config"] & {
    root?: string;
    ignores?: readonly string[];
    rules?: unknown;
    architecture?: { profile?: string } | null;
    audit?: unknown;
  };
  ruleApplications?: { applications: readonly (Application & {
    repositoryOwner?: { kind: string };
    target: Application["target"] & { module?: string };
  })[] } | null;
  registry?: Readonly<Record<string, Readonly<Record<string, NonNullable<DomainOptions["definitions"]>[number]>>>>;
  extension?: {
    checks?: readonly { name: string; ruleId: string }[];
    rules?: Readonly<Record<string, { ruleId: string; rule?: { create?: unknown } }>>;
  } | null;
  command?: string | null;
  stages?: Parameters<typeof stageExecutorState>[2];
  eslintArgs?: readonly string[];
}

const executorKey = (executor: ControlExecutor) => `${executor.provider}:${executor.integration}:${executor.rule}`;

function builtinAvailable(executor: ControlExecutor, builtinExecutors: ReadonlySet<string>) {
  if (lintToolForRuleExecutor(executor) !== null) return builtinEslintExecutorAvailability(executor) === "available";
  return builtinExecutors.has(executorKey(executor));
}

/** Runtime facts for the pure coverage projection; never execute repository code. */
export function repositoryControlCoverage({ config, rules, reviews = [], path = null,
  registry = lintMessageRegistry, execution = null, diagnostics = [], assessmentEvidence = null, command = null,
  extension = null, stages = analysisStages, ruleApplications = null, eslintArgs = [], discoveryExcluded = false }: CoverageOptions): ControlCoverage {
  const builtinExecutors = new Set([...availableStageExecutors(stages), ...testingOperationExecutors].map(executorKey));
  // React owner contexts cannot select the server executor. Keep its not-run
  // state from masking the applicable client executors.
  const clientContext = config.architecture?.profile === "feature-layered";
  const packagePortRules = new Set((ruleApplications?.applications ?? []).filter((application) =>
    application.repositoryOwner?.kind === "package" && application.target.module === "ports-and-adapters").map(({ ruleId }) => ruleId));
  const definitions = collectRuleDefinitions(registry).map(({ definition }) => definition)
    .filter((definition) => !clientContext || !definition.executors.length ||
      definition.executors.some((executor) => executor.rule !== "server-architecture"))
    .map((definition) => {
      if (packagePortRules.has(definition.code)) return { ...definition,
        executors: definition.executors.filter((executor) => executor.rule === "package-ports-and-adapters") };
      if (!clientContext && !ruleApplications) return definition;
      return { ...definition, executors: definition.executors.filter((executor) =>
        executor.rule !== "package-ports-and-adapters" && (!clientContext || executor.rule !== "server-architecture")) };
    });
  const controls: Record<string, ReturnType<typeof getRuleControl>> = {};
  const exceptedRules = [];
  const availableExecutors = [];
  const unknownExecutors = [];
  const providerStates: Record<string, ReturnType<typeof stageExecutorState> & { operations?: readonly string[] }> = {};
  for (const definition of definitions) {
    const control = getRuleControl(config.rules, definition.code);
    controls[definition.code] = control;
    if (path !== null && isRuleExcepted(config.rules, definition.code, path, { root: config.root })) exceptedRules.push(definition.code);
    for (const executor of definition.executors) {
      const extensionAvailable = executor.integration === "repository-check" && extension?.checks?.some((check) => check.name === executor.rule && check.ruleId === definition.code) ||
        executor.integration === "custom-eslint-rule" && Object.entries(extension?.rules ?? {}).some(([name, rule]) =>
          rule.ruleId === definition.code && executor.rule === `monoatlas-custom/${name}` && typeof rule.rule?.create === "function");
      if (builtinAvailable(executor, builtinExecutors) || extensionAvailable) availableExecutors.push(executor);
      else unknownExecutors.push(executor);
      const operation = testingOperationExecutors.find((entry) => entry.provider === executor.provider &&
        entry.integration === executor.integration && entry.rule === executor.rule);
      providerStates[executorKey(executor)] = operation
        ? { enabled: true, ...(command === null ? {} : { selected: false }), operations: operation.operations }
        : stageExecutorState(executor, { config, command, eslintArgs }, stages);
    }
  }
  // An excluded parent excludes this target too. Glob matching stays in Node.
  const ignored = path !== null && isIgnoredPath(path, config.ignores);
  const ignoredRules = ignored || discoveryExcluded ? ignoredPathRuleIds(definitions) : [];
  return getControlCoverage({ rules: rules ?? definitions.map((definition) => definition.code), reviews,
    path, definitions, controls, exceptedRules, ignoredRules, availableExecutors, unknownExecutors, providerStates, execution, diagnostics, ruleApplications, assessmentEvidence });
}
