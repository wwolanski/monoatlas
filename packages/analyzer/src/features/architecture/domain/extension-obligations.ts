import { packageExtensionKeys, portableExtensions, serverExtensionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import type { ExtensionObligation } from "#src/features/architecture/domain/extension-obligations.types.js";

/** Classify each authored extension by the evidence its declaration requires. */
export const extensionObligations: Readonly<Record<string, ExtensionObligation>> = Object.freeze({
  "ports-and-adapters": {
    kind: "implementation", definitionRule: "API-027", useRule: "API-028", bindingRule: "BOUNDARY-077",
    evidence: "An owned operational port, a production caller and a compatible bound implementation.",
    limits: "Dynamic containers and providers beyond the observed repository can leave a binding unresolved.",
  },
  "client-state": {
    kind: "implementation", definitionRule: "STATE-014", useRule: "STATE-015",
    evidence: "A feature-owned application state definition with a production read, subscription or action.",
    limits: "Custom engines supply statically traceable definitions and consumers. Their runtime semantics are outside the check.",
  },
  "ui-state": {
    kind: "implementation", definitionRule: "STATE-016", useRule: "STATE-017",
    evidence: "A definition in the owner's UI state role and a production consumer of that state.",
    limits: "Consumer evidence requires a traceable store or the context supplied by the selected runtime.",
  },
  "global-state": {
    kind: "implementation", definitionRule: "STATE-018", useRule: "STATE-019",
    evidence: "An application-owned state definition and a production consumer in that application.",
    limits: "An identically named store in another application has independent evidence.",
  },
  "workflow-state": {
    kind: "implementation", definitionRule: "STATE-020", useRule: "STATE-021",
    evidence: "An owned process definition used to start a workflow, handle one of its events or read its state.",
    limits: "Custom transition and runtime behavior require statically traceable values and consumption.",
  },
  "backend-integration": {
    kind: "implementation", definitionRule: "API-029", useRule: "API-030",
    evidence: "A feature-owned transport operation and a production caller of that operation.",
    limits: "Shared transport infrastructure and neighboring public operations establish their own ownership.",
  },
  "server-cache": {
    kind: "implementation", definitionRule: "API-031", useRule: "API-032",
    evidence: "An owned cache operation connected to an API operation and a production consumer.",
    limits: "A long-lived client or provider alone supplies no evidence for a particular operation.",
  },
  ui: {
    kind: "implementation", definitionRule: "STRUCTURE-015",
    evidence: "A production source in the declared portable UI role.",
    limits: "Scope is the owner's resolved UI role.",
  },
  react: {
    kind: "implementation", useRule: "REACT-043",
    evidence: "Production use of React in the declared UI role or selected portable source roots.",
    limits: "Static usage recognizers provide the evidence. The package manifest supplies dependency declarations.",
  },
  "global-styles": {
    kind: "runtime", rules: ["STRUCTURE-004", "STYLE-001", "STYLE-005", "STYLE-006"],
    evidence: "The global stylesheet entry and its configured loading and organization.",
    limits: "Stylesheet inspection follows recognized imports from the declared bootstrap.",
  },
  http: {
    kind: "runtime", rules: ["HTTP-010", "HTTP-011", "HTTP-012"],
    evidence: "The selected server factory, module registrations and configured route coverage.",
    limits: "Fastify checks observe statically recognized registration and route forms.",
  },
  logging: {
    kind: "runtime", rules: ["HTTP-034", "HTTP-035"],
    evidence: "The configured runtime request logging and redaction.",
    limits: "Logging options must be recognizable at the configured factory or bootstrap.",
  },
  schedule: {
    kind: "runtime", rules: ["SCHEDULE-001", "SCHEDULE-002", "SCHEDULE-004", "SCHEDULE-005"],
    evidence: "The declared schedule assembly, startup invocation, handlers and timing.",
    limits: "Registration evidence describes the configured startup path.",
  },
  workers: {
    kind: "runtime", rules: ["WORKER-001", "WORKER-002", "WORKER-004", "WORKER-005"],
    evidence: "The declared worker assembly, startup invocation, handlers and logical queues.",
    limits: "Registration evidence describes the configured startup path.",
  },
  "package-policy": {
    kind: "policy", rules: ["API-015", "API-020", "BOUNDARY-008"],
    evidence: "Execution of applicable package entrypoint and layer policies on qualified sources.",
    limits: "The concrete checks depend on the resolved layout and entrypoint declarations.",
  },
  "public-imports": {
    kind: "policy", rules: ["BOUNDARY-017"],
    evidence: "Boundary assessment of resolved imports into the package.",
    limits: "Statically resolved imports supply identifiable package entrypoints.",
  },
  "source-lint": {
    kind: "policy", rules: ["QUALITY-004", "QUALITY-010"],
    evidence: "Source lint execution on eligible files resolved to the package.",
    limits: "Coverage reflects the execution capabilities of the configured provider and project.",
  },
});

export function validateExtensionObligations(
  clientExtensions: readonly string[],
  entries: Readonly<Record<string, ExtensionObligation>> = extensionObligations,
  registeredRules: ReadonlySet<string> | null = null,
): void {
  const expected = new Set([...clientExtensions, ...portableExtensions, ...Object.keys(serverExtensionKeys), ...Object.keys(packageExtensionKeys)]);
  for (const id of expected) {
    if (!Object.hasOwn(entries, id)) throw new TypeError(`Architecture extension "${id}" has no obligation classification.`);
  }
  for (const [id, entry] of Object.entries(entries)) {
    if (!expected.has(id)) throw new TypeError(`Obligation classification "${id}" has no declared architecture extension.`);
    const rules = entry.kind === "implementation"
      ? [entry.definitionRule, entry.useRule, entry.bindingRule].filter((rule): rule is string => rule !== undefined)
      : entry.rules;
    if (!entry.evidence.trim() || !entry.limits.trim() || !rules.length || rules.some((rule) => !/^[A-Z]+-\d{3}$/.test(rule))) {
      throw new TypeError(`Architecture extension "${id}" requires evidence, recognition limits and a rule mapping.`);
    }
    if (new Set(rules).size !== rules.length) throw new TypeError(`Architecture extension "${id}" repeats a rule in its obligation mapping.`);
    if (registeredRules) {
      const missing = rules.find((rule) => !registeredRules.has(rule));
      if (missing) throw new TypeError(`Architecture extension "${id}" references unregistered rule "${missing}".`);
    }
  }
}
