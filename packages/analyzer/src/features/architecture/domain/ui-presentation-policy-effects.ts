import type { PolicyEffectDefinition, PolicyEffectSelector } from "#src/features/architecture/domain/model.types.js";

interface UiPresentationPolicyEffect extends PolicyEffectDefinition {
  readonly rule: string;
  readonly ownerDecisionId: string;
  readonly registration: "owner-policy";
}

const roles = ["ui"] as const;
const sourceRoles = ["domain", "application", "state", "infrastructure", "ui", "composition", "entrypoint"] as const;
const condition = [{ id: "resolved-owner-decision", description: "The owning UI or TypeScript declaration explicitly selects this requirement and resolves its owner-scoped paths." }];
const projection = { support: "metadata-only" as const, reason: "The owning decision and selected paths are evaluated by the owner-policy resolver; standard catalog projections do not activate this requirement." };

function freezeDefinition<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(freezeDefinition);
    Object.freeze(value);
  }
  return value;
}

function effect(id: string, rule: string, ownerDecisionId: string, label: string, description: string, subject: string, evidence: string, limitations: string, module = "styling", policy = "style-ownership", targetRoles: NonNullable<PolicyEffectSelector["role"]> = roles): UiPresentationPolicyEffect {
  const establishedBy = "owner";
  const selectedRoles = targetRoles;
  return {
    id, rule, ownerDecisionId, registration: "owner-policy", label, description, subject,
    policy, kind: "dependency-access", scope: "repository", module,
    area: { role: selectedRoles }, targets: { role: selectedRoles },
    parameters: { owner: { source: "catalog-contract", id: module, influence: "scope", purposes: ["establishment"] } },
    establishedBy, conditions: condition,
    checks: [{ rule, evidence, limitations }],
    combination: "all-constraints", projection,
  };
}

/**
 * These effects are registered for inspection and contract validation, then
 * bound only by resolved owner-policy applications. They are intentionally
 * kept outside the global policy catalog so old styling extensions cannot
 * activate new UI requirements.
 */
export const uiPresentationPolicyEffects: readonly UiPresentationPolicyEffect[] = freezeDefinition([
  effect("style-module-exports", "STYLE-007", "ui-style-integrity", "CSS Module export integrity", "Static reads use keys exported by their resolved CSS Module.", "css-module-export", "Resolved module export set and static TypeScript property reads.", "Dynamic keys, unresolved imports, and unsupported transforms remain unproven."),
  effect("style-custom-properties", "STYLE-008", "ui-style-integrity", "Custom property supply", "Recognized custom property references have a known supply or complete fallback.", "custom-property-supply", "Parsed var() references, fallback chains, and resolved owner-scoped supplies.", "Runtime conditions and cross-host rendering are not inferred."),
  effect("style-behavioral-selectors", "STYLE-009", "ui-style-integrity", "Behavioral selector separation", "CSS Module exports do not identify elements for behavioral DOM queries.", "behavioral-selector", "Static CSS Module binding flow into supported DOM selector operations.", "Dynamic flow and unsupported selector APIs remain unproven."),
  effect("style-contract-read-attributes", "STYLE-010", "ui-dom-contracts", "DOM attribute contract reads", "Cross-owner reads of declared data attributes require consumer permission.", "attribute-read", "Recognized selectors and static DOM attribute reads matched to declared contracts.", "Undeclared and ambiguous identities do not establish this contract."),
  effect("style-contract-read-custom-properties", "STYLE-011", "ui-dom-contracts", "Custom property contract reads", "Cross-owner reads of declared custom properties require consumer permission.", "custom-property-read", "Recognized CSS and DOM API reads matched to declared token contracts.", "Dynamic names and ambiguous owners remain unproven."),
  effect("style-contract-read-containers", "STYLE-012", "ui-dom-contracts", "Named container contract reads", "Cross-owner queries of declared named containers require consumer permission.", "container-read", "Recognized named @container queries matched to declared contracts.", "Unnamed, dynamic, and ambiguous container names remain unproven."),
  effect("style-contract-write-attributes", "STYLE-013", "ui-dom-contracts", "DOM attribute contract writes", "Cross-owner writes to declared data attributes require writer permission.", "attribute-write", "Recognized JSX, DOM method, and dataset writes matched to declared contracts.", "Dynamic names and unrecognized mutation APIs remain unproven."),
  effect("style-contract-write-custom-properties", "STYLE-014", "ui-dom-contracts", "Custom property contract writes", "Cross-owner custom property declarations and mutations require writer permission.", "custom-property-write", "Recognized CSS declarations and DOM custom-property writes matched to declared contracts.", "Dynamic property names and runtime style objects remain unproven."),
  effect("style-contract-write-containers", "STYLE-015", "ui-dom-contracts", "Named container contract writes", "Cross-owner declarations of named containers require writer permission.", "container-write", "Recognized container-name and container shorthand declarations matched to declared contracts.", "Dynamic declarations and ambiguous contract names remain unproven."),
  effect("style-unused-private-exports", "STYLE-016", "ui-style-integrity", "Unused private CSS Module exports", "Each private CSS Module export has a statically observed consumer in the complete importer scope.", "css-module-export-use", "Complete importer graph and recognized export reads/compositions.", "Public package consumers and incomplete graphs prevent a no-use conclusion."),
  effect("style-cascade-conflicts", "STYLE-017", "ui-style-integrity", "CSS cascade conflict observation", "Recognized classes on one native element do not compete in the supported cascade subset.", "css-cascade-conflict", "Same-element class provenance and comparable longhand declarations across modules.", "Complex selectors, unknown conditions, priorities, and custom forwarding remain unproven."),
  effect("presentation-signals", "BOUNDARY-074", "ui-presentation-policy", "Presentation signal ownership", "Raw presentation signal reads belong to allowed owner locations.", "presentation-signal-read", "Configured global, imported signal, and recognized wrapper accesses with resolved owner paths.", "Dynamic wrappers and unrecognized APIs remain unproven.", "ui", "ui-ownership"),
  effect("host-preference-keys", "BOUNDARY-075", "ui-host-preferences", "Host preference key ownership", "Reserved preference keys are selected only in allowed owner locations.", "host-preference-key-selection", "Static reserved key origins that reach a configured storage or component sink.", "Dynamic values and unrelated string occurrences remain unproven.", "ui", "ui-ownership"),
  effect("typed-switch-exhaustiveness", "TYPESCRIPT-008", "typed-switch-exhaustiveness", "Typed switch exhaustiveness", "Selected TypeScript owners handle each member of finite unions in switches.", "typed-switch", "A type-aware provider resolves the discriminant to a finite union and checks every member.", "Missing, ambiguous, or failed type projects do not prove exhaustiveness.", "core", "core-boundaries", sourceRoles),
]);

export const uiPresentationPolicyEffectsById = new Map(uiPresentationPolicyEffects.map((entry) => [entry.id, entry]));
