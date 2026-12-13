import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import type {
  PolicyEffectEvaluation, PolicyEffectInstance, PolicyModelBoundary, PolicyEffectContext,
  PolicyEffectProjectionSupport, ReferenceArchitecture,
} from "#src/features/architecture/domain/model.types.js";
import { resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";
import { isPresentationModel, modelPlacementTarget } from "#src/features/architecture/domain/ui-model-contract.js";

type Effect = Pick<PolicyEffectInstance, "definitionId" | "owner" | "applicability" | "parameters" | "unresolvedInputs">;
type ModelFact = "inputMutation" | "externalEffect" | "runtimeDependency" | "formatterMapperDependency";
interface Input {
  reference: { nodes: readonly PolicyModelBoundary[] };
  node: PolicyModelBoundary;
  path: string;
  facts: Partial<Record<ModelFact, boolean>> & {
    recognizedHook?: boolean;
    api?: string;
    functionKind?: string;
    retainsOwnStore?: boolean;
    dependencyKind?: string;
  };
}

const within = (path: string | undefined, boundary?: PolicyModelBoundary) => Boolean(boundary && (path === boundary.path || path?.startsWith(`${boundary.path}/`)));
const condition = (id: string, description: string) => ({ id, description });
const result = (permission: PolicyEffectEvaluation["permission"], reason: string, conditions: PolicyEffectEvaluation["conditions"] = [], presence: PolicyEffectEvaluation["presence"] = "out-of-scope"): PolicyEffectEvaluation => ({ permission, presence, conditions, reason });

/** Adapter convenience; interpretation remains in evaluateUiPolicyEffect. */
export function resolveUiPolicyEffect(reference: ReferenceArchitecture | null, definitionId: string): PolicyEffectInstance | null {
  if (!reference) return null;
  return resolvePolicyEffectMetadata(architectureDecisionCatalog, [reference]).effects
    .find((effect) => effect.definitionId === definitionId) ?? null;
}

function hookPlacement(effect: Effect, { reference, node, path, facts }: Input) {
  if (["binding", "runtime"].includes(node.statePolicy?.responsibility ?? "")) {
    return result("out-of-scope", "State bindings and runtimes retain their specialized responsibilities.");
  }
  if (facts.recognizedHook === false) return result("out-of-scope", "No recognized presentation hook declaration was supplied.");
  const placement = effect.parameters.placement;
  if (placement !== "directory") return result("unknown", "The effective hook placement is unavailable.");
  const hooks = reference.nodes.find((entry) => entry.owner === effect.owner && entry.uiRole === "hooks");
  const allowed = Boolean(hooks && node.nodeId === hooks.nodeId && within(path, hooks) && !isPresentationModel(node));
  const conditions = [condition("recognized-hook", "Applies to a hook declaration recognized by the adapter.")];
  return result(allowed ? facts.recognizedHook ? "allowed" : "conditional" : "forbidden",
    allowed ? "Recognized presentation hooks use the selected hook boundary."
      : "Place recognized presentation hooks in the selected hook boundary.", conditions);
}

function localState(effect: Effect, { reference, node, path, facts }: Input) {
  const responsibility = node.statePolicy?.responsibility;
  const engine = node.statePolicy?.engine;
  if (isPresentationModel(node) || responsibility && responsibility !== "runtime" ||
      responsibility === "runtime" && ["react", "zustand"].includes(engine ?? "")) {
    return result("out-of-scope", "Definitions, bindings, selectors and specialized React or Zustand runtimes use their own controls.");
  }
  if (facts.api !== undefined && !["useState", "useReducer"].includes(facts.api)) {
    return result("out-of-scope", "This effect analyzes recognized React useState and useReducer calls.");
  }
  const recognition = condition("react-api-provenance", "Applies only to recognized React useState/useReducer calls and supported aliases or static re-exports.");
  const components = reference.nodes.find((entry) => entry.owner === effect.owner && entry.uiRole === "components");
  const hooks = reference.nodes.find((entry) => entry.owner === effect.owner && entry.uiRole === "hooks");
  const inComponents = within(path, components);
  const inHooks = within(path, hooks);
  const conditions = [recognition, condition("component-or-hook-function", "Requires a recognized component or presentation hook in its assigned UI boundary.")];
  if (!inComponents && !inHooks) return result("forbidden", "Place local React state in a component or hook function inside its assigned UI boundary.", conditions);
  if (facts.functionKind === undefined || facts.api === undefined) return result("conditional", "The local-state permission depends on recognized API provenance and function kind.", conditions);
  const allowed = inComponents && facts.functionKind === "component" || inHooks && facts.functionKind === "hook";
  return result(allowed ? "allowed" : "forbidden", allowed ? "The recognized local-state call belongs to its assigned component or hook boundary."
    : "The recognized function kind does not match this component or hook boundary.", conditions);
}

function presentationHookLocalState(_effect: Effect, { node, facts }: Input) {
  if (isPresentationModel(node) || node.statePolicy) return result("out-of-scope", "This requirement applies to ordinary UI functions, not state-owned roles.");
  if (facts.api !== undefined && !["useState", "useReducer"].includes(facts.api)) return result("out-of-scope", "Only recognized React useState and useReducer calls are assessed.");
  const conditions = [condition("react-api-provenance", "Applies only to recognized React useState/useReducer calls and supported aliases or static re-exports."),
    condition("presentation-hook-function", "Requires a recognized hook function, independent of its file placement.")];
  if (facts.api === undefined || facts.functionKind === undefined) return result("conditional", "Confirm React API provenance and the enclosing function kind.", conditions);
  if (facts.functionKind !== "hook") return result("out-of-scope", "The enclosing function is not a recognized presentation hook.", conditions);
  return result("forbidden", "Move local React state into the owning component.", conditions);
}

function zustandRuntimeState(_effect: Effect, { node, facts }: Input) {
  if (node.statePolicy?.responsibility !== "runtime" || node.statePolicy.engine !== "zustand") return result("out-of-scope", "This requirement applies only to a Zustand runtime owned by the resolved state contract.");
  const conditions = [condition("zustand-runtime-retention", "The runtime must retain its own store without using a React state setter.")];
  if (facts.api !== undefined && facts.api !== "useState") return result("forbidden", "Use useState only to retain the runtime's own Zustand store.", conditions);
  if (facts.api === undefined || facts.functionKind === undefined || facts.retainsOwnStore === undefined) return result("conditional", "The runtime store target, function role and setter usage must be recognized.", conditions);
  const allowed = facts.functionKind === "component" && facts.retainsOwnStore === true;
  return result(allowed ? "allowed" : "forbidden", allowed ? "The runtime lazily retains its own Zustand store without a setter."
    : "Retain only this runtime's own store and do not use the React setter for state transitions.", conditions);
}

function modelRequirement(_effect: Effect, { node, facts }: Input, kind: ModelFact) {
  if (!isPresentationModel(node)) return result("out-of-scope", "Only recognized presentation models, mappers and formatters use this requirement.");
  if (kind === "formatterMapperDependency" && node.uiRole !== "formatter") {
    return result("out-of-scope", "Only recognized formatter responsibilities may depend on mapper modules.");
  }
  const requirements = {
    inputMutation: {
      fact: "inputMutation",
      subject: "mutate their inputs",
      evidence: "Recognizes writes through input parameters and immutable aliases; arbitrary helper behavior needs review.",
    },
    externalEffect: {
      fact: "externalEffect",
      subject: "perform recognized external effects",
      evidence: "Recognizes supported direct effects; behavior hidden inside arbitrary helpers needs review.",
    },
    runtimeDependency: {
      fact: "runtimeDependency",
      subject: "depend on React, state, UI consumers or application operations",
      evidence: "Requires recognized runtime import or re-export evidence; type-only imports remain independent.",
    },
    formatterMapperDependency: {
      fact: "formatterMapperDependency",
      subject: "depend on mappers",
      evidence: "Requires a resolved value dependency from a formatter to a mapper.",
    },
  }[kind];
  if (kind === "runtimeDependency" && facts.dependencyKind === "type" ||
      facts[requirements.fact as ModelFact] === false) {
    return result("allowed", "This operation does not violate the selected presentation requirement; other import policies still apply.");
  }
  const conditions = [condition(kind, requirements.evidence)];
  const violated = facts[requirements.fact as ModelFact] === true ||
    kind === "runtimeDependency" && facts.runtimeDependency === true;
  return result(violated ? "forbidden" : "conditional",
    `Presentation models, mappers and formatters must not ${requirements.subject}.`, conditions);
}

const modelInputPurity = (effect: Effect, input: Input) => modelRequirement(effect, input, "inputMutation");
const modelEffectPurity = (effect: Effect, input: Input) => modelRequirement(effect, input, "externalEffect");
const modelRuntimeBoundary = (effect: Effect, input: Input) => modelRequirement(effect, input, "runtimeDependency");
const formatterMapperBoundary = (effect: Effect, input: Input) => modelRequirement(effect, input, "formatterMapperDependency");

function modelPlacement(effect: Effect, { reference, node, path }: Input) {
  if (!isPresentationModel(node)) return result("out-of-scope", "Only recognized presentation model roles use this placement contract.");
  const target = modelPlacementTarget(reference, effect.parameters, node);
  if (!target) return result("unknown", "The selected presentation model boundary is unavailable.");
  const inside = path === target || path.startsWith(`${target}/`);
  const child = path.slice(target.length + 1).split("/")[0];
  const separatedChild = ["mappers", "formatters"].includes(child);
  const allowed = inside && !separatedChild;
  return result(allowed ? "allowed" : "forbidden", `Place ${node.uiRole} code in ${target}/, keeping separately selected mapper and formatter boundaries independent.`);
}

function structure(effect: Effect, { reference, node, path }: Input) {
  const uiRole = effect.definitionId === "ui-model-structure" ? "model"
    : effect.parameters.placement === "colocated" ? "components" : "hooks";
  const target = path === node.path && reference.nodes.some((entry) => entry.owner === effect.owner && entry.path === node.path && (effect.definitionId === "ui-model-structure" ? isPresentationModel(entry) : entry.uiRole === uiRole));
  if (!target) return result("out-of-scope", "This node is outside the selected structural target.");
  const presence = (node.presence === "optional" || node.presence === "required") ? node.presence : "unknown";
  return result("out-of-scope", "Structural presence comes from the resolved node; selecting a layout does not require optional starter code.",
    [condition("node-presence", "Uses the existing resolved presence contract, independently of seed visibility.")], presence);
}

const evaluators: Record<string, (effect: Effect, input: Input) => PolicyEffectEvaluation> = Object.freeze({
  "ui-hook-placement": hookPlacement,
  "ui-local-state": localState,
  "ui-hook-local-state": presentationHookLocalState,
  "ui-zustand-runtime-state": zustandRuntimeState,
  "ui-model-input-purity": modelInputPurity,
  "ui-model-effect-purity": modelEffectPurity,
  "ui-model-runtime-boundary": modelRuntimeBoundary,
  "ui-formatter-mapper-boundary": formatterMapperBoundary,
  "ui-model-placement": modelPlacement,
  "ui-hook-structure": structure,
  "ui-model-structure": structure,
});

/** Support is derived from the same dispatch table that evaluates the contract. */
export function getUiPolicyEffectProjection(definitionId: string): PolicyEffectProjectionSupport {
  return Object.hasOwn(evaluators, definitionId)
    ? { support: "spatial", reason: "The shared UI responsibility evaluator resolves this effect; recognition conditions and execution remain separate." }
    : { support: "unsupported", reason: "This policy effect does not have a shared spatial evaluator." };
}

/** Expose known source context without inventing facts about imported targets. */
export function getUiPolicyEffectContext(effect: Effect, node: PolicyModelBoundary | null): PolicyEffectContext {
  const evaluator = Object.hasOwn(evaluators, effect?.definitionId) ? evaluators[effect.definitionId] : null;
  return {
    boundary: node ? structuredClone(node) : null,
    inputs: (effect?.unresolvedInputs ?? []).map((input) => {
      const binding = structuredClone(input);
      if (node && input.source === "role") {
        return { ...binding, status: "resolved", value: structuredClone(node[input.field] ?? null), origins: [] };
      }
      if (node && input.source === "state-contract" && [hookPlacement, localState, zustandRuntimeState].includes(evaluator!)) {
        const runtimeEngine = evaluator === zustandRuntimeState && node.statePolicy?.responsibility === "runtime" &&
          node.statePolicy.engine === "zustand";
        const engineDecision = runtimeEngine ? architectureDecisionCatalog.modules[node.statePolicy.module]?.state?.engineDecision : null;
        const origins = engineDecision ? node.provenance?.filter((origin) => origin.kind === "decision" && origin.id === engineDecision) ?? [] : [];
        return { ...binding, status: "resolved", value: structuredClone(node.statePolicy ?? null), origins: structuredClone(origins) };
      }
      return { ...binding, status: "context-required" };
    }),
  };
}

/**
 * Pure shared interpretation of the UI pilot. Facts are recognized by adapters;
 * omitting them yields spatial conditions rather than invented AST evidence.

 */
export function evaluateUiPolicyEffect(
  effect: Effect | null,
  { reference, node, path = node?.path, facts = {} }: Partial<Omit<Input, "node">> & { node?: PolicyModelBoundary | null } = {},
): PolicyEffectEvaluation {
  if (!effect) return result("unknown", "The effective policy contract is unavailable.");
  if (effect.applicability === "out-of-scope") return result("out-of-scope", "This policy contract is inactive for its owner.");
  if (!node || !reference?.nodes) return result("unknown", "A resolved place and architecture boundaries are required.");
  if (node.owner !== effect.owner) return result("out-of-scope", "This place belongs to another policy owner.");
  const ui = reference.nodes.find((entry) => entry.owner === effect.owner && entry.nodeId === "feature.ui");
  if (!ui || !within(path, ui)) return result("out-of-scope", "This effect applies only within its feature UI boundary.");
  if (effect.applicability === "unknown") return result("unknown", "The effective policy contract is unavailable.");
  const input = { reference, node, path: path!, facts };
  if (Object.hasOwn(evaluators, effect.definitionId)) return evaluators[effect.definitionId](effect, input);
  return result("unsupported", "This policy effect does not have a shared spatial evaluator.");
}
