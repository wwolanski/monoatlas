import type { WorkspaceError, WorkspaceOperations, WorkspaceUnknown } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { evaluateCompositionEntries, mergePortGraphs, portBindingRuleId } from "#src/features/analysis/composition/port-adapter-checks.js";
import { resolverOptions } from "#src/features/analysis/composition/workspace-cache.js";
import { checkWorkspacePortRealizationApplications } from "#src/features/analysis/composition/workspace-port-realization.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import {
  compositionEntriesAt, declaredPackagePorts, evaluatePackagePortFacts,
  evaluatePortAdapterOperationContracts, packagePortReferences, type PortAdapterGraph,
} from "#src/features/architecture/index.js";
import { extensionRuleApplications, projectOwnerArchitectureChoices } from "#src/features/architecture/inspection.js";
import { packagePortApplications } from "#src/features/architecture/policies.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { collectPackagePortFacts, packagePortFiles, type SemanticPortTypes } from "#src/features/repository/typescript.js";
import { createWorkspaceResolver } from "#src/features/repository/workspace.js";
import { normalizeRuleControls, isRuleEnabled } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

type Reference = ReturnType<typeof packagePortReferences>[number];
type Application = ReturnType<typeof packagePortApplications>[number];
type Diagnostic = ReturnType<typeof createDiagnostic>;
type Input = Parameters<NonNullable<WorkspaceOperations["runPackagePorts"]>>[0];
interface Finding {
  path: string; ruleId: string; line?: number; column?: number; details: string; severity?: string;
}
interface UnknownFact extends WorkspaceUnknown { file?: string; ruleId?: string }
interface Output {
  execution: ReturnType<typeof executionRecord>[];
  diagnostics: Diagnostic[];
  errors: WorkspaceError[];
  unknown: UnknownFact[];
}
interface OwnerInput {
  reference: Reference; files: string[]; graph: Input["graph"]; selected: boolean;
  ports: PortAdapterGraph & { contracts?: Parameters<typeof evaluatePortAdapterOperationContracts>[0] };
  applications: Application[]; rules: unknown; output: Output;
}

const executor = { provider: "monoatlas", integration: "native", rule: "package-ports-and-adapters" };
const definitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const within = (paths: readonly string[], file: string) => paths.some((path) => path === "." || file === path || file.startsWith(`${path}/`));

function diagnostic(finding: Finding, application: Application) {
  const { ruleId, path, line, column, details } = finding;
  const definition = definitions.get(ruleId);
  if (!definition?.capability) throw new RangeError("Unknown port rule " + ruleId);
  return createDiagnostic({
    ruleId, capability: definition.capability, certainty: definition.certainty as Diagnostic["certainty"],
    provider: { id: executor.provider, rule: executor.rule, version: "1" },
    severity: (finding.severity ?? application.controls.severity) as Diagnostic["severity"],
    message: finding.ruleId === "BOUNDARY-039" || details === definition.fix ? details : `${details} ${definition.fix}`,
    location: { file: path, ...(line ? { line } : {}), ...(column ? { column } : {}) },
    evidence: { ...finding, repositoryOwner: application.repositoryOwner, repositoryScope: application.repositoryScope, ruleApplicationId: application.id },
    fix: { available: false, automatic: false },
  });
}

function executionRecord(application: Application, paths: readonly string[], status: ExecutionRecord["status"], error?: string) {
  const { id, ruleId, repositoryOwner: owner } = application;
  if (owner.kind !== "package") throw new TypeError("Expected a package owner.");
  return { ...createExecutionRecord({ executor, ruleId, status,
    scope: { kind: "paths", paths, coverage: status === "completed" ? "observed" : "unknown",
      description: "feature" in application.repositoryScope && application.repositoryScope.feature
        ? `Ports and adapters for ${owner.packageId}/${application.repositoryScope.feature}.`
        : `Ports and adapters for package ${owner.packageId}.` },
    ...(error ? { error: { message: error } } : {}) }), owner, repositoryScope: application.repositoryScope, ruleApplicationId: id };
}

function evaluateOwner({ reference, files, graph, ports, applications, rules, selected, output }: OwnerInput) {
  const binding = applications.find(({ ruleId }) => ruleId === portBindingRuleId);
  if (!binding) throw new TypeError("Missing package port binding rule.");
  const configured = binding.controls.options.entries;
  const entries = compositionEntriesAt(Array.isArray(configured) ? configured : [], binding.target.paths);
  const bindings = evaluateCompositionEntries(ports, reference.owner, entries);
  const operations = evaluatePortAdapterOperationContracts(ports.contracts);
  const edges = graph.edges.filter((edge): edge is typeof edge & { path: string } => typeof edge.path === "string");
  const evaluation = evaluatePackagePortFacts(reference, { files, edges, adapterPoints: ports.adapterPoints });
  const findings: Finding[] = [...evaluation.findings, ...operations.findings, ...bindings.findings];
  const effects = new Map(reference.effects.map((effect) => [effect.ruleId, effect]));
  for (const application of applications) {
    const { ruleId, target, controls } = application;
    const effect = effects.get(ruleId);
    if (!effect) throw new RangeError(`Missing package port effect for ${ruleId}.`);
    const { fact } = effect;
    const paths: string[] = fact === "binding" ? bindings.paths.filter((path): path is string => typeof path === "string") : files.filter((file) => within(target.paths, file));
    const active = new Set(paths.filter((file) => isRuleEnabled(rules, ruleId, file)));
    const unknown: readonly UnknownFact[] = fact === "binding" ? bindings.unknown :
      fact === "operation" ? operations.unknown :
        fact === "edge" ? graph.unknown ?? [] :
          fact === "adapter" ? [...evaluation.unknown, ...ports.unknown] : [];
    const unresolved = unknown.filter((item) => (!item.ruleId || item.ruleId === ruleId) && active.has(item.file ?? item.path ?? ""));
    const status = !selected ? "not-selected" : !controls.enabled ? "disabled" :
      !files.length ? "unknown" : !paths.length ? "not-applicable" : !active.size ? "excepted" :
        unresolved.length ? "unknown" : "completed";
    output.execution.push(executionRecord(application, status === "completed" ? [...active] : paths, status));
    if (!selected || !controls.enabled) continue;
    if (fact !== "edge") output.unknown.push(...unresolved.map((entry) => ({
      ...entry, ruleId, repositoryOwner: reference.repositoryOwner,
    })));
    for (const finding of findings) {
      if (finding.ruleId === ruleId && active.has(finding.path)) output.diagnostics.push(diagnostic(finding, application));
    }
  }
}

/** Package-native checks run independently of ESLint, with repository-scoped rule controls. */
export function runWorkspacePackagePorts({ root, config, projects, graph, selected, scope, inventory, resolverContext, semanticPortTypes }: Input): Output & { graph: ReturnType<typeof mergePortGraphs> } {
  const output: Output = { diagnostics: [], errors: [], unknown: [], execution: [] };
  const graphs: PortAdapterGraph[] = [];
  const tooling = config.tooling ?? config.model.tooling;
  const realizationApplications = extensionRuleApplications(config.model,
    projectOwnerArchitectureChoices({ applications: config.model.applications, packages: config.model.packages, config }))
    .filter(({ extension }) => extension === "ports-and-adapters");
  const rules = normalizeRuleControls(tooling.rules);
  const options = resolverOptions({ root, config, projects, inventory, resolverContext });
  let resolver: ReturnType<typeof createWorkspaceResolver> | undefined;
  for (const pkg of config.model.packages) {
    if (!scope.full && !scope.selectedWorkspaceIds.includes(pkg.workspaceId)) continue;
    const references = packagePortReferences(pkg);
    if (!references.length) continue;
    const files: string[] = packagePortFiles(options.inventory, pkg, tooling);
    for (const reference of references) {
      const applications = packagePortApplications(pkg, rules, reference);
      try {
        let ports: OwnerInput["ports"] = declaredPackagePorts(reference);
        if (selected) {
          resolver ??= createWorkspaceResolver(options);
          ports = collectPackagePortFacts({ root, settings: { ...tooling, root, resolverContext: options.resolverContext }, semanticPortTypes: semanticPortTypes as SemanticPortTypes | undefined, reference, files,
            resolveTypeSpecifier: resolver.resolve });
          if (!files.length) output.unknown.push(...ports.unknown);
        }
        evaluateOwner({ reference, files, graph, ports, applications, rules, selected, output });
        const ownerRealizationApplications = realizationApplications.filter((application) => application.repositoryOwner.kind === "package" &&
          application.repositoryOwner.packageId === pkg.id && application.repositoryOwner.feature === reference.repositoryScope.feature);
        if (ownerRealizationApplications.length) {
          const legacyEntries = applications.filter(({ ruleId }) => ruleId === portBindingRuleId).flatMap(({ controls }) => {
            const entries = controls.options.entries;
            return Array.isArray(entries) ? entries.filter((entry): entry is { file: string; export: string } =>
              Boolean(entry) && typeof entry === "object" && typeof (entry as { file?: unknown }).file === "string" &&
              typeof (entry as { export?: unknown }).export === "string") : [];
          });
          const realization = checkWorkspacePortRealizationApplications({ graph: ports, applications: ownerRealizationApplications,
            boundary063Entries: legacyEntries, selected, fullCheck: selected && scope.full });
          output.diagnostics.push(...realization.diagnostics);
          output.execution.push(...realization.execution as Output["execution"]);
          output.unknown.push(...(realization.unknown ?? []) as UnknownFact[]);
        }
        graphs.push(ports);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        output.errors.push({ stage: executor.rule, owner: pkg.owner, message });
        graphs.push({ ...declaredPackagePorts(reference), status: "error" });
        for (const application of applications) output.execution.push(executionRecord(application,
          files.filter((file) => within(application.target.paths, file)), "failed", message));
      }
    }
  }
  return { ...output, graph: mergePortGraphs(graphs) };
}
