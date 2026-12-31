import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext, ProviderOutput, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { checkSourceDirectory } from "#src/features/analysis/composition/operations/source-directory.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { checkPortableStructure } from "#src/features/analysis/infrastructure/checks/reference-structure.js";
import { portableScopeNodes, portableScopes, type PortableScope, type RepositoryOwner } from "#src/features/architecture/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { isUntouchedOptionalSeedCommentTemplate } from "#src/features/seed/index.js";

const STRUCTURE_RULES = ["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007", "STRUCTURE-014", "DEAD-006", "PLACEMENT-003"] as const;
type Rules = ProviderContext["config"]["tooling"]["rules"];

interface Target {
  scope: PortableScope;
  owner: RepositoryOwner;
  workspaceId: string;
  rules: Rules;
  featureRoot?: string;
  publicEntry?: string;
}

function targetsFor(context: ProviderContext): Target[] {
  const { config, inventory, analysisScope } = context;
  const selected = new Set(analysisScope.selectedWorkspaceIds);
  const targets: Target[] = [];
  for (const application of config.model.applications) {
    if (application.profile.id !== "node-server" || application.architecture?.profile !== "module-layered" || !selected.has(application.workspaceId)) continue;
    const rules = { ...config.tooling.rules, ...application.rules };
    for (const [index, scope] of portableScopes({ application }).entries()) {
      targets.push({ scope, owner: application.owner, workspaceId: application.workspaceId, rules,
        ...(index === 0 ? { featureRoot: application.paths.units } : {}),
        publicEntry: `${scope.root}/${application.architecture.entries.public}` });
    }
  }
  for (const pkg of config.model.packages) {
    if (!selected.has(pkg.workspaceId)) continue;
    const scopes = portableScopes({ pkg });
    const featureRoot = pkg.policy.layout === "feature-layered"
      ? (() => {
          const value = pkg.policy.layers.application?.split("/{feature}/")[0];
          return value ? (pkg.root === "." ? value : `${pkg.root}/${value}`) : undefined;
        })()
      : undefined;
    for (const [index, scope] of scopes.entries()) targets.push({ scope, owner: pkg.owner, workspaceId: pkg.workspaceId,
      rules: config.tooling.rules, ...(featureRoot && index === 0 ? { featureRoot } : {}) });
  }
  const managed = new Set(inventory.nodes.filter((node) => node.managed).map((node) => node.id));
  return targets.filter(({ workspaceId }) => managed.has(workspaceId));
}

function sourceOwners(context: ProviderContext) {
  const { config, inventory, analysisScope } = context;
  const selected = new Set(analysisScope.selectedWorkspaceIds);
  const managed = new Set(inventory.nodes.filter((node) => node.managed).map((node) => node.id));
  return [
    ...config.model.applications.filter((application) => application.profile.id === "node-server" && application.architecture?.profile === "module-layered" && selected.has(application.workspaceId) && managed.has(application.workspaceId))
      .map((application) => ({ owner: application.owner, workspaceId: application.workspaceId,
        sourceRoot: application.paths.source, rules: { ...config.tooling.rules, ...application.rules } })),
    ...config.model.packages.filter((pkg) => selected.has(pkg.workspaceId) && managed.has(pkg.workspaceId))
      .flatMap((pkg) => (pkg.policy.portable?.sourceRoots ?? []).map((sourceRoot) => ({
        owner: pkg.owner, workspaceId: pkg.workspaceId,
        sourceRoot: pkg.root === "." ? sourceRoot : `${pkg.root}/${sourceRoot}`, rules: config.tooling.rules,
      }))),
  ];
}

function record(owner: RepositoryOwner, ruleId: string, status: ExecutionRecord["status"], paths: readonly string[], description: string) {
  return { ...createExecutionRecord({
    executor: { provider: "monoatlas", integration: "native", rule: ruleId === "STRUCTURE-001" ? "source-directory" : "reference-structure" },
    ruleId, status,
    scope: { kind: "paths", paths, coverage: status === "completed" ? "observed" : "unknown", description },
  }), owner } as WorkspaceRecord;
}

function selectedPaths(target: Target, ruleId: string): string[] {
  const { scope } = target;
  if (ruleId === "STRUCTURE-003") return [scope.root];
  if (ruleId === "STRUCTURE-004") return portableScopeNodes(scope).filter((node) => node.required || node.presence === "required").map(({ path }) => path);
  if (ruleId === "STRUCTURE-005") return target.publicEntry ? [target.publicEntry] : [];
  if (ruleId === "STRUCTURE-006") return portableScopeNodes(scope).filter((node) => node.open === false && node.kind === "directory" && !node.allowFiles).map(({ path }) => path);
  if (ruleId === "STRUCTURE-014") return portableScopeNodes(scope).filter((node) => node.open !== false && node.kind === "directory" &&
    (node.required || node.presence === "required" || node.presence === "optional")).map(({ path }) => path);
  if (ruleId === "DEAD-006") return portableScopeNodes(scope).filter((node) => node.open !== false && node.kind === "file" && node.contentKind === "starter" &&
    node.presence === "optional" && node.templateId && Number.isInteger(node.templateVersion)).map(({ path }) => path);
  if (ruleId === "STRUCTURE-007") return target.featureRoot ? [target.featureRoot] : [];
  const assets = scope.layers.assets ?? scope.reference?.nodes.find((node) => node.role === "assets")?.path;
  return assets ? [assets] : [];
}

function isExcepted(rules: Rules, ruleId: string, paths: readonly string[], root: string) {
  return paths.length > 0 && paths.every((file) => !isRuleEnabled(rules, ruleId, file, { root }));
}

/** Run structure requirements in selected server modules and package contexts. */
export function checkWorkspaceStructure(context: ProviderContext): Pick<ProviderOutput, "diagnostics" | "execution" | "errors"> {
  const { root, config, command = "check", eslintArgs = [], inventory } = context;
  const diagnostics: ProviderOutput["diagnostics"] = [];
  const execution: WorkspaceRecord[] = [];
  const errors: ProviderOutput["errors"] = [];
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const targets = targetsFor(context);
  const diagnosticKeys = new Set<string>();
  const sourceExecutionKeys = new Set<string>();

  for (const { owner, workspaceId, sourceRoot, rules } of sourceOwners(context)) {
    const control = getRuleControl(rules, "STRUCTURE-001");
    const sourcePath = typeof control.options.directory === "string" ? control.options.directory : sourceRoot;
    if (selected) {
      for (const diagnostic of checkSourceDirectory({ root, defaultDirectory: sourceRoot, ruleControls: rules })) {
        const key = `${diagnostic.ruleId}\0${diagnostic.location?.file ?? ""}`;
        if (diagnosticKeys.has(key)) continue;
        diagnosticKeys.add(key);
        diagnostics.push(diagnostic);
      }
    }
    const executionKey = `${owner.kind}:${workspaceId}\0${sourcePath}`;
    if (!sourceExecutionKeys.has(executionKey)) {
      sourceExecutionKeys.add(executionKey);
      execution.push(record(owner, "STRUCTURE-001", !selected ? "command-excluded" : !control.enabled ? "disabled" : isExcepted(rules, "STRUCTURE-001", [sourcePath], root) ? "excepted" : "completed",
        [sourcePath], `${workspaceId} source directory`));
    }
  }

  // Every scope uses the same Git policy. Observe it once for this pass,
  // independently of the inventory's explicitly required paths.
  const selection = selected && targets.length && config.tooling.respectGitignore !== false
    ? observeRepositorySelection(root) : undefined;
  for (const target of targets) {
    let evidence: { paths: string[]; coverage: "observed" | "unknown" } = { paths: [], coverage: "unknown" };
    if (selected) {
      const files = inventory.files.filter((file) => file.workspaceId === target.workspaceId);
      const local = checkPortableStructure({ root, scope: { ...target.scope, publicEntry: target.publicEntry }, rules: target.rules,
        ignores: config.tooling.ignores ?? [], files, featureRoot: target.featureRoot, selection,
        isUntouchedTemplate: isUntouchedOptionalSeedCommentTemplate,
        respectGitignore: config.tooling.respectGitignore, onEvidence: (value) => { evidence = value; } });
      for (const diagnostic of local) {
        const key = `${diagnostic.ruleId}\0${diagnostic.location?.file ?? ""}`;
        if (diagnosticKeys.has(key)) continue;
        diagnosticKeys.add(key);
        diagnostics.push(diagnostic);
      }

    }

    for (const ruleId of STRUCTURE_RULES) {
      const paths = selectedPaths(target, ruleId);
      if (!paths.length) continue;
      const control = getRuleControl(target.rules, ruleId);
      const excepted = isExcepted(target.rules, ruleId, paths, root);
      const observedPaths = paths.filter((file) => evidence.paths.includes(file));
      const completed = evidence.coverage === "observed" && observedPaths.length > 0 &&
        (!["STRUCTURE-014", "DEAD-006"].includes(ruleId) || selection?.status === "git");
      execution.push(record(target.owner, ruleId, !selected ? "command-excluded" : !control.enabled ? "disabled" : excepted ? "excepted" : completed ? "completed" : "prerequisite-missing",
        paths, `${target.workspaceId}/${target.scope.name} structure`));
    }
  }
  return { diagnostics, execution, errors };
}
