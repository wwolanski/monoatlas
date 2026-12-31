import { portAdapterRuleIds } from "#src/features/architecture/contracts.js";
import { applicationToInfrastructure } from "#src/features/rules/domain/registry/architecture/application-to-infrastructure.js";
import { applicationToUi } from "#src/features/rules/domain/registry/architecture/application-to-ui.js";
import {
  domainStateFramework,
  domainApplicationStore,
  featureAppComposition,
  pureCodeSharedUi,
  uiTransport,
  selectedIntegration,
  integrationRole,
  applicationPresentationBoundary,
  applicationTransportBoundary,
  coreDirectIo,
  applicationDirectIo,
} from "#src/features/rules/domain/registry/architecture/boundary-successors.js";
import { compositionApplicationBypass } from "#src/features/rules/domain/registry/architecture/composition-application-bypass.js";
import { crossModuleDeepImport } from "#src/features/rules/domain/registry/architecture/cross-module-deep-import.js";
import { domainToApplication } from "#src/features/rules/domain/registry/architecture/domain-to-application.js";
import { domainToInfrastructureFramework } from "#src/features/rules/domain/registry/architecture/domain-to-infrastructure-framework.js";
import { domainToInfrastructure } from "#src/features/rules/domain/registry/architecture/domain-to-infrastructure.js";
import { domainToUiFramework } from "#src/features/rules/domain/registry/architecture/domain-to-ui-framework.js";
import { domainToUi } from "#src/features/rules/domain/registry/architecture/domain-to-ui.js";
import { explicitPortDependencies } from "#src/features/rules/domain/registry/architecture/explicit-port-dependencies.js";
import { extensionRealizationMessages } from "#src/features/rules/domain/registry/architecture/extension-realization.js";
import { fastifyMessages } from "#src/features/rules/domain/registry/architecture/fastify.js";
import { forbiddenPackageDependency } from "#src/features/rules/domain/registry/architecture/forbidden-package-dependency.js";
import { indirectReExport } from "#src/features/rules/domain/registry/architecture/indirect-re-export.js";
import { infrastructureToUi } from "#src/features/rules/domain/registry/architecture/infrastructure-to-ui.js";
import { innerLayerToComposition } from "#src/features/rules/domain/registry/architecture/inner-layer-to-composition.js";
import { internalImportAlias } from "#src/features/rules/domain/registry/architecture/internal-import-alias.js";
import { internalNamespaceImport } from "#src/features/rules/domain/registry/architecture/internal-namespace-import.js";
import { internalReExport } from "#src/features/rules/domain/registry/architecture/internal-re-export.js";
import { browserPackageBoundary, productionToolingPackageBoundary, publicContractTypeBoundary } from "#src/features/rules/domain/registry/architecture/package-contract-boundaries.js";
import { directPackageFacade, packageFeatureMessages } from "#src/features/rules/domain/registry/architecture/package-feature-boundaries.js";
import { passThrough } from "#src/features/rules/domain/registry/architecture/pass-through.js";
import {
  portApplicationDependencies,
  technicalApplicationDependencies,
  adapterPrivacy,
  adapterPortDeclaration,
  compositionPortBindings,
  adapterPortDirection,
  adapterDirectionIsolation,
  inboundPortApplicationDependencies,
  portDirectionIsolation,
  portAdapterDirectionPlacement,
  inboundAdapterPortDeclaration,
  inboundPortApplicationImplementation,
  providerPublicOperationSignature,
  portFilename,
  adapterFilename,
} from "#src/features/rules/domain/registry/architecture/port-adapter-rules.js";
import { presentationPolicyMessages } from "#src/features/rules/domain/registry/architecture/presentation-policy.js";
import { privateInfrastructure } from "#src/features/rules/domain/registry/architecture/private-infrastructure.js";
import { privatePackageImport } from "#src/features/rules/domain/registry/architecture/private-package-import.js";
import { productionToTests } from "#src/features/rules/domain/registry/architecture/production-to-tests.js";
import { publicApiExportAlias } from "#src/features/rules/domain/registry/architecture/public-api-export-alias.js";
import { publicApiWildcardExport } from "#src/features/rules/domain/registry/architecture/public-api-wildcard-export.js";
import { publicInfrastructureExport } from "#src/features/rules/domain/registry/architecture/public-infrastructure-export.js";
import { selfPublicEntrypointImport } from "#src/features/rules/domain/registry/architecture/self-public-entrypoint-import.js";
import { serverBoundaryMessages } from "#src/features/rules/domain/registry/architecture/server-boundaries.js";
import { serverRuntimeMessages } from "#src/features/rules/domain/registry/architecture/server-runtime.js";
import { serverStorageMessages } from "#src/features/rules/domain/registry/architecture/server-storage.js";
import { sharedToApp } from "#src/features/rules/domain/registry/architecture/shared-to-app.js";
import { sharedToFeature } from "#src/features/rules/domain/registry/architecture/shared-to-feature.js";
import { stateDuplicateRead } from "#src/features/rules/domain/registry/architecture/state-duplicate-read.js";
import { stateMirror } from "#src/features/rules/domain/registry/architecture/state-mirror.js";
import { stateRequirementMessages } from "#src/features/rules/domain/registry/architecture/state-requirements.js";
import { selectorRuntimeDependencies, selectorExternalEffects, selectorInputMutation } from "#src/features/rules/domain/registry/architecture/state-selectors.js";
import { stylePolicyMessages } from "#src/features/rules/domain/registry/architecture/style-policy.js";
import { systemMessages } from "#src/features/rules/domain/registry/architecture/system.js";
import { uiHookPlacement } from "#src/features/rules/domain/registry/architecture/ui-hook-placement.js";
import { uiModelPlacement } from "#src/features/rules/domain/registry/architecture/ui-model-placement.js";
import { uiModelRuntimeBoundary, uiFormatterMapperBoundary } from "#src/features/rules/domain/registry/architecture/ui-model-purity.js";
import { uiToInfrastructure } from "#src/features/rules/domain/registry/architecture/ui-to-infrastructure.js";
import { uiViewFormatterResponsibility, uiViewMapperResponsibility } from "#src/features/rules/domain/registry/architecture/ui-transform-placement.js";
import { applicationWorkspaceBoundary, packageApplicationBoundary } from "#src/features/rules/domain/registry/architecture/workspace-graph-boundaries.js";
import { workflowIntegrationInputs, withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition, RuleInput } from "#src/features/rules/domain/registry/model.types.js";
import { architectureOperations, packageExportCatalog } from "#src/features/rules/domain/registry/operation-contracts.js";
import { sourceLintRule } from "#src/features/rules/domain/registry/source-lint.js";

const architectureInputs = [
  {
    path: "architecture",
    role: "architecture-profile",
    description: "Optional versioned feature-layered contract; layers maps architectural roles to directory names.",
  },
  {
    path: "paths.source",
    role: "scope",
    description: "Production source root analyzed by architecture rules.",
  },
  {
    path: "paths.features",
    role: "layout",
    description: "Feature-module root and public API entrypoint scope.",
  },
  {
    path: "paths.packages",
    role: "scope",
    description: "Optional package source scope.",
  },
  {
    path: "paths.tests",
    role: "classification",
    description: "Optional dedicated test-only scope.",
  },
  {
    path: "alias",
    role: "resolution",
    description: "Canonical internal import alias used in dependency patterns.",
  },
];

const configuredWithInputs = (definition: RuleDefinition, inputs: readonly RuleInput[] = []) => {
  const byPath = new Map([...architectureInputs, ...(definition.configuration?.inputs ?? []), ...inputs]
    .map((input) => [input.path, input]));
  return withConfigurationInputs(definition, [...byPath.values()]);
};
const configured = (definition: RuleDefinition) => configuredWithInputs(definition);

const packageInputs = [
  {
    path: "paths.packages",
    role: "scope",
    description: "Root directory containing package workspaces; null disables package-specific checks.",
  },
  {
    path: "packages.<id>.architecture.extensions.package-policy",
    role: "package-toggle",
    description: "Enables package-specific checks for an individual workspace package.",
  },
];
const moduleEntryInputs = [
  { path: "rules.BOUNDARY-007.options.entrypoints", role: "public-api", description: "Client entry filenames are relative to each feature directory." },
  { path: "applications.<id>.architecture.entries.public", role: "public-api", description: "Server module entry for the business API. HTTP registration and bootstrap have separate roles." },
  { path: "packages.<id>.architecture.extensions.package-policy", role: "package-toggle", description: "Enables public entry checks for this package." },
  { path: "packages.<id>.architecture.decisions.layout", role: "layout", description: "Feature-layered packages have per-feature entries. Layered packages and resolved auto layouts use declared module entries." },
  { path: "packages.<id>.architecture.features.<name>.decisions.public-entries", role: "public-api", description: "Feature-relative public files checked alongside the feature index.ts." },
  { path: "packages.<id>.architecture.decisions.source-entrypoints", role: "public-api", description: "Source paths of distribution facades relative to their package root." },
  { path: "packages.<id>.architecture.decisions.contract.entries", role: "public-api", description: "Additional public source paths declared in the package contract." },
];
const distributionEntry = { path: "package.json#exports", role: "public-api", description: "Static package exports can identify a distribution facade when the source path or its build mapping is known." };
const workspaceGraphInputs = [
  { path: "workspaceGraph.nodes[].owner", role: "workspace-owner", description: "Resolved application/package ownership and managed status define checked workspace boundaries." },
  { path: "workspaceGraph.nodes[].packagePolicy.allowedDependencies", role: "package-policy", description: "Explicit package allowlists constrain package-to-package workspace edges; null leaves the package unrestricted." },
  { path: "workspaceGraph.edges[]", role: "dependency-edge", description: "Resolved import edges include source/target workspaces, dependency kind, export visibility, and owner facts." },
];
const externalPackageInputs = [
  { path: "externalPackages.<name>.version", role: "installed-version-contract", description: "Reviewed external capability metadata applies only when this exact version matches the resolved installed package version." },
  { path: "externalPackages.<name>.entries.<subpath>", role: "external-entry-contract", description: "Explicit capabilities and kind describe only this reviewed public entry; absent declarations and undeclared subpaths remain unknown." },
];

export const architectureMessages: Record<string, RuleDefinition> = {
  innerSideEffects: sourceLintRule({
    code: "BOUNDARY-076", rule: "import/no-unassigned-import", subject: "import-specifier",
    summary: "Keep side-effect-only imports out of domain and application layers.",
    reason: "Loading an inner module should not silently initialize another service.",
    fix: "Move initialization to composition or bootstrap. If the inner layer needs an operation, inject it through the owner's declared boundary. Keep global styles at the declared bootstrap.",
    input: "architecture.layers",
    limit: "Only static imports without a binding inside recognized production domain and application layers are checked.",
  }),
  mutableExports: sourceLintRule({
    code: "API-026", rule: "import/no-mutable-exports", subject: "export-declaration",
    summary: "Avoid exporting a mutable module binding.",
    reason: "A shared binding can change behind the caller’s back and couple otherwise independent requests.",
    fix: "Export a constant for fixed data or expose a factory and let composition own the instance lifetime.",
    limit: "Only direct exported let and var declarations are checked. Mutations of properties on a constant object are outside this check.",
  }),
  ...architectureOperations,
  packageExportCatalog,
  ...serverBoundaryMessages,
  ...presentationPolicyMessages,
  ...systemMessages,
  domainToApplication: configured(domainToApplication),
  domainToInfrastructure: configured(domainToInfrastructure),
  domainToUi: configured(domainToUi),
  applicationToInfrastructure: configured(applicationToInfrastructure),
  explicitPortDependencies: configured(explicitPortDependencies),
  portApplicationDependencies: configured(portApplicationDependencies),
  technicalApplicationDependencies: configured(technicalApplicationDependencies),
  adapterPrivacy: configured(adapterPrivacy),
  adapterPortDeclaration: configured(adapterPortDeclaration),
  compositionPortBindings: configured(compositionPortBindings),
  adapterPortDirection: configured(adapterPortDirection),
  adapterDirectionIsolation: configured(adapterDirectionIsolation),
  inboundPortApplicationDependencies: configured(inboundPortApplicationDependencies),
  portDirectionIsolation: configured(portDirectionIsolation),
  portAdapterDirectionPlacement: configured(portAdapterDirectionPlacement),
  inboundAdapterPortDeclaration: configured(inboundAdapterPortDeclaration),
  inboundPortApplicationImplementation: configured(inboundPortApplicationImplementation),
  providerPublicOperationSignature: configured(providerPublicOperationSignature),
  portFilename: configured(portFilename),
  adapterFilename: configured(adapterFilename),
  applicationToUi: configured(applicationToUi),
  uiToInfrastructure: configured(uiToInfrastructure),
  crossModuleDeepImport: configured(crossModuleDeepImport),
  publicInfrastructureExport: configuredWithInputs(publicInfrastructureExport, moduleEntryInputs),
  compositionApplicationBypass,
  privateInfrastructure: configured(privateInfrastructure),
  infrastructureToUi: configured(infrastructureToUi),
  productionToTests: configuredWithInputs({ ...productionToTests, executors: [...productionToTests.executors, {
    provider: "monoatlas", integration: "native", rule: "workspace-graph", file: "src/features/analysis/infrastructure/checks/workspace-graph.js",
  }] }, [
    { path: "workspaceGraph.packageContractFacts.productionRoots[]", role: "production-scope", description: "Production application source files seed native value-dependency traversal." },
    { path: "workspaceGraph.packageContractFacts.testOnlyPaths[]", role: "test-classification", description: "Recognized test-only source targets are reused for this existing production-to-test requirement." },
    ...externalPackageInputs,
    { path: "workspaceGraph.edges[]", role: "dependency-edge", description: "Resolved value edges provide the reachability chain; type-only and unknown edges remain distinct." },
  ]),
  domainToUiFramework: configured(domainToUiFramework),
  domainToInfrastructureFramework: configured(domainToInfrastructureFramework),
  passThrough: configuredWithInputs(passThrough, moduleEntryInputs),
  publicApiWildcardExport: configuredWithInputs(publicApiWildcardExport, [...moduleEntryInputs, distributionEntry,
    { path: "packages.<id>.architecture.decisions.facade.explicitExports", role: "requirement-activation", description: "Require an explicit export list on distribution facades. Feature module entries keep their independent requirement." },
  ]),
  publicApiExportAlias: configuredWithInputs(publicApiExportAlias, [...moduleEntryInputs, distributionEntry,
    { path: "packages.<id>.architecture.decisions.facade.stableNames", role: "requirement-activation", description: "Require original export names on distribution facades. Set false for an SDK that publishes different external names." },
  ]),
  internalReExport: configuredWithInputs(internalReExport, [...moduleEntryInputs, distributionEntry]),
  internalNamespaceImport: withProjectionLimitation(configured(internalNamespaceImport),
    "This fixed import-shape requirement is evaluated from workspace-owned imports and is not projected from architecture choices."),
  internalImportAlias: withProjectionLimitation(configured(internalImportAlias),
    "This fixed import-name requirement is evaluated from workspace-owned imports and is not projected from architecture choices."),
  indirectReExport: withProjectionLimitation(
    configuredWithInputs(indirectReExport, [...moduleEntryInputs, distributionEntry]),
    "This fixed forwarding requirement is evaluated against non-public source files and designated entrypoints, not projected from architecture choices."),
  privatePackageImport: withProjectionLimitation(privatePackageImport,
    "This fixed package export boundary is enforced from declared exports and resolved workspace import visibility; it does not project feature-layer policy effects.", [
    ...packageInputs,
    {
      path: "packages.<id>.architecture.extensions.public-imports",
      role: "package-policy",
      description: "Requires consumers of this package to import only declared package exports.",
    },
    {
      path: "package.json#exports",
      role: "public-api",
      description: "Declared public import specifiers, including exported subpaths.",
    },
    ...workspaceGraphInputs,
  ]),
  forbiddenPackageDependency: withProjectionLimitation(forbiddenPackageDependency,
    "This fixed package allowlist is enforced from package policy and resolved workspace edges; it does not project feature-layer policy effects.", [
    ...packageInputs,
    {
      path: "packages.<id>.architecture.decisions.allowed-dependencies",
      role: "package-policy",
      description: "Explicit allowlist of workspace package names; null leaves dependencies unrestricted, and [] allows none.",
    },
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
  domainStateFramework: configured(domainStateFramework),
  domainApplicationStore: configured(domainApplicationStore),
  featureAppComposition: configured(featureAppComposition),
  pureCodeSharedUi: configured(pureCodeSharedUi),
  uiTransport: configured(uiTransport),
  selectedIntegration: configured(selectedIntegration),
  integrationRole: configured(integrationRole),
  applicationPresentationBoundary: configured(applicationPresentationBoundary),
  applicationTransportBoundary: configured(applicationTransportBoundary),
  coreDirectIo: configured(coreDirectIo),
  applicationDirectIo: configured(applicationDirectIo),
  innerLayerToComposition: configured(innerLayerToComposition),
  selfPublicEntrypointImport: configured(selfPublicEntrypointImport),
  sharedToFeature: configured(sharedToFeature),
  sharedToApp: configured(sharedToApp),
  ...stateRequirementMessages,
  ...fastifyMessages,
  ...serverRuntimeMessages,
  ...serverStorageMessages,
  ...extensionRealizationMessages,
  stateMirror: configured(stateMirror),
  stateDuplicateRead: configured(stateDuplicateRead),
  uiViewMapperResponsibility: configured(uiViewMapperResponsibility),
  uiViewFormatterResponsibility: configured(uiViewFormatterResponsibility),
  selectorRuntimeDependencies: configured(selectorRuntimeDependencies),
  selectorExternalEffects: configured(selectorExternalEffects),
  selectorInputMutation: configured(selectorInputMutation),
  uiHookPlacement: configuredWithInputs(uiHookPlacement, [
    { path: "architecture.features.<feature>.decisions.ui-hooks", role: "hook-placement", description: "Declares the fixed feature ui/hooks boundary, independently of state binding choices." },
    { path: "resolved node.uiRole", role: "resolved-role", description: "The resolved UI role identifies component, hook, or model locations independently of folder spelling." },
  ]),
  uiModelPlacement: configured(uiModelPlacement),
  uiModelRuntimeBoundary: configured(uiModelRuntimeBoundary),
  uiFormatterMapperBoundary: configured(uiFormatterMapperBoundary),
  ...stylePolicyMessages,
};

const packageLayerSuccessors = new Set([
  "BOUNDARY-001", "BOUNDARY-002", "BOUNDARY-003", "BOUNDARY-004",
  "BOUNDARY-005", "BOUNDARY-006", "BOUNDARY-009", "BOUNDARY-013",
]);
const packageSharedSuccessors = new Set(["BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023"]);
for (const [name, definition] of Object.entries(architectureMessages)) {
  const executors = definition.executors.map((executor) => executor.rule === "boundaries/dependencies"
    ? { ...executor, messageIds: [definition.code] }
    : executor);
  if (!packageLayerSuccessors.has(definition.code)) {
    architectureMessages[name] = packageSharedSuccessors.has(definition.code)
      ? withConfigurationInputs({ ...definition, executors: [...executors, {
        provider: "monoatlas", integration: "native", rule: "workspace-graph",
        file: "src/features/analysis/infrastructure/checks/workspace-graph.js",
      }] }, [...definition.configuration.inputs,
        { path: "packages.<id>.architecture.decisions.shared-layers", role: "package-role-declarations", description: "Explicit package shared, shared UI, transport and composition roots activate the corresponding cross-role requirements." },
        { path: "workspaceGraph.edges[]", role: "dependency-edge", description: "Resolved local production imports between the selected roles." }])
      : { ...definition, executors };
    continue;
  }
  architectureMessages[name] = {
    ...definition,
    executors: [...executors, {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: `local/${definition.code.toLowerCase()}`,
      messageIds: [definition.code],
      file: "src/features/analysis/infrastructure/eslint/rules/architecture/package-boundaries.js",
    }],
  };
}

const serverExecutors = new Set(["BOUNDARY-001", "BOUNDARY-002", "BOUNDARY-004", "BOUNDARY-007", "BOUNDARY-008",
  "BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-013", "BOUNDARY-016", "BOUNDARY-020", "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037",
  "BOUNDARY-038", "BOUNDARY-039", "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "BOUNDARY-063",
  "BOUNDARY-059", "BOUNDARY-060", "BOUNDARY-061", "BOUNDARY-062", "STRUCTURE-008", "STRUCTURE-009", "STRUCTURE-010",
  "API-001", "API-006", "API-010", "API-011", "API-012"]);
for (const [name, definition] of Object.entries(architectureMessages)) {
  if (!serverExecutors.has(definition.code)) continue;
  architectureMessages[name] = withConfigurationInputs({ ...definition, executors: [...definition.executors,
    { provider: "monoatlas", integration: "native", rule: "server-architecture", file: "src/features/analysis/composition/workspace-server-analysis.js" }] },
  [...definition.configuration.inputs, { path: "applications.<id>.architecture", role: "server-activation",
    description: "The explicit module-layered server catalog activates the same requirement for qualified module owners; client UI requirements are not renamed." }]);
}

for (const [name, definition] of Object.entries(architectureMessages)) {
  if (!portAdapterRuleIds.includes(definition.code)) continue;
  const inputs = [
    { path: "packages.<id>.architecture.extensions.package-policy", role: "requirement-activation", description: "Package boundary checks require an active package policy." },
    { path: "packages.<id>.architecture.decisions.layout", role: "layout-selection", description: "Package ports and adapters require an explicit layered layout." },
    { path: "packages.<id>.architecture.decisions.layers", role: "resolved-role", description: "Resolve package ports, adapters and composition relative to the owning package's declared layers." },
    { path: "packages.<id>.architecture.extensions.ports-and-adapters", role: "requirement-activation", description: "Enable ports and adapters independently for this package." },
    { path: "packages.<id>.architecture.decisions.ports-and-adapters-layout", role: "requirement-activation", description: "Select flat or directional ports and adapters for the package owner." },
    { path: "packages.<id>.architecture.features.<feature>.extensions.ports-and-adapters", role: "requirement-activation", description: "Activate the requirement within the named package feature." },
    { path: "packages.<id>.architecture.features.<feature>.decisions.ports-and-adapters-layout", role: "layout-selection", description: "Resolve flat or directional boundaries under this feature's layer paths." },
    ...(definition.code === "API-012" ? [
      { path: "packages.<id>.architecture.decisions.source-entrypoints", role: "public-entry-contract", description: "Inspect public operations at declared package source entrypoints." },
      { path: "packages.<id>.architecture.decisions.contract.entries", role: "public-entry-contract", description: "Include runtime and type entry sources of the package contract." },
    ] : []),
  ];
  architectureMessages[name] = withConfigurationInputs({ ...definition, executors: [...definition.executors,
    { provider: "monoatlas", integration: "native", rule: "package-ports-and-adapters", file: "src/features/analysis/composition/workspace-package-ports.js" }] },
  [...definition.configuration.inputs, ...inputs]);
}

const rulesWithoutSpatialProjection = new Set([
  "BOUNDARY-014", "BOUNDARY-015",
  ...Array.from({ length: 13 }, (_, index) => `BOUNDARY-${String(index + 1).padStart(3, "0")}`).filter((code) => !["BOUNDARY-004", "BOUNDARY-006"].includes(code)),
  ...Array.from({ length: 5 }, (_, index) => `API-${String(index + 1).padStart(3, "0")}`).filter((code) => code !== "API-001"),
  ...Array.from({ length: 10 }, (_, index) => `BOUNDARY-${String(index + 16).padStart(3, "0")}`),
]);
for (const [name, definition] of Object.entries(architectureMessages)) {
  if (!rulesWithoutSpatialProjection.has(definition.code)) continue;
  const inputs = ["BOUNDARY-024", "BOUNDARY-025"].includes(definition.code) ? [
    ...workflowIntegrationInputs,
    { path: "architecture.features.<feature>.decisions.workflow-engine", role: "integration-selection", description: "Selects the workflow integration whose import contract may be enabled for this feature." },
    { path: "architecture.features.<feature>.decisions.server-cache-library", role: "integration-selection", description: "Selects the server-cache integration whose import contract may be enabled for this feature." },
    { path: "package.json#dependencies", role: "integration-package", description: "Declares the integration package resolved by the import checker." },
  ] : [];
  architectureMessages[name] = withProjectionLimitation(definition,
    "The checker enforces resolved import relationships, but no shared spatial policy evaluator represents this constraint.", inputs);
}

const cssDependencyRules = new Set(["BOUNDARY-003", "BOUNDARY-005", "BOUNDARY-007", "BOUNDARY-009", "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023"]);
for (const [name, definition] of Object.entries(architectureMessages)) {
  if (!cssDependencyRules.has(definition.code)) continue;
  architectureMessages[name] = {
    ...definition,
    executors: [...definition.executors, {
      provider: "monoatlas",
      integration: "native",
      rule: "style-policy",
      file: "src/features/analysis/infrastructure/checks/styles.js",
    }],
  };
}

for (const [name, definition] of Object.entries(architectureMessages)) {
  if (!["API-001", "BOUNDARY-008"].includes(definition.code)) continue;
  architectureMessages[name] = withConfigurationInputs({ ...definition, executors: [...definition.executors,
    { provider: "monoatlas", integration: "native", rule: "workspace-graph", file: "src/features/analysis/infrastructure/checks/workspace-graph.js" }] },
  [...definition.configuration.inputs,
    { path: "packages.<id>.architecture.decisions.layers", role: "layout", description: "Explicit package layers distinguish private infrastructure from operations assembled in composition." },
    { path: "workspaceGraph.edges[]", role: "dependency-edge", description: "Follow resolved local exports and statically recognized value origins per resolver host, including aliases, direct delegation and object members. Computed or dynamic construction, cycles and ambiguous chains remain unknown." },
  ]);
}
