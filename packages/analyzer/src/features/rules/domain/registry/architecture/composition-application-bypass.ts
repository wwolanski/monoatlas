import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const compositionApplicationBypass = withProjectionLimitation(defineMessage({
  code: "API-025",
  subject: "export-declaration",
  summary: "Public Composition operations must delegate application work to the owning Application layer.",
  reason:
    "Composition selects and connects implementations. Application owns the order and decisions of a business operation. Direct orchestration in a public Composition operation couples the public operation to infrastructure and skips the declared application responsibility.",
  details: [
    "The static check reports an operation when request-dependent arguments or control flow coordinate at least two distinct direct infrastructure calls on the public operation's path. A single technical setup call does not meet this threshold.",
    "The check recognizes syntax and resolved layer ownership. It cannot determine whether an operation is business behavior, and dynamic or ambiguous calls remain unknown.",
  ],
  fix:
    "Move the business operation to the owner's Application layer when its contract represents a use case, pass its required capabilities into that operation, and assemble those implementations in Composition. Keep technical startup, adapter selection, subscriptions, and lifecycle management in Composition. Do not add a port or wrapper unless the owner's architecture requires it.",
  configuration: { inputs: [
    { path: "architecture.profile", role: "requirement-activation", description: "The resolved module-layered owner determines whether Application owns public business operations." },
    { path: "architecture.layers.application", role: "resolved-role", description: "Application source paths are resolved from the owner's declared layer paths." },
    { path: "architecture.layers.composition", role: "resolved-role", description: "Composition source paths are resolved from the owner's declared layer paths." },
    { path: "architecture.layers.infrastructure", role: "resolved-role", description: "Recognized infrastructure dependencies are classified using the owner's declared layer paths." },
    { path: "applications.<id>.architecture", role: "requirement-activation", description: "Activates the same requirement for explicitly layered server modules and resolves their named layer roles." },
    { path: "packages.<id>.architecture.extensions.package-policy", role: "requirement-activation", description: "Enables package owner analysis." },
    { path: "packages.<id>.architecture.decisions.layout", role: "requirement-activation", description: "Layered package layouts identify package composition, application, and infrastructure roles." },
    { path: "packages.<id>.architecture.decisions.layers", role: "resolved-role", description: "Package layer paths determine which observed files implement Application, Composition, and Infrastructure." },
    { path: "workspaceGraph.edges[]", role: "dependency-edge", description: "Resolved imports identify direct infrastructure dependencies. Dynamic or ambiguous dependency chains cannot prove a bypass." },
  ] },
  executors: [
    { provider: "monoatlas", integration: "native", rule: "workspace-graph", file: "src/features/analysis/infrastructure/checks/workspace-graph.js" },
    { provider: "monoatlas", integration: "native", rule: "server-architecture", file: "src/features/analysis/composition/workspace-server-analysis.js" },
  ],
}),
  "Composition bypass is evaluated from resolved owner layers and dependency facts. Its behavior is not a named architecture decision or effect in the current catalog.");
