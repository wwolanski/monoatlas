import { packageIntegrationInputs, workflowIntegrationInputs } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { decisionParameters } from "#src/features/rules/domain/registry/parameter-schemas.js";

const commonInputs = [
  { path: "architecture", role: "architecture-profile", description: "Resolves the owner, module, role and selected state decisions used to scope this requirement." },
  { path: "paths.source", role: "analysis-scope", description: "Limits checks to recognized production source files." },
  { path: "paths.features", role: "ownership-scope", description: "Resolves feature ownership for the actual state target and consumer." },
  { path: "recognized imports, APIs and actual dependency targets", role: "checker-facts", description: "Unknown wrappers, unresolved targets and arbitrary helper semantics remain unresolved." },
];
const decisionPaths: Record<string, string[]> = {
  "BOUNDARY-026": ["architecture.decisions.global-state-engine"],
  "STATE-001": ["architecture.features.<feature>.decisions.state-engine", "architecture.features.<feature>.decisions.ui-state-engine", "architecture.features.<feature>.decisions.workflow-engine", "architecture.decisions.global-state-engine"],
  "STATE-002": ["architecture.features.<feature>.decisions.state-engine", "architecture.features.<feature>.decisions.ui-state-engine", "architecture.decisions.global-state-engine"],
  "STATE-003": ["architecture.features.<feature>.decisions.state-engine", "architecture.features.<feature>.decisions.workflow-engine", "architecture.decisions.global-state-engine"],
  "STATE-004": ["architecture.features.<feature>.decisions.state-binding", "architecture.features.<feature>.decisions.ui-state-binding", "architecture.decisions.global-state-binding"],
  "STATE-005": ["architecture.features.<feature>.decisions.state-engine", "architecture.features.<feature>.decisions.ui-state-engine", "architecture.features.<feature>.decisions.workflow-engine", "architecture.decisions.global-state-engine"],
  "BOUNDARY-027": ["architecture.features.<feature>.decisions.state-engine", "architecture.features.<feature>.decisions.ui-state-engine", "architecture.decisions.global-state-engine"],
  "BOUNDARY-028": ["architecture.features.<feature>.decisions.state-engine", "architecture.features.<feature>.decisions.ui-state-engine", "architecture.features.<feature>.decisions.workflow-engine", "architecture.decisions.global-state-engine"],
  "BOUNDARY-029": ["architecture.features.<feature>.decisions.state-engine", "architecture.features.<feature>.decisions.ui-state-engine", "architecture.features.<feature>.decisions.workflow-engine", "architecture.decisions.global-state-engine"],
  "BOUNDARY-030": ["architecture.features.<feature>.decisions.state-engine", "architecture.features.<feature>.decisions.ui-state-engine", "architecture.decisions.global-state-engine"],
  "STATE-006": ["architecture.features.<feature>.decisions.state-binding", "architecture.features.<feature>.decisions.ui-state-binding", "architecture.decisions.global-state-binding"],
  "BOUNDARY-032": ["architecture.features.<feature>.decisions.state-binding", "architecture.features.<feature>.decisions.ui-state-binding", "architecture.decisions.global-state-binding"],
  "STATE-007": ["architecture.features.<feature>.decisions.state-binding", "architecture.features.<feature>.decisions.ui-state-binding", "architecture.decisions.global-state-binding"],
  "STATE-008": ["architecture.features.<feature>.decisions.state-binding", "architecture.features.<feature>.decisions.ui-state-binding", "architecture.decisions.global-state-binding"],
  "STATE-009": ["architecture.features.<feature>.decisions.state-access", "architecture.features.<feature>.decisions.ui-state-access", "architecture.decisions.global-state-access"],
  "STATE-010": ["architecture.features.<feature>.decisions.state-selectors", "architecture.features.<feature>.decisions.ui-state-selectors", "architecture.decisions.global-state-selectors"],
  "STATE-022": ["architecture.features.<feature>.decisions.state-selectors", "architecture.features.<feature>.decisions.ui-state-selectors", "architecture.decisions.global-state-selectors", "architecture.features.<feature>.decisions.state-binding", "architecture.features.<feature>.decisions.ui-state-binding", "architecture.decisions.global-state-binding"],
  "STATE-011": ["architecture.features.<feature>.decisions.ui-local-state"],
  "STATE-012": ["architecture.features.<feature>.decisions.ui-local-state"],
  "STATE-013": ["architecture.features.<feature>.decisions.ui-state-engine"],
};

type Requirement = [
  code: string, subject: string, summary: string, reason: string, fix: string,
  executor: string, effects: string[], parameterNames: string[],
];
const requirements: Requirement[] = [
  ["BOUNDARY-026", "dependency-edge", "Global state definitions must remain independent of feature, UI, infrastructure and application wiring.", "A repository-wide state definition must be reusable without depending on a particular consumer or runtime composition.", "Move the dependency to the owning runtime or composition layer; keep global definitions in their declared state boundary.", "boundary-026", ["global-state-engine"], ["engine"]],
  ["STATE-001", "state-operation", "State definitions must use the API of their selected engine.", "Definition APIs belong to a specific state engine and cannot safely be mixed with another engine's contract.", "Use the definition API supplied by the selected engine for this state owner.", "state-001", ["client-state-engine", "ui-state-engine", "workflow-state-engine", "global-state-engine"], ["engine"]],
  ["STATE-002", "state-operation", "Bindings must use subscriptions supported by their selected engine.", "A binding must subscribe through an API that matches the actual owner's selected engine.", "Use the subscription API supported by this owner's selected engine.", "state-002", ["client-state-engine", "ui-state-engine", "global-state-engine"], ["engine"]],
  ["STATE-003", "state-operation", "State and workflow definitions and actions must not use UI subscription APIs.", "UI subscriptions belong to consumers; state and workflow definitions and actions must remain independent of rendering.", "Move the subscription to the owning UI binding and keep state definitions, workflow definitions and actions free of UI subscription APIs.", "state-003", ["client-state-engine", "workflow-state-engine", "global-state-engine"], ["engine"]],
  ["STATE-004", "state-operation", "A state binding must not create a store or state machine.", "Bindings connect consumers to an existing definition; creation belongs to the definition boundary.", "Create the store or machine in its declared state definition and import it into the binding.", "state-004", ["client-state-engine", "ui-state-engine", "global-state-engine"], ["engine"]],
  ["STATE-005", "state-operation", "State instance creation and lifecycle must belong to the assigned runtime or composition.", "The selected runtime owns instance retention and lifecycle; consumers must not create competing instances.", "Create and retain the instance in its assigned runtime, or mount its lifecycle from composition.", "state-005", ["client-state-engine", "ui-state-engine", "workflow-state-engine", "global-state-engine"], ["engine"]],
  ["BOUNDARY-027", "dependency-edge", "State definitions, actions and bindings must not depend on remote cache.", "Remote cache is an infrastructure concern and must not become a state definition or consumer dependency.", "Access remote cache through application operations or infrastructure adapters, outside state definitions, actions and bindings.", "boundary-027", ["client-state-engine", "ui-state-engine", "global-state-engine"], ["engine"]],
  ["BOUNDARY-028", "dependency-edge", "A state runtime must not depend on another owner's or module's state.", "Each runtime manages one resolved state owner; cross-owner runtime coupling makes lifecycle and ownership ambiguous.", "Keep the runtime dependency within this owner's state module and compose other owners at their shared boundary.", "boundary-028", ["client-state-engine", "ui-state-engine", "workflow-state-engine", "global-state-engine"], ["engine"]],
  ["BOUNDARY-029", "dependency-edge", "A local state runtime must depend only on its own store, actions or runtime.", "The runtime lifecycle must be built from the state resources assigned to that same owner.", "Import this owner's store, actions or runtime and move unrelated dependencies to composition.", "boundary-029", ["client-state-engine", "ui-state-engine", "workflow-state-engine", "global-state-engine"], ["engine"]],
  ["BOUNDARY-030", "dependency-edge", "A state runtime may use only the permitted external React APIs.", "The runtime contract limits which external React APIs may participate in state lifecycle management.", "Use only the React APIs allowed by this runtime contract; move other work to its owning layer.", "boundary-030", ["client-state-engine", "ui-state-engine", "global-state-engine"], ["engine"]],
  ["STATE-006", "dependency-edge", "A state binding must use state owned by the same owner and module.", "A binding is scoped to one actual state owner; a similarly named or nearby store does not satisfy that ownership.", "Import the definition belonging to this binding's resolved owner and module.", "state-006", ["client-state-binding", "ui-state-binding", "global-state-binding"], ["engine", "mode"]],
  ["BOUNDARY-032", "dependency-edge", "State definitions, actions and workflows must not depend on UI bindings.", "UI bindings are consumers of state and must not become dependencies of definitions or workflows.", "Move UI subscription logic into the binding and keep definitions, actions and workflows independent of it.", "boundary-032", ["client-state-binding", "ui-state-binding", "global-state-binding"], ["engine", "mode"]],
  ["STATE-007", "dependency-edge", "UI consumers must access state definitions through the selected binding.", "The binding is the configured access boundary between UI consumers and state definitions.", "Import and use the selected binding for this state owner.", "state-007", ["client-state-binding", "ui-state-binding", "global-state-binding"], ["engine", "mode"]],
  ["STATE-008", "dependency-edge", "Consumers must access a state runtime through its permitted boundary.", "Runtime internals own instance and lifecycle details that consumers must not bypass.", "Use the owner’s declared runtime access boundary, or move lifecycle work to composition.", "state-008", ["client-state-binding", "ui-state-binding", "global-state-binding"], ["engine", "mode"]],
  ["STATE-009", "api-call", "Consumers must not call raw store write APIs.", "Direct writes couple consumers to store internals and bypass the owning state operations.", "Invoke a named action from the actual store owner.", "state-009", ["client-state-writes", "ui-state-writes", "global-state-writes"], ["engine", "mode", "binding"]],
  ["STATE-010", "api-call", "A separated Zustand binding must pass its own owner's selector to useStore.", "A selector from another owner or a missing selector does not establish the selected store's read boundary.", "Pass a named selector from the actual store owner's selector directory to useStore. Action-only and type-only bindings do not need a selector import.", "state-010", ["client-state-selector-binding", "ui-state-selector-binding", "global-state-selector-binding"], ["engine", "placement"]],
  ["STATE-022", "api-call", "A direct Zustand consumer must use its store owner's separated selector.", "A direct subscription must follow the actual store owner's declared selector boundary.", "Pass a named selector from the actual store owner's selector directory to the subscription.", "state-022", ["client-state-selector-direct", "ui-state-selector-direct", "global-state-selector-direct"], ["engine", "placement", "binding"]],
  ["STATE-011", "state-operation", "React local state must belong to a recognized component or hook in its assigned UI boundary.", "Local state has a UI lifecycle and must live in the role and feature boundary assigned to own it.", "Move the recognized state call into a component or hook in its assigned UI boundary.", "state-011", ["ui-local-state"], ["hooks", "model"]],
  ["STATE-012", "state-operation", "Presentation hooks must not own local React state.", "Presentation hooks keep reusable view logic separate from component interaction state.", "Move the local state into its owning component.", "state-012", ["ui-hook-local-state"], ["hooks", "model", "mode"]],
  ["STATE-013", "state-operation", "A Zustand runtime may use useState only to lazily retain its own store and must not use a React setter.", "The runtime needs one stable store instance; React state updates are not part of Zustand store retention.", "Initialize the runtime's own store lazily with useState and do not use its setter for state transitions.", "state-013", ["ui-zustand-runtime-state"], ["engine"]],
];

const executorFile = (code: string) => code.startsWith("BOUNDARY-") || ["STATE-001", "STATE-002", "STATE-003", "STATE-004", "STATE-005"].includes(code)
  ? "state-engine.js"
  : ["STATE-011", "STATE-012", "STATE-013"].includes(code) ? "ui-local-state.js" : "state-access.js";
const messageIds: Partial<Record<string, string>> = {
  "STATE-006": "owner", "BOUNDARY-032": "reverse", "STATE-007": "binding",
  "STATE-008": "runtime", "STATE-009": "write", "STATE-010": "selector", "STATE-022": "directSelector",
};

const definitions = Object.fromEntries<RuleDefinition>(requirements.map(([code, subject, summary, reason, fix, executor, effects, parameterNames]) => [code,
  defineMessage({
    code,
    parametersSchema: decisionParameters(...parameterNames),
    subject,
    summary,
    reason,
    fix,
    configuration: {
      architecture: { status: "declared", effects, reason: "This requirement applies only to the resolved owner, role, operation and activation conditions declared by its architecture effect." },
      inputs: [...commonInputs,
        ...(code === "BOUNDARY-026" ? [] : ["STATE-001", "STATE-005", "BOUNDARY-027", "BOUNDARY-028", "BOUNDARY-032"].includes(code)
          ? workflowIntegrationInputs : packageIntegrationInputs),
        ...(decisionPaths[code] ?? []).map((path) => ({
        path,
        role: "activation-context",
        description: `Provides the selected state contract relevant to ${code}; it does not change the requirement's fixed meaning.`,
      }))],
    },
    capability: `architecture.state.${code.toLowerCase()}`,
    certainty: ["STATE-011", "STATE-012", "STATE-013"].includes(code) ? "static-approximation" : "deterministic",
    tags: ["architecture", code.startsWith("BOUNDARY") ? "state-boundary" : "state"],
    executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: `local/${executor}`, ...(messageIds[code] ? { messageIds: [messageIds[code]] } : {}), file: `src/features/analysis/infrastructure/eslint/rules/architecture/${executorFile(code)}` }],
  }),
]));

export const stateRequirementMessages = Object.freeze(definitions);

export const stateAccessRules = Object.freeze({
  owner: stateRequirementMessages["STATE-006"],
  reverse: stateRequirementMessages["BOUNDARY-032"],
  binding: stateRequirementMessages["STATE-007"],
  runtime: stateRequirementMessages["STATE-008"],
  write: stateRequirementMessages["STATE-009"],
  selector: stateRequirementMessages["STATE-010"],
  directSelector: stateRequirementMessages["STATE-022"],
});
