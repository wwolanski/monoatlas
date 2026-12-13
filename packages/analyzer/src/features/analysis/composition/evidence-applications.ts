import { identity, subjectKey, workspaceFor } from "#src/features/analysis/domain/evidence-plan.js";
import type { Owner, Workspace } from "#src/features/analysis/domain/evidence-plan.js";
import { matchPackageLayer } from "#src/features/architecture/index.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import { projectModelReference } from "#src/features/architecture/inspection.js";
import { resolveRuleApplications } from "#src/features/rules/applications.js";
import type { RuleApplication } from "#src/features/rules/index.js";

export interface EvidenceConfig {
  model: RepositoryModel;
  ownerConfigurationVersion?: number;
  tooling: { rules: Record<string, unknown>; tools: Record<string, { enabled: boolean }> };
}
export interface Inventory {
  nodes: Workspace[];
  files: { workspaceId: string; path: string }[];
}

export function contains(root: string, file: string): boolean {
  return root === "." || root === file || file.startsWith(root + "/");
}

function packageRoleInputs(model: RepositoryModel, inventory: Inventory) {
  return model.packages.flatMap((pkg) => {
    if (!pkg.policy.enabled || pkg.policy.layout === "flat") return [];
    const roles = Object.entries(pkg.policy.layers);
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
    return pkg.policy.layout === "auto" && entries.size < 2 ? [] : [...entries.values()];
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

const project: (config: EvidenceConfig, model: RepositoryModel, version?: number, target?: string) =>
  PolicyProjection = projectModelReference;

export function policyApplications(config: EvidenceConfig, inventory: Inventory): {
  applications: RuleApplication[];
  owners: Map<string, string | null>;
} {
  const { model, tooling } = config;
  const projected = project(config, model, config.ownerConfigurationVersion, undefined);
  const owners = new Map<string, string | null>();
  const applications = new Map<string, RuleApplication>();
  function add(application: RuleApplication, workspaceId: string | null) {
    const existing = applications.get(application.id);
    if (existing && (owners.get(application.id) !== workspaceId || identity(existing) !== identity(application))) {
      throw new TypeError("Conflicting policy applications: " + application.id);
    }
    owners.set(application.id, workspaceId);
    applications.set(application.id, application);
  }
  const packages = packageRoleInputs(model, inventory);
  const catalog = resolveRuleApplications({ rules: tooling.rules, packageRoles: packages });
  for (const policy of catalog.applications) {
    const pkg = model.packages.find(({ root }) => policy.target.id === ["package", root, policy.target.module].join(":"));
    add(policy, pkg?.workspaceId ?? null);
  }
  for (const entry of [...projected.applications, ...projected.packages]) {
    for (const policy of entry.ruleApplications) {
      if (policy.ruleId !== "TYPECHECK-001") add(policy, entry.workspaceId);
    }
  }
  for (const policy of projected.operationApplications ?? []) {
    add(policy, workspaceFor(inventory.nodes, policy.repositoryOwner));
  }
  return { applications: [...applications.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0), owners };
}
