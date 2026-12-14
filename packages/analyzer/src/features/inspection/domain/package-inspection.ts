import { getNodeInspection, packageCoreBoundaryRuleIds, packageFeatureRuleIds,
  type ArchitectureNodeInspection, type ArchitecturePolicyBinding, type ArchitectureReferenceNode } from "#src/features/architecture/index.js";

interface PackageContext {
  name: string;
  path: string;
  role: string | null;
  feature?: string | null;
  layout?: "auto" | "flat" | "layered" | "feature-layered";
  boundary: string | null;
  enabled: boolean;
  enforcePublicImports: boolean;
  allowedDependencies: readonly string[] | null;
  roleResolution?: { readonly roles: Readonly<Record<string, string>> } | null;
}

type PackageInspection = {
  node: Omit<ArchitectureReferenceNode, "contentKind" | "coverage" | "required">;
  context: ArchitectureNodeInspection;
  roleResolution: NonNullable<PackageContext["roleResolution"]> | null;
};

const coreRules: (role: string | null) => readonly string[] = packageCoreBoundaryRuleIds;

const layerRules: Record<string, string[]> = {
  domain: ["BOUNDARY-001", "BOUNDARY-002", "BOUNDARY-003", "BOUNDARY-013"],
  application: ["BOUNDARY-004", "BOUNDARY-005", "BOUNDARY-013"],
  infrastructure: ["BOUNDARY-009", "BOUNDARY-013"],
  ui: ["BOUNDARY-006", "BOUNDARY-013"],
  composition: [],
};

/** Project package ownership, policy effects, and the actual scope of role observations. */
export function inspectPackageContext(packageContext: PackageContext, policies: readonly ArchitecturePolicyBinding[] = []): PackageInspection {
  const { name, path, role, boundary, enabled, enforcePublicImports, allowedDependencies, roleResolution = null } = packageContext;
  const relevant = enabled ? policies.filter((policy) => policy.checks.every((check) => check.kind === "review") &&
    policy.origins.some((origin) => origin.kind === "blueprint") &&
    (policy.modules.some((name) => name === role) || policy.nodeIds?.includes(`feature.${role}`)))
    .map((policy) => ({ ...policy, targetOwners: [name] })) : [];
  const rules: string[] = enabled ? ["API-005", "API-022", "API-023", "API-024", ...(enforcePublicImports ? ["BOUNDARY-017"] : []),
    ...(allowedDependencies === null ? [] : ["BOUNDARY-018"]),
    ...(layerRules[String(role)] ?? []), ...coreRules(role),
    ...(packageContext.layout === "feature-layered" ? packageFeatureRuleIds : [])] : [];
  const feature = packageContext.feature;
  const ownerPath = feature || roleResolution?.roles[String(role)]?.includes("{feature}") ? boundary : path;
  const node: PackageInspection["node"] = {
    nodeId: `package:${ownerPath}:${role ?? "root"}`, owner: name, path: boundary ?? path,
    role: role ?? "package", kind: "directory", presence: "optional", open: true, allowFiles: true,
    description: feature ? `Package feature "${feature}" owns this ${role ?? "feature"} boundary. Inspect its declared port layout and active rules here.`
      : role ? `Package-owned ${role} boundary. Package policy defines its location; feature decisions do not apply.`
      : "Package exports and dependency policy define this boundary. No layer role is inferred for this location.",
    rules, policyIds: relevant.map((policy) => policy.id), provenance: [],
  };
  const context: ArchitectureNodeInspection = getNodeInspection(node, [], relevant);
  if (enabled) context.reviews.push({ id: "package-consumer-contract", label: "Package consumer contract review",
    description: "Keep the package manifest's public entries aligned with actual consumers. Test root and supported subpath imports from an installed consumer; keep implementation private. Export resolution does not prove runtime behavior or compatibility." });
  return { node, context, roleResolution };
}
