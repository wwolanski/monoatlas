import integrationCatalog from "#src/domain/architecture/library-integration-catalog.json" with { type: "json" };

const packageName = (specifier) => {
  if (typeof specifier !== "string" || !specifier.trim() || specifier !== specifier.trim()) return null;
  if (specifier.startsWith("@")) return specifier.split("/").slice(0, 2).join("/");
  return specifier.split("/")[0];
};

const queryPackages = (integrationCatalog.integrations["tanstack-query"]?.packages ?? []).map(({ name }) => name);
const globPatterns = (name) => name.endsWith("/*")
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

const applications = Object.freeze({
  "application-presentation-boundary": { boundaryNodeId: "feature.application", roles: ["application", "state"], dependency: "presentation" },
  "application-transport-boundary": { boundaryNodeId: "feature.application", roles: ["application", "state"], dependency: "transport" },
  "core-domain-direct-io": { boundaryNodeId: "feature.domain", roles: ["domain"], io: true },
  "core-shared-direct-io": { shared: true, boundaryNodeIds: ["repository.shared-domain-dir", "repository.shared-lib"], roles: ["domain", "shared"], io: true },
  "application-direct-io": { boundaryNodeId: "feature.application", roles: ["application", "state"], io: true },
});

/** Stable responsibility roots used for core-only application and comparison targets. */
export function getCorePolicyEffectTargetRootIds(definitionId) {
  const target = applications[definitionId];
  return target ? (target.boundaryNodeIds ?? [target.boundaryNodeId]).filter(Boolean) : [];
}

const condition = (id, description) => ({ id, description });
const result = (permission, reason, conditions = []) => ({
  permission,
  presence: "out-of-scope",
  conditions,
  reason,
});

const inProfile = (reference) => reference?.profile === "feature-layered" && reference.version === 2 ||
  reference && Array.isArray(reference.nodes) && !Object.hasOwn(reference, "profile") && !Object.hasOwn(reference, "version");

const within = (path, parent) => typeof path === "string" && typeof parent === "string" &&
  (path === parent || path.startsWith(`${parent}/`));

function isCoreTarget(effect, node, reference, path) {
  const target = applications[effect.definitionId];
  if (!target || !node || node.owner !== effect.owner) return false;
  const resolvedPath = path ?? node.path;
  const boundaries = (target.boundaryNodeIds ?? [target.boundaryNodeId]).filter(Boolean);
  return (reference?.nodes ?? []).some((boundary) => boundary.owner === effect.owner &&
    boundaries.includes(boundary.nodeId) && target.roles.includes(boundary.role) &&
    target.roles.includes(node.role) && within(resolvedPath, boundary.path));
}

function packageMatches(specifier, packageEntry) {
  if (packageEntry.endsWith("/*")) return specifier.startsWith(packageEntry.slice(0, -1));
  return specifier === packageEntry || specifier.startsWith(`${packageEntry}/`);
}

/** Classify only the stable package roots owned by the core boundary contract. */
export function classifyCoreDependency(specifier) {
  const name = packageName(specifier);
  if (!name) return null;
  for (const [category, packages] of Object.entries(dependencyGroups)) {
    if (packages.some((entry) => packageMatches(name, entry))) return category;
  }
  return null;
}

/** Pure interpretation of architecture ownership and recognized checker facts. */
export function evaluateCorePolicyEffect(effect, { reference, node, path, facts = {} } = {}) {
  if (!effect || !applications[effect.definitionId]) {
    return result("unknown", "The core boundary contract is unavailable.");
  }
  if (effect.applicability === "out-of-scope") {
    return result("out-of-scope", "The feature-layered core boundary profile is inactive for this owner.");
  }
  if (!inProfile(reference)) {
    return result("out-of-scope", "This core boundary applies only to a resolved feature-layered architecture profile.");
  }
  if (effect.applicability === "unknown") {
    return result("unknown", "The core boundary activation could not be resolved.");
  }
  if (!node) return result("unknown", "A resolved architectural role is required to evaluate this core boundary.");
  if (node.owner !== effect.owner || !isCoreTarget(effect, node, reference, path)) {
    return result("out-of-scope", "This resolved owner and role are outside the core boundary target.");
  }

  const target = applications[effect.definitionId];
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
  if (typeof facts.api !== "string" || !facts.api.trim() || !["network", "storage"].includes(facts.kind)) {
    return result("conditional", "The direct I/O candidate is missing a recognized API name or network/storage kind.", [
      condition("recognized-direct-io", "The adapter must identify the direct API and whether it performs network or storage I/O."),
    ]);
  }
  return result("forbidden", "Move direct network and storage I/O to an adapter and pass the required operation or value through the owning application contract.", [
    condition("recognized-direct-io", "Only recognized direct APIs and statically traceable aliases are assessed; indirect behavior through helpers is not proven."),
  ]);
}

export function hasCorePolicyEvaluator(definitionId) {
  return Object.hasOwn(applications, definitionId);
}

export function getCorePolicyEffectProjection(definitionId) {
  return hasCorePolicyEvaluator(definitionId)
    ? { support: "spatial", reason: "Resolved core roles are projected as shared metadata; package/API recognition and checker execution remain separate." }
    : { support: "unsupported", reason: "This policy effect has no shared core boundary evaluator." };
}
