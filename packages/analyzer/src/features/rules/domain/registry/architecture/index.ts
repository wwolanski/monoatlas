import { portAdapterRuleIds } from "#src/features/architecture/contracts.js";
import { moduleBoundaryMessages } from "#src/features/rules/domain/registry/architecture/module-boundary-messages.js";
import { packageBoundaryMessages } from "#src/features/rules/domain/registry/architecture/package-boundary-messages.js";
import { portAdapterMessages } from "#src/features/rules/domain/registry/architecture/port-adapter-messages.js";
import { presentationPolicyMessages } from "#src/features/rules/domain/registry/architecture/presentation-policy.js";
import { publicEntryMessages } from "#src/features/rules/domain/registry/architecture/public-entry-messages.js";
import { serverBoundaryMessages } from "#src/features/rules/domain/registry/architecture/server-boundaries.js";
import { systemPolicyMessages } from "#src/features/rules/domain/registry/architecture/system-policy-messages.js";
import { systemMessages } from "#src/features/rules/domain/registry/architecture/system.js";
import { workflowIntegrationInputs, withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { architectureOperations, packageExportCatalog } from "#src/features/rules/domain/registry/operation-contracts.js";
import { sourceLintRule } from "#src/features/rules/domain/registry/source-lint.js";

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
  ...moduleBoundaryMessages,
  ...portAdapterMessages,
  ...publicEntryMessages,
  ...packageBoundaryMessages,
  ...systemPolicyMessages,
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
