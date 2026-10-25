import { isPresentationModel, modelPlacementTarget } from "#src/domain/architecture/ui-model-contract.js";
import { architectureDecisionCatalog } from "#src/domain/architecture/decisions.js";
import { resolvePolicyEffectMetadata } from "#src/domain/architecture/policy-effect-metadata.js";

const within = (path, boundary) => Boolean(boundary && (path === boundary.path || path?.startsWith(`${boundary.path}/`)));
const condition = (id, description) => ({ id, description });
const result = (permission, reason, conditions = [], presence = "out-of-scope") => ({ permission, presence, conditions, reason });

/** Adapter convenience; interpretation remains in evaluateUiPolicyEffect. */
export function resolveUiPolicyEffect(reference, definitionId) {
  if (!reference) return null;
  return resolvePolicyEffectMetadata(architectureDecisionCatalog, [reference]).effects
    .find((effect) => effect.definitionId === definitionId) ?? null;
}

function hookPlacement(effect, { reference, node, path, facts }) {
  if (["binding", "runtime"].includes(node.statePolicy?.responsibility)) {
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

function localState(effect, { reference, node, path, facts }) {
  const responsibility = node.statePolicy?.responsibility;
  if (isPresentationModel(node) || responsibility && responsibility !== "runtime") {
    return result("out-of-scope", "Models, bindings, definitions and selectors retain their independent controls.");
  }
  if (facts.api !== undefined && !["useState", "useReducer"].includes(facts.api)) {
    return result("out-of-scope", "This effect analyzes recognized React useState and useReducer calls.");
  }
  const mode = effect.parameters.mode;
  if (!["components", "components-and-hooks"].includes(mode)) return result("unknown", "The effective local-state policy is unavailable.");
  const recognition = condition("react-api-provenance", "Applies only to recognized React useState/useReducer calls and supported aliases or static re-exports.");
  if (responsibility === "runtime" && node.statePolicy.engine === "react") {
    return result(facts.api ? "allowed" : "conditional", "The owning React state runtime may implement its shared state with React state APIs.", [recognition]);
  }
  if (responsibility === "runtime" && node.statePolicy.engine === "zustand") {
    const conditions = [recognition, condition("owned-zustand-store-retention", "Only useState in a recognized component retaining a lazily initialized store from its own store boundary, without a React setter, is allowed.")];
    const unknown = facts.api === undefined || facts.functionKind === undefined || facts.retainsOwnStore === undefined;
    const forbidden = facts.api !== undefined && facts.api !== "useState" ||
      facts.functionKind !== undefined && facts.functionKind !== "component" || facts.retainsOwnStore === false;
    return result(forbidden ? "forbidden" : unknown ? "conditional" : "allowed",
      "The Zustand runtime has a specialized exception for retaining its own lazily created store.", conditions);
  }
  const components = reference.nodes.find((entry) => entry.owner === effect.owner && entry.uiRole === "components");
  const hooks = reference.nodes.find((entry) => entry.owner === effect.owner && entry.uiRole === "hooks");
  const hooksAllowed = mode === "components-and-hooks";
  const hookBoundary = hooks;
  const inComponents = within(path, components);
  const inHooks = hooksAllowed && within(path, hookBoundary);
  const conditions = [recognition, condition(hooksAllowed ? "component-or-presentation-hook-function" : "component-function",
    hooksAllowed ? "Requires a recognized component in the component boundary or a presentation hook in the selected hook boundary."
      : "Requires a recognized component in the component boundary; a hook in that directory remains a hook.")];
  if (hooksAllowed) conditions.push(condition("selected-hook-boundary", `Presentation hooks follow the selected ${effect.parameters.hooks} hook placement; state-owned children keep independent controls.`));
  if (!inComponents && !inHooks) return result("forbidden", "This place is outside the selected component and presentation-hook local-state boundaries.", conditions);
  if (facts.functionKind === undefined || facts.api === undefined) return result("conditional", "The local-state permission depends on recognized API provenance and function kind.", conditions);
  const allowed = inComponents && facts.functionKind === "component" || inHooks && facts.functionKind === "hook";
  return result(allowed ? "allowed" : "forbidden", allowed ? "The recognized local-state call follows its selected UI responsibility."
    : "The recognized function kind does not satisfy the selected local-state responsibility.", conditions);
}

function modelPurity(_effect, { node, facts }) {
  if (!isPresentationModel(node)) return result("out-of-scope", "Only recognized presentation models, mappers and formatters use this contract.");
  if (facts.inputMutation || facts.externalEffect) return result("forbidden", "Presentation transformations must not mutate their inputs or invoke recognized external effects.");
  if (facts.dependencyKind === "type" || facts.runtimeDependency === false) {
    return result("allowed", "This dependency does not violate the presentation runtime boundary; layer import policies still apply.");
  }
  const conditions = [condition("runtime-value", "Requires recognized runtime import or re-export evidence; arbitrary helper purity needs review.")];
  return result(facts.runtimeDependency === true ? "forbidden" : "conditional",
    "Presentation models, mappers and formatters must remain independent of React, state, UI consumers and application operations.", conditions);
}

function modelPlacement(effect, { reference, node, path }) {
  if (!isPresentationModel(node)) return result("out-of-scope", "Only recognized presentation model roles use this placement contract.");
  const target = modelPlacementTarget(reference, effect.parameters, node);
  if (!target) return result("unknown", "The selected presentation model boundary is unavailable.");
  const inside = path === target || path.startsWith(`${target}/`);
  const child = path.slice(target.length + 1).split("/")[0];
  const separatedChild = ["mappers", "formatters"].includes(child);
  const allowed = inside && !separatedChild;
  return result(allowed ? "allowed" : "forbidden", `Place ${node.uiRole} code in ${target}/, keeping separately selected mapper and formatter boundaries independent.`);
}

function structure(effect, { reference, node, path }) {
  const uiRole = effect.definitionId === "ui-model-structure" ? "model"
    : effect.parameters.placement === "colocated" ? "components" : "hooks";
  const target = path === node.path && reference.nodes.some((entry) => entry.owner === effect.owner && entry.path === node.path && (effect.definitionId === "ui-model-structure" ? isPresentationModel(entry) : entry.uiRole === uiRole));
  if (!target) return result("out-of-scope", "This node is outside the selected structural target.");
  const presence = ["optional", "required"].includes(node.presence) ? node.presence : "unknown";
  return result("out-of-scope", "Structural presence comes from the resolved node; selecting a layout does not require optional starter code.",
    [condition("node-presence", "Uses the existing resolved presence contract, independently of seed visibility.")], presence);
}

const evaluators = Object.freeze({
  "ui-hook-placement": hookPlacement,
  "ui-local-state": localState,
  "ui-model-purity": modelPurity,
  "ui-model-placement": modelPlacement,
  "ui-hook-structure": structure,
  "ui-model-structure": structure,
});

/** Support is derived from the same dispatch table that evaluates the contract. */
export function getUiPolicyEffectProjection(definitionId) {
  return Object.hasOwn(evaluators, definitionId)
    ? { support: "spatial", reason: "The shared UI responsibility evaluator resolves this effect; recognition conditions and execution remain separate." }
    : { support: "unsupported", reason: "This policy effect does not have a shared spatial evaluator." };
}

/** Expose known source context without inventing facts about imported targets. */
export function getUiPolicyEffectContext(effect, node) {
  const evaluator = Object.hasOwn(evaluators, effect?.definitionId) ? evaluators[effect.definitionId] : null;
  return {
    boundary: node ? structuredClone(node) : null,
    inputs: (effect?.unresolvedInputs ?? []).map((input) => {
      const binding = structuredClone(input);
      if (node && input.source === "role") {
        return { ...binding, status: "resolved", value: structuredClone(node[input.field] ?? null), origins: [] };
      }
      if (node && input.source === "state-contract" && [hookPlacement, localState].includes(evaluator)) {
        const runtimeEngine = evaluator === localState && node.statePolicy?.responsibility === "runtime" &&
          ["react", "zustand"].includes(node.statePolicy.engine);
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
export function evaluateUiPolicyEffect(effect, { reference, node, path = node?.path, facts = {} } = {}) {
  if (!effect) return result("unknown", "The effective policy contract is unavailable.");
  if (effect.applicability === "out-of-scope") return result("out-of-scope", "This policy contract is inactive for its owner.");
  if (!node || !reference?.nodes) return result("unknown", "A resolved place and architecture boundaries are required.");
  if (node.owner !== effect.owner) return result("out-of-scope", "This place belongs to another policy owner.");
  const ui = reference.nodes.find((entry) => entry.owner === effect.owner && entry.nodeId === "feature.ui");
  if (!ui || !within(path, ui)) return result("out-of-scope", "This effect applies only within its feature UI boundary.");
  if (effect.applicability === "unknown") return result("unknown", "The effective policy contract is unavailable.");
  const input = { reference, node, path, facts };
  if (Object.hasOwn(evaluators, effect.definitionId)) return evaluators[effect.definitionId](effect, input);
  return result("unsupported", "This policy effect does not have a shared spatial evaluator.");
}
