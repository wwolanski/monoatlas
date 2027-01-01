import type { ProviderContext, WorkspaceGraph } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { mergePortGraphs } from "#src/features/analysis/composition/port-adapter-checks.js";
import type { Application, Evaluation, Server, ServerAnalysis, UnknownEntry } from "#src/features/analysis/composition/workspace-server-analysis.types.js";
import { recordServerExecution } from "#src/features/analysis/composition/workspace-server-execution.js";
import { unknownAppliesToRule } from "#src/features/analysis/composition/workspace-server-unknown.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { collectServerEffectFacts } from "#src/features/analysis/infrastructure/eslint/server-effect-facts.js";
import type { evaluatePortAdapterOperationContracts, evaluateServerRuntime } from "#src/features/architecture/index.js";
import { fastifyRuleIds, portAdapterOperationBoundaries, serverRuntimeRuleIds, serverStorageRuleIds } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import type { collectFastifyKnipEntries } from "#src/features/repository/observations.js";
import type { collectFastifyFacts, collectServerRuntimeFacts } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";

type ScopedOwner = Owner & { unitId?: string };
type FastifyFacts = ReturnType<typeof collectFastifyFacts>;
type FastifyEvidence = Pick<FastifyFacts, "routes" | "registrations" | "lifecycle"> & Partial<FastifyFacts> & {
  errors: { field?: string; path?: string; message: string; ruleIds?: string[] }[]; unknown: UnknownEntry[]; openapiExport?: FastifyFacts; loggingBootstrap?: object;
};
type Tooling = NonNullable<ProviderContext["config"]["tooling"]>;
const inside = (parent: string | null | undefined, child: string | null | undefined) => child === parent || (parent === "."
  ? typeof child === "string" && child.length > 0 && !child.startsWith("/") && !child.split("/").some((part) => part === "." || part === "..")
  : typeof child === "string" && child.startsWith(`${parent}/`));
interface RuleContext {
  applicationsForRules: Application[]; fastifyFacts: FastifyEvidence; knipFacts: ReturnType<typeof collectFastifyKnipEntries>;
  portBindingResults: Map<string, { paths: string[]; unknown: readonly { file?: string }[]; findings: readonly object[] }>;
  productionFiles: string[]; files: string[]; tooling: Tooling; app: Server; repositoryRoot: string;
  inventory: ProviderContext["inventory"]; graph: WorkspaceGraph; effectFacts: ReturnType<typeof collectServerEffectFacts>;
  evaluationUnknown: UnknownEntry[]; portsAndAdapters: ReturnType<typeof mergePortGraphs>; runtimeFacts: ReturnType<typeof collectServerRuntimeFacts>;
  operations: ReturnType<typeof evaluatePortAdapterOperationContracts>; runtime: ReturnType<typeof evaluateServerRuntime>;
  storageEvaluation: Evaluation; appUnknown: UnknownEntry[]; sourceUnknown: UnknownEntry[]; fastifyEvaluation: Evaluation;
  execution: ServerAnalysis["execution"]; owner: Owner; failedPaths: (string | undefined)[];
}

function serverRuleStatus(controlEnabled: boolean, hasConfiguredPortAdapterEntries: boolean, scopedFiles: readonly string[], isPortOperation: boolean,
  emptyBoundaryRule: boolean, emptyObservationGap: boolean, activePaths: string[], runtimeErrors: boolean, transportErrors: readonly unknown[],
  filePresence: boolean | undefined, isRuntime: boolean, effectErrors: number, failedPaths: (string | undefined)[]): "disabled" | "not-applicable" | "unknown" | "excepted" | "failed" | "completed" {
  return !controlEnabled ? "disabled"
    : !hasConfiguredPortAdapterEntries ? "not-applicable"
    : !scopedFiles.length ? isPortOperation || emptyBoundaryRule && !emptyObservationGap ? "not-applicable" : "unknown"
      : !activePaths.length ? "excepted"
        : runtimeErrors || transportErrors.length || !filePresence && !isRuntime &&
          (effectErrors && failedPaths.length === 0 || failedPaths.some((failedPath) => failedPath !== undefined && activePaths.includes(failedPath)))
          ? "failed" : "completed";
}

export function recordServerRuleExecutions({ applicationsForRules, fastifyFacts, knipFacts, portBindingResults, productionFiles,
  files, tooling, app, repositoryRoot, inventory, graph, effectFacts, evaluationUnknown, portsAndAdapters, runtimeFacts, operations,
  runtime, storageEvaluation, appUnknown, sourceUnknown, fastifyEvaluation, execution, owner, failedPaths }: RuleContext): void {
  for (const application of applicationsForRules) {
    const isFastify = fastifyRuleIds.includes(application.ruleId);
    const isRuntime = serverRuntimeRuleIds.includes(application.ruleId);
    const isStorage = serverStorageRuleIds.includes(application.ruleId);
    const transportErrors = isFastify && !application.filePresence ? [...fastifyFacts.errors, ...knipFacts.errors].filter((error) =>
      !error.ruleIds || error.ruleIds.includes(application.ruleId)) : [];
    const declaredPaths = application.paths ?? [];
    const isPortOperation = Object.hasOwn(portAdapterOperationBoundaries, application.ruleId);
    const bindingResult = application.ruleId === "BOUNDARY-063" ? portBindingResults.get(application.id) : null;
    const scopedFiles = application.ruleId === "BOUNDARY-063" ? (bindingResult?.paths ?? []) : application.filePresence ? declaredPaths
      : (isRuntime || isPortOperation ? productionFiles : files).filter((file) => declaredPaths.some((scopePath) => inside(scopePath, file)));
    const rules = { ...tooling.rules, ...app.rules };
    const control = getRuleControl(rules, application.ruleId);
    const hasConfiguredPortAdapterEntries = application.ruleId !== "BOUNDARY-063" || Boolean(bindingResult);
    const activePaths = scopedFiles.filter((file) => isRuleEnabled(rules, application.ruleId, file, { root: repositoryRoot }));
    // An empty selected set proves absence only when inventory covered the repository
    // and no selection or observation gap can hide files in these boundaries.
    const emptyBoundaryRule = ["API-010", "BOUNDARY-041"].includes(application.ruleId);
    const scopeOwner: ScopedOwner = application.repositoryScope;
    const scopeName = scopeOwner.unitId ? `${app.id}/${scopeOwner.unitId}` : app.id;
    const emptyObservationGap = emptyBoundaryRule && !scopedFiles.length && control.enabled && (() => {
      const unit = scopeOwner.unitId ? app.units.find(({ id }) => id === scopeOwner.unitId) : null;
      const ownedSources = scopeOwner.unitId ? unit && files.some((file) => inside(unit.path, file)) : files.length > 0;
      const overlapsScope = (candidate: string) => declaredPaths.some((target) => inside(target, candidate) || inside(candidate, target));
      const selection = inventory.selection;
      const selectionIncomplete = !selection || selection.scope !== "repository" || selection.status === "unavailable" ||
        selection.limitations.length > 0 || inventory.issues.length > 0 ||
        declaredPaths.some((target) => isIgnoredPath(target, tooling.ignores ?? []) ||
          inventory.repositorySelection && (!inventory.repositorySelection.mayTraverse(target) ||
            !inventory.repositorySelection.classify(target, { directory: true }).visible)) ||
        inventory.excluded.some((entry) => typeof entry === "string" ? overlapsScope(entry) :
          "path" in entry && typeof entry.path === "string" && overlapsScope(entry.path));
      return !ownedSources || selectionIncomplete ||
        (graph?.unknown ?? []).some((entry) => {
          const file = entry.path ?? entry.file;
          return (!file || overlapsScope(file)) && unknownAppliesToRule(entry, application);
        }) || effectFacts.errors.some((entry) => !entry.field || overlapsScope(entry.field)) ||
        (effectFacts.unknown ?? []).some((entry: UnknownEntry) => {
          const file = entry.path ?? entry.file;
          return !file || overlapsScope(file);
        }) || [...(portsAndAdapters.unknown ?? []), ...evaluationUnknown].some((entry: UnknownEntry) => {
          const file = entry.path ?? entry.file;
          return (!file || overlapsScope(file)) && unknownAppliesToRule(entry, application);
        });
    })();
    const runtimeErrors = isRuntime && !application.filePresence && runtimeFacts.errors.some((error) =>
      unknownAppliesToRule(error, application) && activePaths.includes(error.path));
    const status = serverRuleStatus(control.enabled, hasConfiguredPortAdapterEntries, scopedFiles, isPortOperation, emptyBoundaryRule,
      emptyObservationGap, activePaths, runtimeErrors, transportErrors, application.filePresence, isRuntime, effectFacts.errors.length, failedPaths);
    const scopedUnknown = !hasConfiguredPortAdapterEntries ? [] : application.ruleId === "BOUNDARY-063"
      ? (bindingResult?.unknown ?? []).filter((entry) =>
        isRuleEnabled(rules, application.ruleId, entry.file, { root: repositoryRoot }))
      : isPortOperation ? operations.unknown.filter((entry) =>
        unknownAppliesToRule(entry, application) && activePaths.includes(entry.file))
      : application.filePresence ? [...runtime.unknown, ...evaluationUnknown, ...fastifyEvaluation.unknown]
      .filter((entry: UnknownEntry) => unknownAppliesToRule(entry, application) && activePaths.includes(entry.path ?? entry.file ?? ""))
      : isRuntime ? runtime.unknown.filter((entry) =>
      unknownAppliesToRule(entry, application) && isRuleEnabled(rules, application.ruleId, entry.path ?? undefined, { root: repositoryRoot }))
      : isStorage ? storageEvaluation.unknown.filter((entry) => unknownAppliesToRule(entry, application) &&
        isRuleEnabled(rules, application.ruleId, entry.path ?? undefined, { root: repositoryRoot }))
      : [...appUnknown.filter((entry) => unknownAppliesToRule(entry, application)), ...sourceUnknown,
      ...(["ports-and-adapters", "port-adapter-bindings"].includes(application.activation)
        ? (portsAndAdapters.unknown ?? []).filter((entry) => unknownAppliesToRule(entry, application)) : []),
      ...(effectFacts.unknown ?? []).filter((entry: UnknownEntry) => {
        const file = entry.path ?? entry.file;
        return !file || activePaths.includes(file);
      }),
      ...evaluationUnknown.filter((entry) => {
        const file = entry.path ?? entry.file;
        return unknownAppliesToRule(entry, application) && (!file || activePaths.includes(file));
      }),
      ...(isFastify ? [...(application.ruleId === "HTTP-032" && fastifyFacts.openapiExport ? [] : fastifyFacts.unknown),
        ...fastifyEvaluation.unknown, ...knipFacts.unknown].filter((entry: UnknownEntry) =>
        unknownAppliesToRule(entry, application) && (!(entry.path ?? entry.file) ||
          activePaths.some((file) => inside(entry.path ?? entry.file, file) || inside(file, entry.path ?? entry.file)))) : [])];
    const finalStatus = status === "completed" && scopedUnknown.length ? "unknown" : status;
    execution.push(recordServerExecution({ ruleId: application.ruleId, ruleApplicationId: application.id, owner: application.repositoryOwner ?? owner, status: finalStatus,
      paths: scopedFiles, description: emptyBoundaryRule && !scopedFiles.length && control.enabled
        ? status === "not-applicable"
          ? `No eligible ${application.ruleId === "API-010" ? "inbound adapter" : "API or storage infrastructure"} source files were found for ${scopeName}.`
          : `Cannot establish whether ${application.ruleId} has eligible source files for ${scopeName}. Selection or observation is incomplete.`
        : `Server architecture ${application.activation} for ${app.id}.`,
      ...(finalStatus === "failed" ? { error: "One or more owned source files could not be read or parsed." } : {}) }));
}
}
