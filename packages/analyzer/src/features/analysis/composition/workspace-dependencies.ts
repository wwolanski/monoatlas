import path from "node:path";

import type { ProviderContext, ProviderOutput, WorkspaceNode } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { checkReactPlatform } from "#src/features/analysis/composition/operations/react-platform.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { checkLibraryDependencyRequirements } from "#src/features/analysis/infrastructure/checks/library-dependencies.js";
import type { LibraryDependencyRequirementScope } from "#src/features/analysis/infrastructure/checks/library-dependencies.types.js";
import { portableScopes, resolvePortableIntegrations } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { isRuleEnabled, getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

const DEPENDENCY_RULES = ["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012", "DEPS-013"] as const;
type DependencyRule = typeof DEPENDENCY_RULES[number];

const definitions = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));

function manifestPath(root: string, node: WorkspaceNode): string {
  return path.resolve(root, node.manifestPath ?? path.join(node.root, "package.json"));
}
const relativePath = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/") || "package.json";

function ownerScopes(context: ProviderContext) {
  const selected = new Set(context.analysisScope.selectedWorkspaceIds);
  return context.graph.nodes.filter((node) => {
    if (!node.managed || !selected.has(node.id)) return false;
    if (node.owner?.kind === "package") return true;
    if (node.owner?.kind !== "application") return false;
    return context.config.model.applications.find(({ id }) => id === node.owner?.applicationId)?.profile.id === "node-server";
  });
}

function ownerPlan(context: ProviderContext, node: WorkspaceNode): {
  label: string;
  manifest: string;
  owner: NonNullable<WorkspaceNode["owner"]>;
  rules: Record<string, unknown>;
  integrations: LibraryDependencyRequirementScope["integrations"];
  react: boolean;
  reactFields: ("dependencies" | "devDependencies" | "optionalDependencies" | "peerDependencies")[];
  reactPackages: ("react" | "react-dom")[];
} {
  const root = context.root;
  const manifest = manifestPath(root, node);
  const owner = node.owner!;
  const app = owner.kind === "application"
    ? context.config.model.applications.find((entry) => entry.id === owner.applicationId)
    : undefined;
  const pkg = owner.kind === "package"
    ? context.config.model.packages.find((entry) => entry.id === owner.packageId)
    : undefined;
  const scopes = portableScopes({ ...(app ? { application: app } : {}), ...(pkg ? { pkg } : {}) });
  const rules = { ...context.config.tooling.rules, ...(app?.rules ?? {}) };
  const integrationsById = new Map<string, { id: string; label: string; packages: LibraryDependencyRequirementScope["integrations"][number]["packages"] }>();
  for (const scope of scopes) {
    if (!scope.reference) continue;
    for (const integration of resolvePortableIntegrations(scope)) {
      const packages = integration.packages;
      if (!packages.length) continue;
      const existing = integrationsById.get(integration.id);
      const selectedPackages = new Map([...(existing?.packages ?? []), ...packages].map((entry) => [entry.name, entry]));
      integrationsById.set(integration.id, { id: integration.id, label: integration.label, packages: [...selectedPackages.values()] });
    }
  }
  const react = pkg !== undefined && scopes.some(({ portable }) => portable?.extensions.react === true);
  const peerDependencies = node.manifest?.peerDependencies;
  return {
    label: owner.kind === "application" ? `Application "${owner.applicationId}"` : `Package "${owner.packageId}"`,
    manifest,
    owner,
    rules,
    integrations: [...integrationsById.values()],
    react,
    reactFields: pkg ? ["peerDependencies"] : ["dependencies"],
    reactPackages: pkg ? ["react", ...(typeof peerDependencies?.["react-dom"] === "string" ? ["react-dom" as const] : [])] : ["react", "react-dom"],
  };
}

function executorFor(ruleId: DependencyRule, handler: "library-dependencies" | "react-platform") {
  const definition = definitions.find((entry) => entry.code === ruleId);
  const executor = definition?.executors.find((entry) => entry.provider === "monoatlas" && entry.integration === "native" && entry.rule === handler);
  if (!executor) throw new TypeError(`The registry has no ${handler} executor for ${ruleId}.`);
  return { provider: executor.provider, integration: executor.integration, rule: executor.rule };
}

function executionRecord(owner: NonNullable<WorkspaceNode["owner"]>, ruleId: DependencyRule,
  handler: "library-dependencies" | "react-platform", file: string, plan: boolean, rules: object, observed = true) {
  const control = getRuleControl(rules, ruleId);
  const status = !plan ? "not-applicable" : !control.enabled ? "disabled" :
    !isRuleEnabled(rules, ruleId, file) ? "excepted" : observed ? "completed" : "unknown";
  const executor = executorFor(ruleId, handler);
  return {
    ...createExecutionRecord({ executor, ruleId, status,
      scope: { kind: "paths", paths: plan ? [file] : [], coverage: status === "completed" ? "observed" : "unknown",
        description: plan ? `Inspected the selected dependency plan in ${file}.` : "No matching dependency plan is declared for this owner." } }),
    owner,
  };
}

/** Execute owner-scoped library and React runtime dependency plans for selected workspaces. */
export function checkWorkspaceDependencies(context: ProviderContext): ProviderOutput {
  const owners = ownerScopes(context);
  const plans = owners.map((node) => {
    const plan = ownerPlan(context, node);
    const file = relativePath(context.root, plan.manifest);
    return { node, ...plan, file, ignored: isIgnoredPath(file, context.config.tooling.ignores ?? []) };
  });
  const pairs = new Set<string>();
  const diagnostics = plans.filter(({ ignored }) => !ignored).flatMap(({ node, manifest, label, integrations, rules, react, reactFields, reactPackages }) => [
    ...(integrations.length ? checkLibraryDependencyRequirements({ root: context.root,
      scopes: [{ manifestPath: manifest, label, integrations }], rules, ignores: context.config.tooling.ignores ?? [] }) : []),
    ...(react ? checkReactPlatform({ root: context.root, repositoryRoot: context.root, paths: { source: node.root }, ruleControls: rules,
      manifestFields: reactFields, requiredPackages: reactPackages, onInstalledPair: () => { pairs.add(manifest); } }) : []),
  ]);
  const execution = plans.flatMap(({ owner, manifest, integrations, react, reactPackages, rules, file, ignored }) => {
    const records = [];
    if (integrations.length) for (const ruleId of DEPENDENCY_RULES.slice(0, 5)) {
      records.push(executionRecord(owner, ruleId, "library-dependencies", file, true, rules, !ignored));
    }
    if (react) {
      for (const ruleId of DEPENDENCY_RULES.slice(0, reactPackages.includes("react-dom") ? 6 : 5)) {
        records.push(executionRecord(owner, ruleId, "react-platform", file, true, rules, !ignored && (ruleId !== "DEPS-013" || pairs.has(manifest))));
      }
      if (!reactPackages.includes("react-dom")) {
        records.push(executionRecord(owner, "DEPS-013", "react-platform", file, false, rules));
      }
    }
    if (!integrations.length && !react) {
      for (const ruleId of DEPENDENCY_RULES.slice(0, 5)) records.push(executionRecord(owner, ruleId, "library-dependencies", file, false, rules));
    }
    if (owner.kind === "package" && !react) records.push(executionRecord(owner, "DEPS-013", "react-platform", file, false, rules));
    return records;
  });
  return { diagnostics, errors: [], execution, limitations: [] };
}
