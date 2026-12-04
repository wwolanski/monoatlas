import { defineMessage } from "#src/domain/rules/registry/define-message.js";
import { closedParametersSchema } from "#src/domain/rules/registry/parameter-schemas.js";

const definitions = [
  ["BOUNDARY-047", "Presentation must delegate infrastructure operations through application contracts.",
    "HTTP presentation adapts transport data while application operations own the workflow and adapters own external I/O.",
    "Inject an application operation into presentation and construct the concrete infrastructure in composition."],
  ["BOUNDARY-048", "Infrastructure must not depend on module presentation.",
    "Outbound mechanisms must remain usable independently of inbound HTTP handlers and presenters.",
    "Remove the presentation dependency; define neutral data in the owning application or domain contract."],
  ["BOUNDARY-049", "Domain must not read process environment.",
    "Business calculations require explicit inputs rather than ambient process configuration.",
    "Read and validate the environment in application bootstrap, then pass the required domain value explicitly."],
  ["BOUNDARY-050", "Application must not read process environment.",
    "Use cases need explicit configuration that can be supplied independently of the hosting process.",
    "Read and validate the environment in bootstrap and inject application-owned configuration."],
  ["BOUNDARY-051", "A module public entry must be consumed by an allowed architecture role.",
    "The public entry exposes operations for consumers and capabilities for application wiring. Each consumer needs access to its own capabilities.",
    "Use wiring exports in application composition. In an inter-module adapter, import only named exports listed in the provider's applicationExports."],
  ["BOUNDARY-052", "Server shared code must not depend on business modules.",
    "Server-local shared utilities must remain reusable independently of any business module, including its public API.",
    "Keep business-specific behavior in its owning module and pass neutral values or operations to shared code."],
  ["BOUNDARY-053", "Server business modules must not depend on application wiring.",
    "Process bootstrap and application assembly compose business modules through explicit contracts.",
    "Move application wiring outside the module and inject the required operation through its application contract."],
  ["BOUNDARY-054", "Domain must not depend on module presentation.",
    "Domain concepts must remain independent of inbound transport and HTTP presentation.",
    "Move transport mapping into presentation and keep domain values and operations transport-neutral."],
  ["BOUNDARY-055", "Application must not depend on module presentation.",
    "Use cases own workflows and must be callable without inbound transport handlers.",
    "Define input and output data in application and make presentation call that contract."],
  ["BOUNDARY-056", "Fastify dependencies must belong to declared server transport or wiring roles.",
    "Fastify transport and plugin mechanisms require an explicit owner rather than leaking into infrastructure or shared utilities.",
    "Keep Fastify in presentation, module composition or declared application bootstrap, assembly and plugin roles."],
];

export const serverBoundaryMessages = Object.fromEntries(definitions.map(([code, summary, reason, fix]) => [code, defineMessage({
  code, summary, reason, fix,
  subject: ["BOUNDARY-049", "BOUNDARY-050"].includes(code) ? "external-effect" : "dependency-edge",
  certainty: "static-approximation",
  parametersSchema: closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
  details: ["Applies only to explicitly declared module-layered Node server roles. Static imports include type-only dependencies and recognized re-exports; effects use a bounded API catalog and lexical alias recognition. Dynamic wrappers and runtime behavior remain outside this evidence."],
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "The module-layered server activation and effects use the shared server role catalog; the feature-layered client spatial projection does not represent server roles." },
    inputs: [
      { path: "applications.<id>.architecture", role: "requirement-activation", description: "Explicit server paths, layer roles, public entry and per-module portsAndAdapters determine activation independently of controls." },
      { path: "serverArchitecture.imports/effects", role: "checker-facts", description: "Resolved workspace imports, bounded direct I/O and process environment facts; unknowns remain explicit." },
      ...(code === "BOUNDARY-051" ? [
        { path: "applications.<id>.architecture.modules.<id>.applicationExports", role: "checker-facts", description: "Named public exports available to other modules via their enabled inter-module adapters." },
        { path: "serverArchitecture.imports.importedNames", role: "checker-facts", description: "Original named imports and re-exports, or observed access to the whole module." },
      ] : []),
    ],
  },
  executors: [{ provider: "repoatlas", integration: "native", rule: "server-architecture", file: "src/composition/workspace-server-analysis.js" }],
})]));
