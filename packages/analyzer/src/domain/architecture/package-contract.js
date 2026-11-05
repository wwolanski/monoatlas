/** Package role activation requires directory observations for auto layout. */
export function resolvePackageRoles(pkg, directories = null) {
  if (!pkg.policy.enabled || pkg.policy.layout === "flat") return {};
  const layers = Object.entries(pkg.policy.layers);
  if (pkg.policy.layout === "auto" && (!directories || layers.filter(([, directory]) =>
    directories.includes(pkg.root === "." ? directory : `${pkg.root}/${directory}`)).length < 2)) return {};
  return { ...pkg.policy.layers };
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
