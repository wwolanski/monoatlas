/** Resolve package role selection while retaining the completeness of auto-layout facts. */
export function resolvePackageRoleSelection(pkg, directories = null) {
  if (!pkg.policy.enabled) return { status: "disabled", layout: pkg.policy.layout, roles: {}, observedRoles: [], reason: "Package policy is disabled." };
  if (pkg.policy.layout === "flat") return { status: "resolved", layout: "flat", roles: {}, observedRoles: [], reason: "Flat packages do not declare architectural layer roles." };
  const layers = Object.entries(pkg.policy.layers);
  if (pkg.policy.layout === "layered") return { status: "resolved", layout: "layered", roles: { ...pkg.policy.layers }, observedRoles: layers.map(([role]) => role), reason: "Layered layout is explicit." };
  if (!Array.isArray(directories)) return { status: "unknown", layout: "auto", roles: {}, observedRoles: [], reason: "Complete package directory observations are required to resolve auto layout." };
  const observedRoles = layers.filter(([, directory]) => directories.includes(pkg.root === "." ? directory : `${pkg.root}/${directory}`))
    .map(([role]) => role);
  if (observedRoles.length < 2) return { status: "resolved", layout: "auto", roles: {}, observedRoles,
    reason: "Fewer than two declared layer roots were observed." };
  return { status: "resolved", layout: "auto", roles: { ...pkg.policy.layers }, observedRoles,
    reason: "Complete directory observations establish the declared layered package layout." };
}

/** Compatibility projection for callers that need only active roles. */
export function resolvePackageRoles(pkg, directories = null) {
  return resolvePackageRoleSelection(pkg, directories).roles;
}

/** The declaration is a contract, never a runtime or artifact test result. */
export function inspectPackageContract(pkg) {
  return { status: pkg.contract ? "declared" : "undeclared", enabled: pkg.policy.enabled,
    capabilities: [...pkg.capabilities], contract: pkg.contract ? structuredClone(pkg.contract) : null,
    analysis: { status: "not-run" }, coverage: null };
}

/** Fixed provider names recognized when checking public contracts. */
export const recognizedContractTypeProviders = Object.freeze([
  "fastify", "express", "@prisma/client", "prisma", "typeorm", "sequelize",
]);
