import { evaluateCompositionEntries, mergePortGraphs, portBindingRuleId } from "#src/features/analysis/composition/port-adapter-checks.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { packagePortApplications } from "#src/features/architecture/composition/package-port-applications.js";
import { declaredPackagePorts, evaluatePackagePortFacts, packagePortReferences } from "#src/features/architecture/domain/package-ports.js";
import { compositionEntriesAt } from "#src/features/architecture/domain/port-adapter-bindings.js";
import { evaluatePortAdapterOperationContracts } from "#src/features/architecture/domain/port-adapter-operation-contracts.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { collectPackagePortFacts, packagePortFiles } from "#src/features/repository/infrastructure/adapters/out/package-port-facts.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";
import { createWorkspaceResolver } from "#src/features/repository/infrastructure/adapters/out/workspace-resolver.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { isRuleEnabled } from "#src/features/rules/domain/rule-controls.js";

const executor = { provider: "monoatlas", integration: "native", rule: "package-ports-and-adapters" };
const definitions = new Map(Object.values(lintMessageRegistry).flatMap(Object.values).map((definition) => [definition.code, definition]));
const within = (paths, file) => paths.some((path) => path === "." || file === path || file.startsWith(`${path}/`));

function diagnostic(finding, application) {
  const { ruleId, path, line, column, details } = finding;
  const definition = definitions.get(ruleId);
  return createDiagnostic({
    ruleId, capability: definition.capability, certainty: definition.certainty,
    provider: { id: executor.provider, rule: executor.rule, version: "1" },
    severity: finding.severity ?? application.controls.severity,
    message: finding.ruleId === "BOUNDARY-039" || details === definition.fix ? details : `${details} ${definition.fix}`,
    location: { file: path, ...(line ? { line } : {}), ...(column ? { column } : {}) },
    evidence: { ...finding, repositoryOwner: application.repositoryOwner, repositoryScope: application.repositoryScope, ruleApplicationId: application.id },
    fix: { available: false, automatic: false },
  });
}

function executionRecord(application, paths, status, error) {
  const { id, ruleId, repositoryOwner: owner } = application;
  return { ...createExecutionRecord({ executor, ruleId, status,
    scope: { kind: "paths", paths, coverage: status === "completed" ? "observed" : "unknown",
      description: application.repositoryScope.feature
        ? `Ports and adapters for ${owner.packageId}/${application.repositoryScope.feature}.`
        : `Ports and adapters for package ${owner.packageId}.` },
    ...(error ? { error: { message: error } } : {}) }), owner, repositoryScope: application.repositoryScope, ruleApplicationId: id };
}

function evaluateOwner({ reference, files, graph, ports, applications, rules, selected, output }) {
  const binding = applications.find(({ ruleId }) => ruleId === portBindingRuleId);
  const entries = compositionEntriesAt(binding.controls.options?.entries ?? [], binding.target.paths);
  const bindings = evaluateCompositionEntries(ports, reference.owner, entries);
  const operations = evaluatePortAdapterOperationContracts(ports.contracts);
  const evaluation = evaluatePackagePortFacts(reference, { files, edges: graph.edges, adapterPoints: ports.adapterPoints });
  const findings = [...evaluation.findings, ...operations.findings, ...bindings.findings];
  const effects = new Map(reference.effects.map((effect) => [effect.ruleId, effect]));
  for (const application of applications) {
    const { ruleId, target, controls } = application;
    const { fact } = effects.get(ruleId);
    const paths = fact === "binding" ? bindings.paths : files.filter((file) => within(target.paths, file));
    const active = new Set(paths.filter((file) => isRuleEnabled(rules, ruleId, file)));
    const unknown = fact === "binding" ? bindings.unknown :
      fact === "operation" ? operations.unknown :
        fact === "edge" ? graph.unknown ?? [] :
          fact === "adapter" ? [...evaluation.unknown, ...ports.unknown] : [];
    const unresolved = unknown.filter((item) => (!item.ruleId || item.ruleId === ruleId) && active.has(item.file ?? item.path));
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
export function runWorkspacePackagePorts({ root, config, projects, graph, selected, scope, inventory, resolverContext }) {
  const output = { diagnostics: [], errors: [], unknown: [], execution: [] };
  const graphs = [];
  const tooling = config.tooling ?? config.model.tooling;
  const rules = tooling.rules;
  let resolver;
  for (const pkg of config.model.packages) {
    if (!scope.full && !scope.selectedWorkspaceIds.includes(pkg.workspaceId)) continue;
    const references = packagePortReferences(pkg);
    if (!references.length) continue;
    const files = packagePortFiles(inventory, pkg, tooling);
    for (const reference of references) {
      const applications = packagePortApplications(pkg, rules, reference);
      try {
        let ports = declaredPackagePorts(reference);
        if (selected) {
          resolver ??= createWorkspaceResolver({ root, config, inventory, projects, resolverContext: resolverContext ?? createResolverContext() });
          ports = collectPackagePortFacts({ root, settings: { ...tooling, root, resolverContext }, reference, files,
            resolveTypeSpecifier: resolver.resolve });
          if (!files.length) output.unknown.push(...ports.unknown);
        }
        evaluateOwner({ reference, files, graph, ports, applications, rules, selected, output });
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
