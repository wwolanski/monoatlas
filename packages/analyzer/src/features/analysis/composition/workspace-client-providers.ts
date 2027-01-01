import path from "node:path";

import type { WorkspaceProject, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { checkLibraryDependencies } from "#src/features/analysis/composition/operations/library-dependencies.js";
import { checkReactPlatform } from "#src/features/analysis/composition/operations/react-platform.js";
import { checkReferenceStructure } from "#src/features/analysis/composition/operations/reference-structure.js";
import { checkSourceDirectory } from "#src/features/analysis/composition/operations/source-directory.js";
import { compositionBindingEntries, evaluateCompositionEntries, portBindingRuleId } from "#src/features/analysis/composition/port-adapter-checks.js";
import type { ClientAnalysis, Evidence, LocalReferences, Reference, ScopedConfig } from "#src/features/analysis/composition/workspace-client.types.js";
import { checkWorkspacePortRealizationApplications } from "#src/features/analysis/composition/workspace-port-realization.js";
import { runWorkspaceTypeLocality } from "#src/features/analysis/composition/workspace-type-locality.js";
import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { checkStyles } from "#src/features/analysis/infrastructure/checks/styles.js";
import { evaluatePortAdapterOperationContracts, featurePublicEntryPaths, portAdapterOperationBoundaries } from "#src/features/architecture/index.js";
import type { extensionRuleApplications } from "#src/features/architecture/inspection.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import type { createResolverContext } from "#src/features/repository/resolver.js";
import { collectPortAdapterFacts } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

type PortRealizationApplication = ReturnType<typeof extensionRuleApplications>[number];
type CheckExecutor = Executor & { ruleId?: string };
type StageEvidence = { paths: string[]; coverage: string; status?: ExecutionRecord["status"];
  markerAudit?: { paths: string[]; coverage: string }; starterAudit?: { paths: string[]; coverage: string } };
type Diagnostic = ReturnType<typeof createDiagnostic>;
interface StageContext {
  localReferences?: LocalReferences;
  root: string;
  repositoryRoot: string;
  config: ScopedConfig;
  projects: WorkspaceProject[];
  files?: string[];
  executors?: CheckExecutor[];
  eligibleFiles: string[];
  requiredFiles: string[];
  resolverContext: ReturnType<typeof createResolverContext>;
  portReferences: Reference[];
  portRealizationApplications?: PortRealizationApplication[];
  portRealizationExecution?: WorkspaceRecord[];
  portRealizationFullCheck?: boolean;
  resolveTypeSpecifier?: NonNullable<Parameters<typeof collectPortAdapterFacts>[0]>["resolveTypeSpecifier"];
}

const ruleDefinitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const relative = (root: string, target: string) => path.relative(root, target).split(path.sep).join("/");
const inside = (parent: string, child: string) => parent === child || child.startsWith(`${parent}${path.sep}`);

export function cleanExecutor({ control, ...executor }: CheckExecutor & {control: unknown}): CheckExecutor {
  void control;
  return executor;
}

function typeLocalityDiagnostics(config: ScopedConfig, projects: WorkspaceProject[], evidence: Evidence, repositoryRoot: string, eligibleFiles: string[], requiredFiles: string[], portReferences: Reference[], localReferences: LocalReferences) {
  return runWorkspaceTypeLocality({ root: config.root, repositoryRoot, config, projects, eligibleFiles,
    requiredFiles, localReferences,
    sourceRoots: [config.paths.source, config.paths.packages].filter((path): path is string => !!path),
    featuresRoot: config.paths.features, packagesRoot: config.paths.packages, portReferences, evidence }).diagnostics;
}

export function providerForStage(stageId: string, context: StageContext, evidence: Evidence): ClientAnalysis["diagnostics"] {
  const { root, repositoryRoot, config } = context;
  switch (stageId) {
    case "react-platform":
      return checkReactPlatform({ root, repositoryRoot, paths: config.paths, ruleControls: config.rules });
    case "reference-structure":
      return checkReferenceStructure(config, { onEvidence: (detail: StageEvidence) => { evidence.reference = detail; } });
    case "type-locality":
      return typeLocalityDiagnostics(config, context.projects, evidence, repositoryRoot, context.eligibleFiles, context.requiredFiles, context.portReferences, context.localReferences);
    case "port-adapter-bindings":
      return portAdapterBindingDiagnostics(context, evidence);
    case "style-policy":
      return checkStyles(config, { onEvidence: ({ ruleId, paths, coverage }) => { evidence[ruleId] = { paths, coverage }; } });
    case "source-directory":
      return checkSourceDirectory({ root, defaultDirectory: config.paths.source, ruleControls: config.rules });
    case "library-dependencies":
      return checkLibraryDependencies(config);
    default:
      throw new TypeError(`Unsupported client provider stage ${stageId}.`);
  }
}

function portAdapterBindingDiagnostics({ repositoryRoot, config, files = [], portReferences, resolverContext, resolveTypeSpecifier,
  portRealizationApplications = [], portRealizationExecution = [], portRealizationFullCheck = false, executors = [] }: StageContext, evidence: Evidence) {
  const references = portReferences.filter((reference) => reference.nodes.some((node) => node.nodeId === "feature.adapters-dir"))
    .map((reference) => {
      const feature = reference.nodes.find(({ role }) => role === "feature");
      const publicEntry = reference.nodes.find(({ nodeId }) => nodeId === "feature.public-entry");
      if (!feature || !publicEntry || !reference.nodes.some(({ nodeId }) => nodeId === "feature.ports-in-dir")) return reference;
      const publicPaths = featurePublicEntryPaths(feature.path, getRuleControl(config.rules, "BOUNDARY-007").options.entrypoints as string[] | undefined);
      return { ...reference, nodes: [...reference.nodes.filter((node) => node !== publicEntry),
        ...publicPaths.map((file) => ({ ...publicEntry, path: file }))] };
    });
  const directional = references.filter((reference) => reference.nodes.some((node) => node.nodeId === "feature.ports-in-dir"));
  const { boundaries, entries } = compositionBindingEntries(references, getRuleControl(config.rules, portBindingRuleId).options?.entries ?? []);
  const pathsForRule = (ruleId: string) => {
    if (ruleId === portBindingRuleId) return entries.map(({ file }) => file);
    const targets = directional.flatMap((reference) => reference.nodes)
      .filter(({ nodeId }) => nodeId === portAdapterOperationBoundaries[ruleId as keyof typeof portAdapterOperationBoundaries]).map(({ path: target }) => target);
    return files.map((file) => relative(repositoryRoot, file)).filter((file) => targets.some((target) => inside(target, file)));
  };
  const activePaths = new Map<string, Set<string>>();
  for (const { ruleId } of executors) {
    if (!ruleId || executors.some((executor) => executor.rule === "port-realization" && executor.ruleId === ruleId)) continue;
    const paths = [...new Set(pathsForRule(ruleId))].sort();
    const active = paths.filter((file) =>
      isRuleEnabled(config.rules, ruleId, path.resolve(repositoryRoot, file), { root: config.ownerRoot }));
    evidence[ruleId] = { paths, coverage: "observed", status: !paths.length ? "not-applicable" : !active.length ? "excepted" : "completed" };
    if (active.length) activePaths.set(ruleId, new Set(active));
  }
  if (!activePaths.size && !portRealizationApplications.length) return [];

  const graph = { ...collectPortAdapterFacts({
    root: repositoryRoot, settings: { ...config, root: repositoryRoot, resolverContext }, semanticPortTypes: config.semanticPortTypes, references, files, contractFiles: files, resolveTypeSpecifier,
  }), boundaries };
  const operationResults = evaluatePortAdapterOperationContracts(graph.contracts);
  const bindingEntries = entries.filter(({ file }) => activePaths.get(portBindingRuleId)?.has(file));
  const bindingResults = bindingEntries.length ? references.map((reference) =>
    evaluateCompositionEntries(graph, reference.nodes.find((node) => node.role === "feature")?.owner, bindingEntries)) : [];
  for (const item of operationResults.unknown) {
    if (activePaths.get(item.ruleId)?.has(item.file)) evidence[item.ruleId].coverage = "unknown";
  }
  if (bindingResults.some(({ unknown }) => unknown.length)) evidence[portBindingRuleId].coverage = "unknown";
  const realization = checkWorkspacePortRealizationApplications({ graph, applications: portRealizationApplications,
    boundary063Entries: entries, fullCheck: portRealizationFullCheck });
  for (const item of realization.execution) {
    if (item.ruleId) evidence[item.ruleId] = { paths: item.scope.paths, coverage: item.scope.coverage, status: item.status as ExecutionRecord["status"] };
    portRealizationExecution.push(item);
  }
  const nativeFindings = [...operationResults.findings, ...bindingResults.flatMap(({ findings }) => findings)]
    .filter(({ ruleId, path: file }) => activePaths.get(ruleId)?.has(file))
    .map((finding) => {
      const { ruleId, path: file, line, column, details } = finding;
      const definition = ruleDefinitions.get(ruleId)!;
      return createDiagnostic({
        ruleId,
        capability: definition.capability ?? "architecture.ports",
        provider: { id: "monoatlas", rule: executors.find((executor) => executor.ruleId === ruleId)!.rule, version: "1" },
        severity: (("severity" in finding && finding.severity) || getRuleControl(config.rules, ruleId).severity || definition.defaultSeverity),
        certainty: definition.certainty as Diagnostic["certainty"],
        location: { file: path.resolve(repositoryRoot, file), line, column },
        message: `${details} ${definition.fix}`,
        evidence: finding,
        fix: { available: false, automatic: false },
      });
    });
  const realizationDiagnostics = realization.diagnostics.map((diagnostic) => diagnostic.location?.file
    ? { ...diagnostic, location: { ...diagnostic.location, file: path.resolve(repositoryRoot, diagnostic.location.file) } }
    : diagnostic);
  return [...nativeFindings, ...realizationDiagnostics];
}

export function stageScope(stageId: string, executor: CheckExecutor, evidence: Evidence): StageEvidence {
  const ruleEvidence = executor.ruleId ? evidence[executor.ruleId] : null;
  if (ruleEvidence && Array.isArray(ruleEvidence.paths) && ["observed", "unknown"].includes(ruleEvidence.coverage)) {
    return { paths: ruleEvidence.paths, coverage: ruleEvidence.coverage, status: ruleEvidence.status };
  }
  if (stageId === "reference-structure" && executor.ruleId === "STRUCTURE-014" && evidence.reference?.markerAudit) {
    return evidence.reference.markerAudit;
  }
  if (stageId === "reference-structure" && executor.ruleId === "DEAD-006" && evidence.reference?.starterAudit) {
    return evidence.reference.starterAudit;
  }
  if (stageId === "reference-structure" && evidence.reference) {
    return { paths: evidence.reference.paths, coverage: evidence.reference.coverage };
  }
  return { paths: [], coverage: "unknown" };
}

export function rebaseDiagnostic(diagnostic: Diagnostic, ownerRoot: string, ownerRootRelative: string): Diagnostic {
  if (!diagnostic.location?.file) return diagnostic;
  const file = path.isAbsolute(diagnostic.location.file)
    ? relative(ownerRoot, diagnostic.location.file)
    : diagnostic.location.file.split(path.sep).join("/");
  const prefix = ownerRootRelative === "." ? "" : `${ownerRootRelative}/`;
  const repositoryFile = `${prefix}${file}`;
  const rebased = { ...diagnostic, location: { ...diagnostic.location, file: repositoryFile } };
  const evidence = diagnostic.evidence;
  if (!evidence || typeof evidence !== "object") return rebased;
  if (diagnostic.ruleId === "STRUCTURE-003") return { ...rebased, evidence: { ...evidence, path: repositoryFile } };
  if (diagnostic.ruleId === "STRUCTURE-005") return { ...rebased, evidence: { ...evidence, expectedPath: repositoryFile } };
  return rebased;
}
