import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

const definitions: [code: string, summary: string, reason: string, fix: string][] = [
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
  ["BOUNDARY-051", "Module HTTP registration files may only be imported by application wiring.",
    "A module's HTTP registration file belongs to the application that assembles the server. Business modules use the module's configured public entry for cross-module calls.",
    "Import the module's register-http.ts only from declared application bootstrap, assembly or plugin code. Import business operations from the module's configured public entry."],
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
  ["BOUNDARY-057", "A module public entry must not re-export its register-http.ts file.",
    "The configured module public entry is the business API. The application assembles HTTP registration through a separate module-root entry.",
    "Remove the recognized register-http.ts re-export from the configured public entry and import the file directly from declared application wiring."],
  ["BOUNDARY-058", "Every module declared for HTTP registration must contain register-http.ts.",
    "A declared module registration path must resolve to the fixed module HTTP entry so the server can register that module consistently.",
    "Create <module>/register-http.ts and have it expose the module's HTTP plugin. Keep the module path in the Fastify declaration pointed at that file."],
];

export const serverBoundaryMessages = Object.fromEntries<RuleDefinition>(definitions.map(([code, summary, reason, fix]) => [code, defineMessage({
  code, summary, reason, fix,
  subject: code === "BOUNDARY-058" ? "source-code" : ["BOUNDARY-049", "BOUNDARY-050"].includes(code) ? "external-effect" : "dependency-edge",
  certainty: code === "BOUNDARY-058" ? "deterministic" : "static-approximation",
  parametersSchema: ["BOUNDARY-049", "BOUNDARY-050"].includes(code)
    ? closedParametersSchema({ activation: { type: "string", minLength: 1 } }, [])
    : closedParametersSchema({ activation: { type: "string", minLength: 1 } }),
  details: ["Applies only to explicitly declared module-layered Node server roles. Static imports include type-only dependencies and recognized re-exports; effects use a bounded API catalog and lexical alias recognition. Dynamic wrappers and runtime behavior remain outside this evidence."],
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "The module-layered server activation and effects use the shared server role catalog; the feature-layered client spatial projection does not represent server roles." },
    inputs: [
      ...(code === "BOUNDARY-051" ? [
        { path: "applications.<id>.architecture", role: "requirement-activation", description: "Explicit server module ownership and paths identify business modules and their reserved HTTP registration entry." },
        { path: "serverArchitecture.imports", role: "checker-facts", description: "Resolved import facts provide caller paths, target paths and import or re-export forms; imported names do not affect this requirement." },
      ] : code === "BOUNDARY-057" ? [
        { path: "applications.<id>.architecture.entries.public", role: "requirement-activation", description: "The configured public entry identifies each module's business API file." },
        { path: "serverArchitecture.imports/effects", role: "checker-facts", description: "Resolved imports and recognized re-export origins identify paths from the configured public entry to its register-http.ts file." },
      ] : code === "BOUNDARY-058" ? [
        { path: "applications.<id>.architecture.extensions.http.modules", role: "requirement-activation", description: "Declared module IDs activate the requirement for their reserved HTTP registration files." },
        { path: "serverArchitecture.files", role: "checker-facts", description: "Owned source inventory paths establish whether each declared module's register-http.ts file exists." },
      ] : [
        { path: "applications.<id>.architecture", role: "requirement-activation", description: "Explicit server paths, layer roles, public entry and per-unit ports-and-adapters declarations determine activation independently of controls." },
        { path: "serverArchitecture.imports/effects", role: "checker-facts", description: "Resolved workspace imports, bounded direct I/O and process environment facts; unknowns remain explicit." },
      ]),
    ],
  },
  executors: [
    { provider: "monoatlas", integration: "native", rule: "server-architecture", file: "src/features/analysis/composition/workspace-server-analysis.js" },
    ...(["BOUNDARY-049", "BOUNDARY-050"].includes(code) ? [{ provider: "monoatlas", integration: "custom-eslint-rule",
      rule: `local/${code === "BOUNDARY-049" ? "domain-process-environment" : "application-process-environment"}`,
      messageIds: ["violation"], file: "src/features/analysis/infrastructure/eslint/rules/architecture/core-boundaries.js" }] : []),
  ],
})]));
