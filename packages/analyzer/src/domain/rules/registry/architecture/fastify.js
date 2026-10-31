import { defineMessage } from "#src/domain/rules/registry/define-message.js";

const responseContext = { type: "object", properties: { status: { type: "integer" }, contentType: { type: "string" } }, required: ["status", "contentType"], additionalProperties: false };
const routeContext = { type: "object", properties: {
  file: { type: "string" }, kind: { enum: ["technical", "business"] }, method: { type: "string" }, url: { type: "string" }, body: { type: "boolean" }, query: { type: "boolean" },
  success: { type: "array", items: responseContext }, errors: { type: "array", items: responseContext },
}, required: ["file", "kind", "method", "url", "body", "query", "success", "errors"], additionalProperties: false };

const definitions = [
  ["HTTP-001", "Business routes must belong to module presentation; technical routes require explicit application ownership.",
    "HTTP transport belongs to presentation; technical routes belong to application assembly or plugins.",
    "Move the business route into its module presentation; keep explicitly declared technical routes in application assembly or plugins.", "responsibility-location"],
  ["HTTP-002", "A route with declared body input must bind a body schema.",
    "A TypeScript body type does not validate incoming HTTP data.",
    "Bind the declared body JSON Schema to this route's schema.body.", "api-call"],
  ["HTTP-003", "A declared route with path parameters must bind a params schema.",
    "Dynamic URL segments require runtime validation at the transport boundary.",
    "Bind the route's path parameter JSON Schema to schema.params.", "api-call"],
  ["HTTP-004", "A route with declared query input must bind a querystring schema.",
    "Query input needs runtime validation independently of body and path parameters.",
    "Bind the declared query JSON Schema to this route's schema.querystring.", "api-call"],
  ["HTTP-005", "Each declared success response must bind a serializer schema for its status and content type.",
    "Response types alone do not constrain the serialized public payload.",
    "Bind the success JSON Schema under schema.response for the declared status and content type.", "api-call"],
  ["HTTP-006", "Each declared error response must bind a schema for its status and content type.",
    "Error responses have a transport contract independent of successful responses.",
    "Bind the error JSON Schema under schema.response for the declared status and content type and test the runtime error mapping.", "api-call"],
  ["HTTP-007", "Registered routes must have unique method and full URL pairs.",
    "Duplicate registrations prevent a deterministic HTTP route table.",
    "Remove the duplicate registration or give the distinct operation its own method and URL.", "api-call"],
  ["HTTP-008", "Each declared business module must occur in the recognized registration plan.",
    "A module declaration and source files do not make its routes reachable.",
    "Register the module's declared assembly entry from application wiring and verify readiness with an inject test.", "api-call"],
  ["SERVER-001", "Fastify listen must belong to application bootstrap.",
    "An app factory must be importable and testable without opening a network listener.",
    "Move listen into the declared bootstrap and return the configured instance from the app factory.", "external-effect"],
  ["SERVER-002", "Process shutdown signal handlers must belong to application bootstrap.",
    "The hosting process owns signals and coordinates resource shutdown for each application instance.",
    "Register SIGINT/SIGTERM handlers in bootstrap and close the instance and its owned resources there.", "external-effect"],
  ["TOOLING-010", "Declared autoload discovery entries must be included in the Knip entry graph.",
    "Dynamic discovery needs explicit tool inputs without hiding other unused source files.",
    "Add the declared discovery entries to the owning Knip workspace entry list and keep unused-file checks enabled.", "source-code"],
];

export const fastifyMessages = Object.fromEntries(definitions.map(([code, summary, reason, fix, subject]) => [code, defineMessage({
  code, summary, reason, fix, subject, certainty: "static-approximation",
  parametersSchema: { type: "object", properties: { activation: { type: "string" }, routes: { type: "array", items: routeContext } }, required: ["activation"], additionalProperties: false },
  details: ["Only explicit module-layered Fastify policy activates this requirement. Recognized syntax and bindings provide bounded static evidence; dynamic factories, runtime plugin visibility, validator behavior, serializer behavior and graceful shutdown require execution tests."],
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "The shared server activation catalog represents transport policies; the feature-layered spatial projection does not represent Fastify routes." },
    inputs: [
      { path: "applications.<id>.architecture.fastify", role: "requirement-activation", description: "Complete local route contracts and registration/discovery entries activate independent transport requirements; missing policy is not synthesized." },
      { path: "fastify.routes/registrations/lifecycle", role: "checker-facts", description: "Bounded static Fastify bindings, composed prefixes and schema references; unresolved values remain unknown and parse/read errors remain failures." },
      ...(code === "TOOLING-010" ? [{ path: "tools.knip.config#workspaces.entry", role: "tool-input", description: "Explicit JSON Knip entries in the owning workspace; executable configs are not evaluated during this observation." }] : []),
    ],
  },
  executors: [{ provider: "repoatlas", integration: "native", rule: "server-architecture", file: "src/composition/workspace-server-analysis.js" }],
})]));
