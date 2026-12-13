import integrationCatalog from "#src/features/architecture/domain/library-integration-catalog.json" with { type: "json" };
import type {
  PolicyEffectEvaluation, PolicyEffectInstance, PolicyModelBoundary, PolicyEffectProjectionSupport,
} from "#src/features/architecture/domain/model.types.js";

interface CoreTarget {
  boundaryNodeIds?: string[];
  boundaryNodeId?: string;
  roles?: string[];
  packageRoles?: string[];
  dependencyPatterns?: readonly string[];
  dependency?: "presentation" | "transport";
  shared?: boolean;
  io?: boolean;
  processEnvironment?: boolean;
}
interface PackageRole {
  role: string;
  layout: string;
  owner: string;
  path: string;
  packagePath: string;
}
interface CoreFacts {
  dependencySpecifier?: unknown;
  dependencyPackage?: unknown;
  directIo?: boolean;
  api?: string;
  kind?: string;
  processEnvironment?: boolean;
}
type CoreEffect = Pick<PolicyEffectInstance, "definitionId" | "owner" | "applicability">;
interface CoreInput {
  reference?: { profile?: string; version?: number; nodes: readonly PolicyModelBoundary[] };
  node?: PolicyModelBoundary | null;
  path?: string;
  packageRole?: PackageRole;
  facts?: CoreFacts;
}

const packageName = (specifier: unknown) => {
  if (typeof specifier !== "string" || !specifier.trim() || specifier !== specifier.trim()) return null;
  if (specifier.startsWith("@")) return specifier.split("/").slice(0, 2).join("/");
  return specifier.split("/")[0];
};

const queryPackages = (integrationCatalog.integrations["tanstack-query"]?.packages ?? []).map(({ name }) => name);
const globPatterns = (name: string) => name.endsWith("/*")
  ? [`${name.slice(0, -1)}**`]
  : [name, `${name}/**`];

const corePresentationDependencies = Object.freeze([
  "react",
  "react-dom",
  "@radix-ui/*",
  "@xstate/react",
  "lucide-react",
  "react-resizable-panels",
]);
const coreTransportDependencies = Object.freeze([
  "axios",
  "ky",
  "firebase",
  "@supabase/*",
  "localforage",
  "idb",
  "fastify",
  "fastify-plugin",
  "@fastify/*",
  "express",
  "koa",
  "@koa/*",
  "pg",
  "mysql2",
  "better-sqlite3",
  "@prisma/client",
  "prisma",
  "typeorm",
  "sequelize",
  "mongoose",
  "mongodb",
  "drizzle-orm",
  "knex",
  "redis",
  "ioredis",
  "fs",
  "node:fs",
  "http",
  "node:http",
  "https",
  "node:https",
  "net",
  "node:net",
  "tls",
  "node:tls",
  "dgram",
  "node:dgram",
  "dns",
  "node:dns",
  "node:sqlite",
  "child_process",
  "node:child_process",
]);

const dependencyGroups = Object.freeze({
  presentation: corePresentationDependencies,
  transport: coreTransportDependencies,
});

export const corePresentationDependencyPatterns = Object.freeze(
  corePresentationDependencies.flatMap(globPatterns),
);

// The unprofiled legacy boundary recognized subpaths only for these roots.
// Keep that recognition stable while the profiled application contract covers
// subpaths of every package in the shared presentation catalog.
export const legacyPresentationDependencyPatterns = Object.freeze(
  corePresentationDependencies.flatMap((name) =>
    ["react", "react-dom", "@radix-ui/*"].includes(name) ? globPatterns(name) : [name]),
);

/** Preserve the existing domain framework boundary, including its selected Query packages. */
export const domainInfrastructureDependencyPatterns = Object.freeze(
  [...new Set([
    ...coreTransportDependencies.flatMap(globPatterns),
    "@tanstack/*query*",
    "@tanstack/*query*/**",
    ...queryPackages.flatMap(globPatterns),
  ])],
);

const applications: Readonly<Record<string, CoreTarget>> = Object.freeze({
  "domain-presentation-framework": { packageRoles: ["domain"], dependencyPatterns: legacyPresentationDependencyPatterns },
  "domain-infrastructure-framework": { packageRoles: ["domain"], dependencyPatterns: domainInfrastructureDependencyPatterns },
  "application-presentation-boundary": { boundaryNodeId: "feature.application", roles: ["application", "state"], packageRoles: ["application"], dependency: "presentation" },
  "application-transport-boundary": { boundaryNodeId: "feature.application", roles: ["application", "state"], packageRoles: ["application"], dependency: "transport" },
  "core-domain-direct-io": { boundaryNodeId: "feature.domain", roles: ["domain"], packageRoles: ["domain"], io: true },
  "core-shared-direct-io": { shared: true, boundaryNodeIds: ["repository.shared-domain-dir", "repository.shared-lib"], roles: ["domain", "shared"], io: true },
  "application-direct-io": { boundaryNodeId: "feature.application", roles: ["application", "state"], packageRoles: ["application"], io: true },
  "domain-process-environment": { boundaryNodeId: "feature.domain", roles: ["domain"], packageRoles: ["domain"], processEnvironment: true },
  "application-process-environment": { boundaryNodeId: "feature.application", roles: ["application", "state"], packageRoles: ["application"], processEnvironment: true },
});

const packageRuleDefinitions: Readonly<Record<string, string>> = Object.freeze({
  "BOUNDARY-011": "domain-presentation-framework",
  "BOUNDARY-012": "domain-infrastructure-framework",
  "BOUNDARY-035": "application-presentation-boundary",
  "BOUNDARY-036": "application-transport-boundary",
  "BOUNDARY-037": "core-domain-direct-io",
  "BOUNDARY-038": "application-direct-io",
  "BOUNDARY-049": "domain-process-environment",
  "BOUNDARY-050": "application-process-environment",
});

const packageRulesByRole: Readonly<Record<string, readonly string[]>> = Object.freeze({
  domain: Object.freeze(["BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-037", "BOUNDARY-049"]),
  application: Object.freeze(["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038", "BOUNDARY-050"]),
});

/** Public core rules supported by the resolved package layer role. */
export function packageCoreBoundaryRuleIds(role: string | null): readonly string[] {
  return packageRulesByRole[role ?? ""] ?? [];
}

/** Stable responsibility roots used for core-only application and comparison targets. */
export function getCorePolicyEffectTargetRootIds(definitionId: string): string[] {
  const target = applications[definitionId];
  return target ? (target.boundaryNodeIds ?? [target.boundaryNodeId]).filter((id) => id !== undefined) : [];
}

const condition = (id: string, description: string) => ({ id, description });
const result = (permission: PolicyEffectEvaluation["permission"], reason: string, conditions: PolicyEffectEvaluation["conditions"] = []): PolicyEffectEvaluation => ({
  permission,
  presence: "out-of-scope",
  conditions,
  reason,
});

const inProfile = (reference: CoreInput["reference"]) => reference?.profile === "feature-layered" && reference.version === 2 ||
  reference && Array.isArray(reference.nodes) && !Object.hasOwn(reference, "profile") && !Object.hasOwn(reference, "version");

const within = (path: unknown, parent: unknown) => typeof path === "string" && typeof parent === "string" &&
  (path === parent || path.startsWith(`${parent}/`));

function isCoreTarget(effect: CoreEffect, node: PolicyModelBoundary, reference: CoreInput["reference"], path?: string) {
  const target = applications[effect.definitionId];
  if (!target || !node || node.owner !== effect.owner) return false;
  const resolvedPath = path ?? node.path;
  const boundaries = (target.boundaryNodeIds ?? [target.boundaryNodeId]).filter((id) => id !== undefined);
  return (reference?.nodes ?? []).some((boundary) => boundary.owner === effect.owner &&
    boundaries.includes(boundary.nodeId) && target.roles?.includes(boundary.role) &&
    target.roles?.includes(node.role) && within(resolvedPath, boundary.path));
}

function isPackageTarget(effect: CoreEffect, packageRole: PackageRole) {
  const target = applications[effect.definitionId];
  if (!target?.packageRoles?.includes(packageRole?.role) ||
      packageRole.owner !== effect.owner ||
      !["auto", "layered", "feature-layered"].includes(packageRole.layout) ||
      typeof packageRole.path !== "string" || typeof packageRole.packagePath !== "string") return false;
  return within(packageRole.path, packageRole.packagePath);
}

function packageMatches(specifier: string, packageEntry: string) {
  if (packageEntry.endsWith("/*")) return specifier.startsWith(packageEntry.slice(0, -1));
  return specifier === packageEntry || specifier.startsWith(`${packageEntry}/`);
}

function packageMatchesPattern(specifier: string, pattern: string) {
  let expression = "^";
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === "*" && pattern[index + 1] === "*") {
      expression += ".*";
      index += 1;
    } else if (character === "*") {
      expression += "[^/]*";
    } else {
      expression += character.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${expression}$`).test(specifier);
}

/** Classify only the stable package roots owned by the core boundary contract. */
export function classifyCoreDependency(specifier: unknown): string | null {
  const name = packageName(specifier);
  if (!name) return null;
  for (const [category, packages] of Object.entries(dependencyGroups)) {
    if (packages.some((entry) => packageMatches(name, entry))) return category;
  }
  return null;
}

/** Pure interpretation of architecture ownership and recognized checker facts. */
export function evaluateCorePolicyEffect(effect: CoreEffect, { reference, node, path, packageRole, facts = {} }: CoreInput = {}): PolicyEffectEvaluation {
  if (!effect || !applications[effect.definitionId]) {
    return result("unknown", "The core boundary contract is unavailable.");
  }
  if (effect.applicability === "out-of-scope") {
    return result("out-of-scope", "The core boundary is inactive for this owner.");
  }
  if (effect.applicability === "unknown") {
    return result("unknown", "The core boundary activation could not be resolved.");
  }
  if (packageRole) {
    if (!isPackageTarget(effect, packageRole)) {
      return result("out-of-scope", "This package role is outside the core boundary target.");
    }
  } else {
    if (!inProfile(reference)) {
      return result("out-of-scope", "This core boundary applies only to a resolved feature-layered architecture profile.");
    }
    if (!node) return result("unknown", "A resolved architectural role is required to evaluate this core boundary.");
    if (node.owner !== effect.owner || !isCoreTarget(effect, node, reference, path)) {
      return result("out-of-scope", "This resolved owner and role are outside the core boundary target.");
    }
  }

  const target = applications[effect.definitionId];
  if (target.processEnvironment) {
    if (typeof facts.processEnvironment !== "boolean") return result("conditional", "The adapter must identify a recognized process environment access.", [
      condition("recognized-process-environment", "Only statically recognized process.env accesses and supported aliases are assessed."),
    ]);
    return facts.processEnvironment
      ? result("forbidden", "Read and validate process environment in application bootstrap, then pass the required value explicitly.", [
        condition("recognized-process-environment", "Only statically recognized process.env accesses and supported aliases are assessed."),
      ])
      : result("allowed", "No recognized process environment access was reported.");
  }
  if (target.dependencyPatterns) {
    if (!Object.hasOwn(facts, "dependencySpecifier")) {
      return result("conditional", "A recognized dependency specifier is required to assess this package boundary.", [
        condition("recognized-package-specifier", "The adapter must provide the imported specifier, including type-only imports."),
      ]);
    }
    const candidate = facts.dependencySpecifier;
    if (typeof candidate !== "string" || !candidate.trim()) {
      return result("unknown", "The dependency candidate is unresolved and cannot be classified.", [
        condition("recognized-package-specifier", "The adapter must resolve the imported specifier, including type-only imports."),
      ]);
    }
    if (!target.dependencyPatterns.some((pattern) => packageMatchesPattern(candidate, pattern))) {
      return result("allowed", "The specifier does not match this fixed dependency boundary.");
    }
    return result("forbidden", effect.definitionId === "domain-presentation-framework"
      ? "Keep presentation framework dependencies in UI and express domain contracts with framework-neutral types."
      : "Keep concrete transport, persistence and infrastructure dependencies outside domain code and depend on framework-independent contracts.", [
      condition("recognized-dependency-list", "Only the existing fixed package patterns are checked; purpose is not inferred for arbitrary dependencies."),
    ]);
  }
  if (target.dependency) {
    if (!Object.hasOwn(facts, "dependencyPackage")) {
      return result("conditional", "A recognized package specifier is required to assess this dependency boundary.", [
        condition("recognized-package-specifier", "The adapter must provide the imported package name, including type-only imports."),
      ]);
    }
    const candidate = facts.dependencyPackage;
    if (typeof candidate !== "string" || !candidate.trim()) {
      return result("unknown", "The dependency candidate is unresolved and cannot be classified.", [
        condition("recognized-package-specifier", "The adapter must resolve the imported package name, including type-only imports."),
      ]);
    }
    const category = classifyCoreDependency(candidate);
    if (!category) {
      return result("conditional", "This package is outside the fixed dependency list recognized by the core boundary contract.", [
        condition("recognized-dependency-list", "Static package matching does not classify every third-party library by its purpose."),
      ]);
    }
    if (category !== target.dependency) {
      return result("allowed", "The recognized package does not belong to this dependency category.");
    }
    return result("forbidden", target.dependency === "presentation"
      ? "Keep presentation framework dependencies in UI and express application contracts with presentation-neutral types."
      : "Keep concrete transport and persistence dependencies in adapters and pass application-owned contracts into use cases.", [
      condition("recognized-dependency-list", "Package roots and their subpaths are matched from the shared core dependency catalog."),
    ]);
  }

  if (facts.directIo === false) return result("allowed", "No recognized direct I/O operation was reported.");
  if (facts.directIo !== true) {
    return result("conditional", "The evaluator needs recognized direct I/O evidence from the adapter.", [
      condition("recognized-direct-io", "Only direct network and storage APIs recognized by the adapter are assessed; arbitrary helper behavior remains outside this evidence."),
    ]);
  }
  if (typeof facts.api !== "string" || !facts.api.trim() || !["network", "storage"].includes(facts.kind ?? "")) {
    return result("conditional", "The direct I/O candidate is missing a recognized API name or network/storage kind.", [
      condition("recognized-direct-io", "The adapter must identify the direct API and whether it performs network or storage I/O."),
    ]);
  }
  return result("forbidden", "Move direct network and storage I/O to an adapter and pass the required operation or value through the owning application contract.", [
    condition("recognized-direct-io", "Only recognized direct APIs and statically traceable aliases are assessed; indirect behavior through helpers is not proven."),
  ]);
}

/** Evaluate a fixed public core rule against a resolved package layer role. */
export function evaluatePackageCoreBoundary(ruleId: string, packageRole: PackageRole, facts: CoreFacts = {}): PolicyEffectEvaluation {
  const definitionId = packageRuleDefinitions[ruleId];
  if (!definitionId) return result("unknown", "The package core boundary is unavailable.");
  return evaluateCorePolicyEffect({
    definitionId,
    owner: packageRole?.owner,
    applicability: "applicable",
  }, { packageRole, facts });
}

export function hasCorePolicyEvaluator(definitionId: string): boolean {
  return Object.hasOwn(applications, definitionId);
}

export function getCorePolicyEffectProjection(definitionId: string): PolicyEffectProjectionSupport {
  return hasCorePolicyEvaluator(definitionId)
    ? { support: "spatial", reason: "Resolved core roles are projected as shared metadata; package/API recognition and checker execution remain separate." }
    : { support: "unsupported", reason: "This policy effect has no shared core boundary evaluator." };
}
