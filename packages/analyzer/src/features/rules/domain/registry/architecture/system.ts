import { systemRuleIds } from "#src/features/architecture/contracts.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition, RuleInput } from "#src/features/rules/domain/registry/model.types.js";

const input = (path: string, role: string, description: string) => ({ path, role, description });
interface SystemRule {
  summary: string;
  reason: string;
  fix: string;
  certainty: string;
  inputs: RuleInput[];
}

const descriptions: Record<string, SystemRule> = {
  "API-008": {
    summary: "Each declared API operation must use its contract owner's canonical schema exports.",
    reason: "A route-local schema copy can drift from the public contract package without changing the consumer-facing type graph.",
    fix: "Import the declared request and response schema exports from the contract package's declared public entry and bind each selected response status branch to its canonical schema.",
    certainty: "static-approximation",
    inputs: [input("system.operations.<id>.contract", "canonical-contract", "Selects the declared package owner, request schema, response schema, and exact response status branches checked for this route."),
      input("route module imports and schema bindings", "checker-facts", "Recognizes named imports and statically selected direct response-map branches; dynamic maps, computed keys, or unresolved wrappers remain unknown. This does not verify runtime handler behavior or responses.")],
  },
  "API-009": {
    summary: "Each declared API consumer must use a supported contract version through its public package entry.",
    reason: "A consumer pinned to an unsupported version or private source path can diverge from the canonical API contract.",
    fix: "Update the consumer's declared contract version and public entry to the selected contract declaration, then import that contract through its declared package subpath.",
    certainty: "static-approximation",
    inputs: [input("system.consumers.<id>", "consumer-contract", "Declares the consuming application or package, supported contract version, and exact public subpath."),
      input("package.json and recognized consumer imports", "checker-facts", "Confirms the consumer dependency, contract package export map, and public import subpath without equating wire-contract version to package release version or executing package code.")],
  },
  "ARTIFACT-001": {
    summary: "A declared generated artifact must embed the current fingerprint of its declared inputs.",
    reason: "A generated document can become stale after its schema inputs change even when analysis does not run its generator.",
    fix: "Run the explicit artifact generator, review the generated document, and update both its top-level sourceFingerprint and system.artifacts.<id>.sourceFingerprint to the exact reported value in the same change.",
    certainty: "deterministic",
    inputs: [input("system.artifacts.<id>.sources", "fingerprinted-inputs", "Names the ordered repository-relative input paths used to calculate the source fingerprint."),
      input("system.artifacts.<id>.path", "generated-artifact", "Selects the generated JSON artifact whose top-level sourceFingerprint is compared."),
      input("system.artifacts.<id>.sourceFingerprint", "expected-fingerprint", "Declares the expected SHA-256 fingerprint; checks never generate or rewrite the artifact.")],
  },
  "ENV-001": {
    summary: "An explicitly secret environment key must not be exported to a browser application.",
    reason: "A value classified as secret cannot be part of a public browser configuration contract.",
    fix: "Remove the secret key from browserExports and keep its value in a server-owned environment boundary.",
    certainty: "deterministic",
    inputs: [input("system.environment.keys.<key>.classification", "environment-classification", "Classifies the declared environment key as public, private, or secret."),
      input("system.environment.keys.<key>.browserExports", "browser-export", "Names the browser applications receiving the explicit export.")],
  },
  "ENV-002": {
    summary: "Browser code must use only environment keys declared public for that application.",
    reason: "Undeclared or non-public environment access bypasses the public configuration contract.",
    fix: "Declare the key as public and list the application in browserExports and browserUses, or remove the access from browser code.",
    certainty: "static-approximation",
    inputs: [input("system.environment.keys", "public-environment-contract", "Declares public keys and the browser applications allowed to export and use them."),
      input("import.meta.env member accesses in browser source", "checker-facts", "Recognizes literal property and bracket access; computed keys remain unknown.")],
  },
  "AUTH-001": {
    summary: "Every declared route in an authentication-enabled application must state its access policy.",
    reason: "Authentication integration activation does not communicate whether each route is public, authenticated, or role-based.",
    fix: "Add an explicit access declaration for every route owned by the application; test the route's actual authorization behavior separately.",
    certainty: "deterministic",
    inputs: [input("system.authentication.applications.<id>.active", "integration-activation", "Activates access-policy declarations for operations owned by this application."),
      input("system.authentication.routes.<operationId>.access", "route-access-declaration", "Declares public, authenticated, or role-based access intent; it is not evidence of runtime enforcement.")],
  },
  "AUTH-002": {
    summary: "Each authenticated HTTP operation in a JWT-enabled application must verify the request token before its handler runs.",
    reason: "A declared authenticated access policy is not enforced unless the route is registered beneath a bounded JWT verification hook.",
    fix: "Register the route beneath a Fastify preHandler that awaits request.jwtVerify(), and keep custom wrappers or role-based authorization covered by runtime tests.",
    certainty: "static-approximation",
    inputs: [input("system.authentication.routes.<operationId>.access and Fastify JWT options", "authenticated-operation", "Selects operations explicitly declared authenticated or role-based in an active JWT-enabled Node server application."),
      input("route registration and authenticated Notes or Inventory scope source", "checker-facts", "Recognizes direct route preHandlers and generated authenticated scope shapes. Wrappers, role checks, dynamic registration, and other middleware remain unknown.")],
  },
};

const executor = { provider: "monoatlas", integration: "native", rule: "system-contract", file: "src/features/analysis/composition/workspace-system-analysis.js" };

export const systemMessages = Object.fromEntries<RuleDefinition>(systemRuleIds.map((code) => {
  const definition = descriptions[code];
  return [code, defineMessage({
    code,
    subject: code === "API-008" || code === "AUTH-001" || code === "AUTH-002" ? "api-call"
      : code === "API-009" || code === "ENV-001" ? "package-manifest" : "source-code",
    summary: definition.summary,
    reason: definition.reason,
    fix: definition.fix,
    certainty: definition.certainty,
    capability: `system.contracts.${code.toLowerCase()}`,
    tags: ["architecture", "system-contract"],
    parametersSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    configuration: {
      architecture: { status: "unmapped", effects: [], reason: "System declarations are inspected through explicit cross-application contracts, outside local spatial architecture decisions." },
      inputs: definition.inputs,
    },
    details: code === "AUTH-001" ? ["This rule checks declared access intent only. It does not verify authentication middleware, authorization decisions, or runtime route behavior."]
      : code === "AUTH-002" ? ["Only direct JWT verification hooks and the generated authenticated Notes and Inventory scopes are recognized. This rule does not assess role-based authorization; unrecognized wrappers remain unknown."]
      : code === "API-008" ? ["Only bounded named imports and direct route schema bindings are recognized. Dynamic wrappers and runtime validation behavior require separate tests."]
        : code === "ENV-002" ? ["Computed import.meta.env access remains unknown; recognized built-in Vite environment keys are not project keys."] : [],
    executors: [executor],
  })];
}));
