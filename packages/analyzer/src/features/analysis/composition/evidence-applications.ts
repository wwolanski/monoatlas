import type { EvidenceConfig, Inventory } from "#src/features/analysis/composition/evidence-applications.types.js";
import { identity, subjectKey, workspaceFor } from "#src/features/analysis/domain/evidence-plan.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { matchPackageLayer, packageFeaturePolicy, resolvePackageRoles, resolveTestingSystem, resolveVitestPolicy } from "#src/features/architecture/index.js";
import type { RepositoryModel, RepositoryModelReference } from "#src/features/architecture/index.js";
import { projectModelReference } from "#src/features/architecture/inspection.js";
import { resolveRuleApplications, resolveVitestPolicyRuleApplications } from "#src/features/rules/applications.js";
import type { RuleApplication } from "#src/features/rules/index.js";

export function contains(root: string, file: string): boolean {
  return root === "." || root === file || file.startsWith(root + "/");
}

function packageRoleInputs(model: RepositoryModel, inventory: Inventory) {
  return model.packages.flatMap((pkg) => {
    if (!pkg.policy.enabled || pkg.policy.layout === "flat" || pkg.policy.layout === "auto" && !Object.keys(pkg.observedRoles ?? {}).length) return [];
    const roles = pkg.policy.layout === "feature-layered"
      ? Object.keys(pkg.policy.features ?? {}).flatMap((name) => Object.entries(packageFeaturePolicy(pkg.policy, name).layers))
      : Object.entries(pkg.policy.layers);
    const entries = new Map<string, {path:string; packagePath:string; owner:string; role:string; layout:string; excludedPaths:string[]}>();
    for (const file of inventory.files) {
      if (file.workspaceId !== pkg.workspaceId) continue;
      const relative = pkg.root === "." ? file.path : file.path.slice(pkg.root.length + 1);
      const layer = matchPackageLayer(roles, relative);
      if (!layer || typeof layer.role !== "string" || typeof layer.directory !== "string") continue;
      const path = subjectKey([pkg.root, layer.directory].join("/"));
      entries.set(path, { path, packagePath: pkg.root, role: layer.role, layout: pkg.policy.layout,
        owner: pkg.name, excludedPaths: inventory.nodes.filter((other) =>
          other.id !== pkg.workspaceId && contains(path, other.root)).map(({ root }) => root) });
    }
    return [...entries.values()];
  });
}

interface PolicyOwner {
  workspaceId: string;
  ruleApplications: readonly RuleApplication[];
}

interface PolicyProjection {
  applications: readonly PolicyOwner[];
  packages: readonly PolicyOwner[];
  operationApplications?: readonly (RuleApplication & { repositoryOwner: Owner })[];
}

function isProjection(value: RepositoryModelReference): value is RepositoryModelReference & PolicyProjection {
  const policies: unknown[] = [...value.applications, ...value.packages].flatMap(owner => owner.ruleApplications);
  if ("operationApplications" in value) {
    if (!Array.isArray(value.operationApplications)) return false;
    const operations: unknown[] = value.operationApplications;
    policies.push(...operations);
  }
  return policies.every(policy => !!policy && typeof policy === "object" &&
    "origins" in policy && Array.isArray(policy.origins) && "controls" in policy && "target" in policy);
}

export function policyApplications(config: EvidenceConfig, inventory: Inventory): {
  applications: RuleApplication[];
  owners: Map<string, string | null>;
} {
  const { tooling } = config;
  const model = { ...config.model, packages: config.model.packages.map(pkg => pkg.policy.layout === "auto" && inventory.directories
    ? { ...pkg, observedRoles: resolvePackageRoles(pkg, inventory.directories) } : pkg) };
  const reference = projectModelReference(config, model, config.ownerConfigurationVersion, undefined, {
    authoredConfiguration: config.configurationAuthored, configurationMounts: config.configurationMounts,
  });
  if (!isProjection(reference)) throw new TypeError("Expected complete rule applications in the repository projection.");
  const projected: PolicyProjection = reference;
  const owners = new Map<string, string | null>();
  const applications = new Map<string, RuleApplication>();
  const runnerEvidenceRuleIds = new Set(["TEST-046", "TEST-047", "TEST-048", "TEST-049", "TEST-053", "TEST-054", "TEST-055"]);
  const vitestExecutionPolicyRuleIds = new Set(["TEST-050", "TEST-051", "TEST-052", "VITEST-040"]);
  function add(application: RuleApplication, workspaceId: string | null) {
    const existing = applications.get(application.id);
    if (existing && (owners.get(application.id) !== workspaceId || identity(existing) !== identity(application))) {
      throw new TypeError("Conflicting policy applications: " + application.id);
    }
    owners.set(application.id, workspaceId);
    applications.set(application.id, application);
  }
  if (reference.testingSystem && (resolveVitestPolicy(reference.testingSystem) || reference.testingSystem.apiVersion === "monoatlas.testing-system/v3")) {
    const system = resolveTestingSystem(reference, reference.testingSystem);
    const policies = resolveVitestPolicyRuleApplications({ system, rules: tooling.rules });
    for (const policy of policies.applications) {
      // Runner evidence has separate identities and freshness checks in tests run/verify.
      if (runnerEvidenceRuleIds.has(policy.ruleId)) continue;
      add(policy, workspaceFor(inventory.nodes, policy.target.owner));
    }
  }
  const packages = packageRoleInputs(model, inventory);
  const catalog = resolveRuleApplications({ rules: tooling.rules, packageRoles: packages });
  for (const policy of catalog.applications) {
    const pkg = model.packages.find(({ root }) => policy.target.id === ["package", root, policy.target.module].join(":"));
    add(policy, pkg?.workspaceId ?? null);
  }
  for (const entry of [...projected.applications, ...projected.packages]) {
    for (const policy of entry.ruleApplications) {
      if (policy.ruleId !== "TYPECHECK-001" && !vitestExecutionPolicyRuleIds.has(policy.ruleId) &&
          !runnerEvidenceRuleIds.has(policy.ruleId)) add(policy, entry.workspaceId);
    }
  }
  for (const policy of projected.operationApplications ?? []) {
    if (!vitestExecutionPolicyRuleIds.has(policy.ruleId) && !runnerEvidenceRuleIds.has(policy.ruleId)) {
      add(policy, workspaceFor(inventory.nodes, policy.repositoryOwner));
    }
  }
  const selected = [...applications.values()].filter((application) => !runnerEvidenceRuleIds.has(application.ruleId) &&
    (!vitestExecutionPolicyRuleIds.has(application.ruleId) || (application.target.selector?.suite?.length ?? 0) > 0));
  return { applications: selected.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0), owners };
}
