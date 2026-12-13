import type { RepositoryModel, RepositoryModelInspection } from "#src/features/architecture/domain/repository-model.types.js";

type Package = RepositoryModel["packages"][number];
type PackageInspection = NonNullable<RepositoryModelInspection["package"]>;
type RoleResolution = PackageInspection["roleResolution"];
type ContractInspection = Pick<PackageInspection, "status" | "enabled" | "capabilities" | "contract" | "analysis" | "coverage">;
interface RoleInput {
  root: string;
  policy: Pick<Package["policy"], "enabled" | "layout"> & { layers: Readonly<Record<string, string>> };
}

/** Resolve package role selection while retaining the completeness of auto-layout facts. */
export function resolvePackageRoleSelection(pkg: RoleInput, directories: readonly string[] | null = null): RoleResolution {
  if (!pkg.policy.enabled) return { status: "disabled", layout: pkg.policy.layout, roles: {}, observedRoles: [], reason: "Package policy is disabled." };
  if (pkg.policy.layout === "flat") return { status: "resolved", layout: "flat", roles: {}, observedRoles: [], reason: "Flat packages do not declare architectural layer roles." };
  const layers = Object.entries(pkg.policy.layers);
  if (pkg.policy.layout === "layered" || pkg.policy.layout === "feature-layered") return { status: "resolved", layout: pkg.policy.layout, roles: { ...pkg.policy.layers }, observedRoles: layers.map(([role]) => role), reason: "Layered layout is explicit." };
  if (!Array.isArray(directories)) return { status: "unknown", layout: "auto", roles: {}, observedRoles: [], reason: "Complete package directory observations are required to resolve auto layout." };
  const observedRoles = layers.filter(([, directory]) => directories.includes(pkg.root === "." ? directory : `${pkg.root}/${directory}`))
    .map(([role]) => role);
  if (observedRoles.length < 2) return { status: "resolved", layout: "auto", roles: {}, observedRoles,
    reason: "Fewer than two declared layer roots were observed." };
  return { status: "resolved", layout: "auto", roles: { ...pkg.policy.layers }, observedRoles,
    reason: "Complete directory observations establish the declared layered package layout." };
}

/** Compatibility projection for callers that need only active roles. */
export function resolvePackageRoles(pkg: RoleInput, directories: readonly string[] | null = null): RoleResolution["roles"] {
  return resolvePackageRoleSelection(pkg, directories).roles;
}

/** The declaration is a contract, never a runtime or artifact test result. */
export function inspectPackageContract(pkg: Pick<Package, "contract" | "capabilities" | "policy">): ContractInspection {
  return { status: pkg.contract ? "declared" : "undeclared", enabled: pkg.policy.enabled,
    capabilities: [...pkg.capabilities], contract: pkg.contract ? structuredClone(pkg.contract) : null,
    analysis: { status: "not-run" }, coverage: null };
}

/** Fixed provider names recognized when checking public contracts. */
export const recognizedContractTypeProviders = Object.freeze([
  "fastify", "express", "@prisma/client", "prisma", "typeorm", "sequelize",
]);
