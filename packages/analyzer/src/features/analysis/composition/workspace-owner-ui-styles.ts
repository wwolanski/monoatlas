import path from "node:path";

import { isOwnerNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext, ProviderOutput, WorkspaceContext, WorkspaceOperations } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { resolverOptions } from "#src/features/analysis/composition/workspace-cache.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { isProductionStyleAsset, styleSourcePattern, testStylePath } from "#src/features/analysis/domain/ui-style-scope.js";
import { observeStyleExportProfile } from "#src/features/analysis/infrastructure/checks/ui-style-profile.js";
import { checkUiStyles } from "#src/features/analysis/infrastructure/checks/ui-styles.js";
import type { UiStyleApplication } from "#src/features/analysis/infrastructure/checks/ui-styles.types.js";
import { type StyleIntegrityScope, type UiStyleIntegrity, portableScopes } from "#src/features/architecture/index.js";
import { resolveUiPolicies } from "#src/features/architecture/inspection.js";
import { createWorkspaceResolver } from "#src/features/repository/workspace.js";
import { isRuleExcepted } from "#src/features/rules/controls.js";
import { clientStageExecutors, executorProducer } from "#src/features/rules/index.js";

const executor = { provider: "monoatlas", integration: "native", rule: "style-policy" };
const rules = new Set(clientStageExecutors["style-policy"].filter(({ ruleId }) =>
  executorProducer(ruleId, executor, "react-client") === "repository").map(({ ruleId }) => ruleId));

const within = (file: string, root: string) => root === "." || file === root || file.startsWith(`${root}/`);
const scoped = (file: string, scope: StyleIntegrityScope) => scope.paths.some((root) => within(file, root)) &&
  !scope.excludedPaths?.some((root) => within(file, root));

function manifestExportTargets(value: unknown): string[] {
  if (typeof value === "string") return value.startsWith("./") ? [value] : [];
  return value && typeof value === "object" ? Object.values(value as Record<string, unknown>).flatMap(manifestExportTargets) : [];
}

function stylesheetExports(input: ProviderContext, files: readonly string[]): string[] {
  return input.inventory.nodes.flatMap((node) => {
    if (node.owner?.kind !== "package" || !node.manifest || !("exports" in node.manifest)) return [];
    const targets = manifestExportTargets(node.manifest.exports).map((target) => path.posix.join(node.root, target));
    return files.filter((file) => styleSourcePattern.test(file) && within(file, node.root) && targets.some((target) => {
      const wildcard = target.indexOf("*");
      if (wildcard === -1) return target === file;
      // Any potential wildcard export keeps a stylesheet outside private-unused proof.
      return file.startsWith(target.slice(0, wildcard)) && file.endsWith(target.slice(target.lastIndexOf("*") + 1));
    }));
  });
}

/** The declared contract relations participate in the affected-owner closure. */
export const uiAffectedPolicyContext: NonNullable<WorkspaceOperations["affectedPolicyContext"]> = (context: WorkspaceContext) => {
  const { model } = context.config;
  const { applications, catalog, audits } = resolveUiPolicies(model);
  const ownerWorkspace = (owner: string) => {
    const [kind, id] = owner.split(":");
    return kind === "package" ? model.packages.find((pkg) => pkg.id === id)?.workspaceId
      : kind === "application" || kind === "business-unit" ? model.applications.find((app) => app.id === id)?.workspaceId : undefined;
  };
  const relationships: { provider: string; consumer: string }[] = [];
  for (const contract of catalog) {
    const provider = ownerWorkspace(contract.owner);
    if (!provider) continue;
    for (const { owner } of contract.affects) {
      const consumer = ownerWorkspace(owner);
      if (consumer) relationships.push({ provider, consumer });
    }
  }
  for (const application of applications.filter(({ ruleId }) => ruleId === "STYLE-008")) {
    const decision = application.parameters.decision as UiStyleIntegrity;
    if (!("workspaceId" in application.repositoryOwner)) continue;
    for (const source of decision.customProperties?.styleSources ?? []) {
      const provider = ownerWorkspace(source.owner);
      if (provider) relationships.push({ provider, consumer: application.repositoryOwner.workspaceId });
    }
  }
  // CSS @import, runtime stylesheet loads and potential new importers are not
  // denoted by the ordinary TS dependency graph. Preserve conservative coverage.
  const changedPaths = context.scope?.mode === "affected" ? context.scope.paths : [];
  const hasStyleIntegrity = applications.some(({ ruleId }) => ["STYLE-007", "STYLE-008", "STYLE-016", "STYLE-017"].includes(ruleId));
  const importerGraphRequired = audits.length > 0 || applications.some(({ ruleId }) => ruleId === "STYLE-016");
  const extra = hasStyleIntegrity && changedPaths.some((file) => styleSourcePattern.test(file)) ||
    importerGraphRequired && changedPaths.some((file) => /\.(?:[cm]?[jt]sx?|html)$/.test(file));
  return { relationships, additionalAffectedReasons: extra ? ["stylesheet-importer-context-not-established-before-selection"] : [] };
};

/** Execute opted-in UI policies against one shared production fact inventory. */
export function checkWorkspaceUiStyles(input: ProviderContext): ProviderOutput {
  const { config, inventory, root, analysisScope } = input;
  const model = config.model;
  const policies = resolveUiPolicies(model);
  const selected = (workspaceId: string) => analysisScope.full || analysisScope.selectedWorkspaceIds.includes(workspaceId);
  const commandSelected = isOwnerNativeCheckSelected(input.command, input.eslintArgs);
  const candidates = policies.applications.filter((application) => rules.has(application.ruleId) && application.applicability === "applicable");
  const inSelection = (application: typeof candidates[number]) => commandSelected && "workspaceId" in application.repositoryOwner && selected(application.repositoryOwner.workspaceId);
  const applications = candidates.filter(inSelection);
  const audits = commandSelected ? policies.audits.filter((audit) => selected(audit.workspaceId)) : [];
  const output: ProviderOutput = { diagnostics: [], errors: [], execution: [] };
  for (const application of candidates.filter((candidate) => !inSelection(candidate))) {
    const [scope] = application.parameters.scope as readonly StyleIntegrityScope[];
    output.execution.push({ owner: application.repositoryOwner, ...createExecutionRecord({
      executor, ruleId: application.ruleId, ruleApplicationId: application.id, status: !application.controls.enabled ? "disabled" : "not-selected",
      scope: { kind: "paths", paths: [...scope.paths], coverage: "unknown", description: commandSelected ? "Owner omitted from style analysis." : "Style analysis is excluded by command selection." },
    }) });
  }
  if (!applications.length && !audits.length) return output;

  const testRoots = model.applications.flatMap(({ paths }) => paths.tests ? [paths.tests] : []);
  const paths = [
    ...inventory.files.filter((file) => !file.testOnly && !file.toolingConfig && !/\.d\.[cm]?ts$/.test(file.path)).map((file) => file.path),
    ...(inventory.assetFiles ?? []).filter((file) => isProductionStyleAsset(file, testRoots)),
  ];
  const workspaceRoots = new Map(inventory.nodes.map((node) => [node.id, node.root]));
  const styleProfiles = new Map<string, string[]>();
  const profileUnknown = (workspaceId: string, convention: NonNullable<UiStyleIntegrity["moduleExports"]>["exportConvention"]) => {
    const ownerRoot = workspaceRoots.get(workspaceId) ?? ".";
    const profileKey = JSON.stringify([ownerRoot, convention]);
    if (!styleProfiles.has(profileKey)) styleProfiles.set(profileKey, observeStyleExportProfile(root, ownerRoot, convention));
    return styleProfiles.get(profileKey) ?? [];
  };
  const prepared: UiStyleApplication[] = applications.map((application) => {
    const [scope] = application.parameters.scope as readonly StyleIntegrityScope[];
    const decision = application.parameters.decision as Partial<UiStyleIntegrity>;
    const supplies = decision.customProperties;
    const convention = decision.moduleExports?.exportConvention;
    const exportProfileUnknown = convention && "workspaceId" in application.repositoryOwner ? profileUnknown(application.repositoryOwner.workspaceId, convention) : [];
    const styleSourceScopes: readonly StyleIntegrityScope[] = supplies?.styleSources ?? [];
    const unknown = inventory.excluded.flatMap((entry) => {
      if (typeof entry !== "object" || !entry || !("path" in entry) || typeof entry.path !== "string") return [];
      if (testStylePath.test(entry.path)) return [];
      return scoped(entry.path, scope) || styleSourceScopes.some((source) => scoped(entry.path as string, source)) || application.ruleId === "STYLE-016"
        ? [`${entry.path}: production source excluded from the style inventory.`] : [];
    });
    for (const source of styleSourceScopes) if (!paths.some((file) => scoped(file, source))) unknown.push(`${source.owner} (${source.paths.join(", ")}): declared style source has no observed production files.`);
    return { id: application.id, ruleId: application.ruleId, scope, convention,
      styleSourceScopes, externalSupplies: supplies?.externalSupplies.flatMap(({ names }) => names),
      rules: { [application.ruleId]: application.controls }, unknown,
      exportProfileUnknown };
  });
  const contextScopes = [...prepared.map(({ scope }) => scope), ...audits];
  const ownerScopes = policies.ownerScopes;
  const ownerScopesByWorkspace = Map.groupBy(ownerScopes, ({ workspaceId }) => workspaceId);
  const ownerRelationships = input.graph.edges.flatMap((edge) => {
    if (edge.status !== "resolved" || !edge.path || !edge.fromWorkspaceId || !edge.toWorkspaceId) return [];
    const source = ownerScopesByWorkspace.get(edge.fromWorkspaceId)?.find((scope) => scoped(edge.path!, scope));
    const targetPath = edge.sourceTarget ?? edge.target;
    const target = targetPath && ownerScopesByWorkspace.get(edge.toWorkspaceId)?.find((scope) => scoped(targetPath, scope));
    return source && target ? [{ from: source.owner, to: target.owner }] : [];
  });
  for (const contract of policies.catalog) for (const affected of contract.affects) ownerRelationships.push({ from: affected.owner, to: contract.owner });
  const needImporterContext = audits.length > 0 || applications.some(({ ruleId }) => ruleId === "STYLE-016");
  const productionFiles = paths.filter((file) => needImporterContext || styleSourcePattern.test(file) ||
    contextScopes.some((scope) => scoped(file, scope)) || prepared.some(({ styleSourceScopes }) => styleSourceScopes?.some((source) => scoped(file, source))));
  const publicStyles = [...stylesheetExports(input, productionFiles), ...model.packages.flatMap((pkg) => [
    ...portableScopes({ pkg }).flatMap((scope) => scope.publicStyles ?? []),
    ...pkg.policy.sourceEntrypoints.filter((source) => styleSourcePattern.test(source)).map((source) => path.posix.join(pkg.root, source)),
    ...Object.values(pkg.contract?.entries ?? {}).filter(({ kind, source }) => kind === "asset" && styleSourcePattern.test(source))
      .map(({ source }) => path.posix.join(pkg.root, source)),
  ])];
  const fileSet = new Set(productionFiles);
  const moduleProfiles: NonNullable<Parameters<typeof checkUiStyles>[0]["moduleProfiles"]> = Object.fromEntries(policies.applications.flatMap((application) => {
    if (application.ruleId !== "STYLE-007" || !("workspaceId" in application.repositoryOwner)) return [];
    const [scope] = application.parameters.scope as readonly StyleIntegrityScope[];
    const convention = (application.parameters.decision as UiStyleIntegrity).moduleExports?.exportConvention;
    if (!convention) return [];
    const unknown = profileUnknown(application.repositoryOwner.workspaceId, convention);
    return productionFiles.filter((file) => file.endsWith(".module.css") && scoped(file, scope)).map((file) => [file, { convention, unknown }]);
  }));
  const resolver = createWorkspaceResolver(resolverOptions(input));
  const resolveTarget = (file: string, specifier: string) => {
    if (specifier.startsWith("/") && !specifier.startsWith("//")) {
      const owner = inventory.nodes.filter((node) => within(file, node.root)).sort((left, right) => right.root.length - left.root.length)[0];
      const target = owner && path.posix.join(owner.root, specifier.slice(1));
      return target && fileSet.has(target) ? target : null;
    }
    const targetFor = (value: string) => {
      const result = resolver.resolve({ path: file, specifier: value, host: "browser" });
      const target = result.sourceTarget ?? result.target;
      return result.status === "resolved" && target && fileSet.has(target) ? target : null;
    };
    return targetFor(specifier) ?? (styleSourcePattern.test(file) && !specifier.startsWith(".") && !specifier.startsWith("/")
      ? targetFor(`./${specifier}`) : null);
  };
  try {
    const result = checkUiStyles({ root, files: productionFiles, applications: prepared, contracts: policies.catalog,
      publicStyles, ignores: config.tooling.ignores, auditScopes: audits, resolveTarget, moduleProfiles, ownerScopes, ownerRelationships });
    output.diagnostics = result.diagnostics;
    output.styles = result.styles;
    output.styleEvidence = result.evidence;
    const byId = new Map(result.evidence.map((entry) => [entry.applicationId, entry]));
    for (const application of applications) {
      const found = byId.get(application.id);
      const [scope] = application.parameters.scope as readonly StyleIntegrityScope[];
      const applicable = productionFiles.filter((file) => scoped(file, scope));
      const excepted = applicable.filter((file) => isRuleExcepted({ [application.ruleId]: application.controls }, application.ruleId, file));
      const allExcepted = applicable.length > 0 && excepted.length === applicable.length;
      const status = !application.controls.enabled ? "disabled" : allExcepted ? "excepted" : !applicable.length ? "not-applicable"
        : found?.coverage === "observed" ? "completed" : "unknown";
      const description = status === "disabled" ? `Control disabled for ${scope.owner}.`
        : status === "excepted" ? `Configured exceptions exclude observed paths for ${scope.owner}.`
          : found?.unknown.join("\n") || `Observed styles and production source for ${scope.owner}.`;
      output.execution.push({ owner: application.repositoryOwner, ...createExecutionRecord({
        executor, ruleId: application.ruleId, ruleApplicationId: application.id, status, scope: { kind: "paths", paths: status === "disabled" || allExcepted ? applicable : found?.paths ?? [],
          coverage: status === "completed" ? "observed" : "unknown", description },
      }) });
      if (application.controls.enabled && !allExcepted && excepted.length) {
        output.execution.push({ owner: application.repositoryOwner, ...createExecutionRecord({
          executor, ruleId: application.ruleId, ruleApplicationId: application.id, status: "excepted", scope: { kind: "paths", paths: excepted,
            coverage: "unknown", description: `Configured exceptions exclude these paths for ${scope.owner}.` },
        }) });
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    output.errors.push({ stage: "style-policy", code: "input-error", message });
    for (const application of applications) output.execution.push({ owner: application.repositoryOwner,
      ...createExecutionRecord({ executor, ruleId: application.ruleId, ruleApplicationId: application.id, status: application.controls.enabled ? "failed" : "disabled",
        scope: { kind: "paths", coverage: "unknown", description: message }, error: { message } }) });
  }
  return output;
}
