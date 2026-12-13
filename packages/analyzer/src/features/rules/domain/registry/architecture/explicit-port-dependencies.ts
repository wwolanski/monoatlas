import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { decisionParameters } from "#src/features/rules/domain/registry/parameter-schemas.js";

export const explicitPortDependencies = defineMessage({
  code: "BOUNDARY-039",
  parametersSchema: decisionParameters("contract"),
  subject: "dependency-edge",
  summary: "Feature infrastructure must depend on its application through declared ports.",
  reason: "Application-owned operation contracts provide a stable boundary between feature use cases and technical adapters.",
  fix: "Move the application-owned contract into the declared application/ports boundary, import it from the adapter, and wire the adapter from composition.",
  certainty: "static-approximation",
  capability: "architecture.boundaries.boundary-039",
  tags: ["architecture", "boundaries", "ports-and-adapters"],
  details: ["Checks statically resolved local dependencies from a feature's own Infrastructure into its own Application, including type imports, re-exports, literal dynamic imports and unshadowed require. It does not require a port or adapter to exist, prove that an adapter implements a contract, or prove runtime composition wiring."],
  configuration: {
    architecture: {
      status: "declared",
      effects: ["explicit-port-dependencies"],
      reason: "The ports-and-adapters extension establishes this dependency boundary for the owning feature's adapters.",
    },
    inputs: [
      { path: "architecture.features.<feature>.extensions.ports-and-adapters", role: "requirement-activation", description: "Activates this dependency requirement for the owning React feature; it does not make adapter or port files mandatory." },
      { path: "applications.<id>.architecture.modules.<module>.extensions.ports-and-adapters", role: "requirement-activation", description: "Activates this dependency requirement for the owning Node business module; it does not make adapter or port files mandatory." },
      { path: "resolved source and target feature roles", role: "resolved-role", description: "Identifies dependencies from the owning feature Infrastructure into its own Application." },
      { path: "resolved target path and feature.ports-dir boundary", role: "checker-facts", description: "Determines whether the local application dependency is inside the declared application ports boundary." },
      { path: "static module dependency syntax", role: "checker-facts", description: "Recognizes imports, import types, re-exports, literal dynamic imports and unshadowed require with a resolved local target." },
    ],
  },
  executors: [{
    provider: "monoatlas",
    integration: "custom-eslint-rule",
    rule: "local/explicit-port-dependencies",
    messageIds: ["violation"],
    file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/explicit-port-dependencies.js",
  }],
});
