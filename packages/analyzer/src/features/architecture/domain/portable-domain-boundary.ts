import type { PortableScope } from "#src/features/architecture/domain/portable-architecture.types.js";
import type { PortableDomainBoundary } from "#src/features/architecture/domain/portable-domain-boundary.types.js";
type PortableBoundaryOutcome = { permission: "forbidden" | "allowed" | "out-of-scope"; reason: string };

const within = (file: string, root: string) => file === root || file.startsWith(`${root}/`);

/** Evaluate only declared domain/shared source against recognized library or store facts. */
export function evaluatePortableDomainBoundary({
  ruleId, scope, importerPath, dependencySpecifier, dependencyPaths = [], libraryPackages = [], storePaths = [],
}: {
  ruleId: PortableDomainBoundary;
  scope: PortableScope;
  importerPath: string;
  dependencySpecifier?: string;
  dependencyPaths?: readonly string[];
  libraryPackages?: readonly string[];
  storePaths?: readonly string[];
}): PortableBoundaryOutcome {
  const sourceRoots = [scope.layers.domain, scope.layers.shared].filter((root): root is string => Boolean(root));
  if (!sourceRoots.some((root) => within(importerPath, root))) {
    return { permission: "out-of-scope", reason: "The source is outside a declared domain or pure shared role." };
  }

  if (ruleId === "BOUNDARY-014") {
    if (typeof dependencySpecifier !== "string") return { permission: "allowed", reason: "No static library dependency was recognized." };
    const forbidden = libraryPackages.some((name) => dependencySpecifier === name || dependencySpecifier.startsWith(`${name}/`));
    return forbidden
      ? { permission: "forbidden", reason: "Keep state and workflow library imports in application-facing modules." }
      : { permission: "allowed", reason: "The dependency is outside the selected state and workflow library catalog." };
  }

  const reachesStore = dependencyPaths.some((dependencyPath) => storePaths.some((storeRoot) => within(dependencyPath, storeRoot)));
  return reachesStore
    ? { permission: "forbidden", reason: "Keep domain and pure shared code independent of the application store; pass values or operations through a contract." }
    : { permission: "allowed", reason: "The import does not resolve to a declared application store." };
}
