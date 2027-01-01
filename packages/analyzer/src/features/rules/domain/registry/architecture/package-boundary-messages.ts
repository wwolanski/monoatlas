import { forbiddenPackageDependency } from "#src/features/rules/domain/registry/architecture/forbidden-package-dependency.js";
import { browserPackageBoundary, productionToolingPackageBoundary, publicContractTypeBoundary } from "#src/features/rules/domain/registry/architecture/package-contract-boundaries.js";
import { directPackageFacade, packageFeatureMessages } from "#src/features/rules/domain/registry/architecture/package-feature-boundaries.js";
import { privatePackageImport } from "#src/features/rules/domain/registry/architecture/private-package-import.js";
import { applicationWorkspaceBoundary, packageApplicationBoundary } from "#src/features/rules/domain/registry/architecture/workspace-graph-boundaries.js";
import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";

const packageInputs = [
  { path: "paths.packages", role: "scope", description: "Root directory containing package workspaces; null disables package-specific checks." },
  { path: "packages.<id>.architecture.extensions.package-policy", role: "package-toggle", description: "Enables package-specific checks for an individual workspace package." },
];
const workspaceGraphInputs = [
  { path: "workspaceGraph.nodes[].owner", role: "workspace-owner", description: "Resolved application/package ownership and managed status define checked workspace boundaries." },
  { path: "workspaceGraph.nodes[].packagePolicy.allowedDependencies", role: "package-policy", description: "Explicit package allowlists constrain package-to-package workspace edges; null leaves the package unrestricted." },
  { path: "workspaceGraph.edges[]", role: "dependency-edge", description: "Resolved import edges include source/target workspaces, dependency kind, export visibility, and owner facts." },
];
const externalPackageInputs = [
  { path: "externalPackages.<name>.version", role: "installed-version-contract", description: "Reviewed external capability metadata applies only when this exact version matches the resolved installed package version." },
  { path: "externalPackages.<name>.entries.<subpath>", role: "external-entry-contract", description: "Explicit capabilities and kind describe only this reviewed public entry; absent declarations and undeclared subpaths remain unknown." },
];

export const packageBoundaryMessages = {
  privatePackageImport: withProjectionLimitation(privatePackageImport,
    "This fixed package export boundary is enforced from declared exports and resolved workspace import visibility; it does not project feature-layer policy effects.", [
    ...packageInputs,
    { path: "packages.<id>.architecture.extensions.public-imports", role: "package-policy", description: "Requires consumers of this package to import only declared package exports." },
    { path: "package.json#exports", role: "public-api", description: "Declared public import specifiers, including exported subpaths." },
    ...workspaceGraphInputs,
  ]),
  forbiddenPackageDependency: withProjectionLimitation(forbiddenPackageDependency,
    "This fixed package allowlist is enforced from package policy and resolved workspace edges; it does not project feature-layer policy effects.", [
    ...packageInputs,
    { path: "packages.<id>.architecture.decisions.allowed-dependencies", role: "package-policy", description: "Explicit allowlist of workspace package names; null leaves dependencies unrestricted, and [] allows none." },
    ...workspaceGraphInputs,
  ]),
  ...packageFeatureMessages,
  directPackageFacade,
  applicationWorkspaceBoundary: withProjectionLimitation(applicationWorkspaceBoundary,
    "This fixed application ownership boundary is evaluated from resolved workspace import edges; it has no feature-layer architecture effect.", workspaceGraphInputs),
  packageApplicationBoundary: withProjectionLimitation(packageApplicationBoundary,
    "This fixed package/application ownership boundary is evaluated from resolved workspace import edges; it has no feature-layer architecture effect.", workspaceGraphInputs),
  browserPackageBoundary: withProjectionLimitation(withConfigurationInputs(browserPackageBoundary, [
    { path: "repositoryModel.packages[].contract.entries", role: "public-entry-contract", description: "Explicit public package entries declare browser capability and source ownership." },
    ...externalPackageInputs,
    { path: "workspaceGraph.edges[]", role: "value-dependency-graph", description: "Resolved host-specific value edges are followed from each declared browser entry; unknown edges remain unknown." },
  ]), "This fixed browser boundary is evaluated from explicit browser package entries, browser application roots, and resolved value edges; it has no feature-layer architecture effect."),
  productionToolingPackageBoundary: withProjectionLimitation(withConfigurationInputs(productionToolingPackageBoundary, [
    { path: "repositoryModel.packages[].contract.entries", role: "public-entry-contract", description: "Explicit runtime and tooling entry kinds define production and tooling package boundaries." },
    ...externalPackageInputs,
    { path: "workspaceGraph.edges[]", role: "value-dependency-graph", description: "Resolved value edges are followed from production runtime entries; unknown edges remain unknown." },
  ]), "This fixed production boundary is evaluated from declared runtime package entries, production application roots, and resolved value edges; it has no feature-layer architecture effect."),
  publicContractTypeBoundary: withProjectionLimitation(withConfigurationInputs(publicContractTypeBoundary, [
    { path: "repositoryModel.packages[].contract.kind", role: "package-contract-kind", description: "Only an explicitly declared contracts package activates this public type boundary." },
    { path: "package.json#exports", role: "public-api", description: "Public type and runtime entries select declaration files or source declarations reachable from the package exports." },
    { path: "workspaceGraph.edges[]", role: "type-dependency-graph", description: "Recognized type imports and re-exports connect public declarations to bounded provider recognition." },
  ]), "This fixed public type rule recognizes selected framework and ORM providers in public declaration signatures and re-exports; it has no feature-layer architecture effect."),
};
