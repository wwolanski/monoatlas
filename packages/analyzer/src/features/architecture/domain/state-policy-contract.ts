import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import type { PolicyEffectEvaluation, PolicyEffectInstance, PolicyModelBoundary, ArchitectureDecisionCatalog } from "#src/features/architecture/domain/model.types.js";
import { stateEngineApiConflicts, stateRuntimeConflicts, globalStateDependencyConflicts } from "#src/features/architecture/domain/state-engine-contract.js";
import type { StateDependency } from "#src/features/architecture/domain/state-engine-contract.types.js";
type Endpoint = PolicyModelBoundary | null | undefined;
type Effect = Pick<PolicyEffectInstance, "definitionId" | "module" | "owner" | "conditions" | "parameters" | "applicability">;
interface StateFacts {
  target?: Endpoint;
  api?: string | ArchitectureDecisionCatalog["stateApis"][number];
  dependencies?: readonly StateDependency[];
  ownSelector?: boolean;
  runtimeDependency?: boolean;
  inputMutation?: boolean;
  externalEffect?: boolean;
  hasSelector?: boolean;
  identity?: boolean;
  unstable?: boolean;
  destructured?: boolean;
}

const result = (permission: PolicyEffectEvaluation["permission"], reason: string, conditions: PolicyEffectEvaluation["conditions"] = []): PolicyEffectEvaluation => ({ permission, presence: "out-of-scope", reason, conditions });
const sameOwner = (source: Endpoint, target: Endpoint) => Boolean(source && target && source.owner === target.owner &&
  source.statePolicy?.module === target.statePolicy?.module);
const ownedDefinition = (source: PolicyModelBoundary, target: Endpoint) => sameOwner(source, target) && ["store", "action"].includes(source.statePolicy?.responsibility ?? "");
const condition = (id: string, description: string) => ({ id, description });

/** Interpret resolved endpoints; adapters recognize value dependencies and their actual targets. */
export function evaluateStateDependency(
  source: Endpoint, target: Endpoint, requirement?: "owner" | "reverse" | "runtime" | "binding",
): PolicyEffectEvaluation & { violation: string | null } {
  const policy = target?.statePolicy;
  const local = source?.statePolicy;
  if (!source || !policy) return { ...result("unknown", "The actual state dependency target and consumer are required."), violation: null };
  const ownerConflict = local?.responsibility === "binding" && !sameOwner(source, target);
  const reverseConflict = policy.responsibility === "binding" && ["store", "action", "workflow"].includes(local?.responsibility ?? "");
  const composition = source.role === "composition" || source.owner === "repository" && source.role === "entrypoint";
  let native = null;
  if (policy.responsibility === "runtime") {
    native = composition || policy.engine === "zustand" && policy.binding === "direct" && source.role === "ui" &&
      source.owner === target.owner && !["store", "action", "selector"].includes(local?.responsibility ?? "") ||
      ["binding", "runtime"].includes(local?.responsibility ?? "") && sameOwner(source, target);
  } else if (["store", "action"].includes(policy.responsibility) && policy.engine === "react") {
    native = composition || ["store", "action", "binding", "runtime"].includes(local?.responsibility ?? "") && sameOwner(source, target);
  }
  const runtimeConflict = native === false;
  const bindingConflict = !(local?.responsibility === "runtime" && ["react", "zustand"].includes(policy.engine) && sameOwner(source, target)) &&
    ["store", "action"].includes(policy.responsibility) && policy.binding === "hooks" && source.role === "ui" &&
    !ownedDefinition(source, target) && !(local?.responsibility === "binding" && sameOwner(source, target));
  const conflicts = { owner: ownerConflict, reverse: reverseConflict, runtime: runtimeConflict, binding: bindingConflict };
  const violation = requirement ? conflicts[requirement] ? requirement : null
    : Object.keys(conflicts).find((key) => conflicts[key as keyof typeof conflicts]) ?? null;
  return { ...result(violation ? "forbidden" : "allowed", violation
    ? "Consume state through the binding and runtime of its actual owner; keep definitions independent of UI consumption."
    : "This recognized dependency respects its actual state owner and binding."), violation };
}

export function evaluateStateWrite(source: Endpoint, target: Endpoint, api?: string | null): PolicyEffectEvaluation {
  const policy = target?.statePolicy;
  if (!source || !policy || !api) return result("unknown", "Resolve the consumer, actual store and write API before judging a write.");
  const store = policy.responsibility === "store" || policy.responsibility === "runtime";
  if (!store || !architectureDecisionCatalog.stateEngines[policy.engine]?.rawWrites.includes(api)) return result("out-of-scope", "This is not a recognized raw write to a store API.");
  if (policy.writes !== "actions") return result("out-of-scope", "The selected state contract permits direct writes; no raw-write prohibition is active for this target.");
  return result(!ownedDefinition(source, target) ? "forbidden" : "allowed",
    "Raw writes belong to the owning store or action boundary; consumers invoke named actions.");
}

export function evaluateStateSelector(node: Endpoint, facts: StateFacts = {}): PolicyEffectEvaluation {
  if (node?.statePolicy?.responsibility !== "selector") return result("out-of-scope", "Only declared separated selectors use this responsibility contract.");
  const conditions = [condition("recognized-selector-behavior", "The adapter recognizes state runtime dependencies, direct input mutation and known external effects; arbitrary helper semantics require review.")];
  const forbidden = facts.runtimeDependency || facts.inputMutation || facts.externalEffect;
  const known = ["runtimeDependency", "inputMutation", "externalEffect"].every((key) => facts[key as keyof StateFacts] !== undefined);
  return result(forbidden ? "forbidden" : known ? "allowed" : "conditional", "Separated selectors receive snapshots, return derived values and keep transitions and effects in their owning operations.", conditions);
}

export function evaluateStateSubscription(target: Endpoint, facts: StateFacts = {}): PolicyEffectEvaluation {
  const policy = target?.statePolicy;
  if (!policy) return result("unknown", "The actual store is unresolved; no subscription strategy is borrowed from another owner.");
  if (policy.engine !== "zustand" || !["selected", "atomic"].includes(policy.subscriptions ?? "")) return result("out-of-scope", "This target has no Zustand selected/atomic subscription contract.");
  const conditions = [condition("recognized-zustand-target", "Requires a recognized Zustand subscription and its actual store owner; unknown stores and arbitrary wrappers remain unresolved."),
    condition("selected-value", "Pass a selector for the consumed value; whole-store selections and unstabilized literal results are rejected.")];
  if (policy.subscriptions === "atomic") conditions.push(condition("atomic-value", "Destructured subscription results must be split into individual selected values; imported selector semantics require review."));
  const forbidden = facts.hasSelector === false || facts.identity === true || facts.unstable === true ||
    policy.subscriptions === "atomic" && facts.destructured === true && facts.hasSelector === true;
  const known = ["hasSelector", "identity", "unstable", "destructured"].every((key) => facts[key as keyof StateFacts] !== undefined);
  return result(forbidden ? "forbidden" : known ? "allowed" : "conditional", `The actual store uses ${policy.subscriptions} subscriptions.`, conditions);
}

export function evaluateStateSelectorUse(
  source: Endpoint, target: Endpoint,
  { separated, ownSelector, forwarded }: { separated?: boolean; ownSelector?: boolean; forwarded?: boolean } = {},
): PolicyEffectEvaluation {
  if (!source || !target?.statePolicy) return result("unknown", "Resolve the subscribed store before applying a selector layout.");
  const binding = source.statePolicy?.responsibility === "binding" && source.statePolicy.engine === "zustand";
  const consumer = !binding && forwarded && source.role === "ui" && target.statePolicy.engine === "zustand" && target.statePolicy.binding === "hooks";
  if ((!binding && !consumer) || !separated) {
    return result("out-of-scope", "Named selector consumption is checked in a Zustand binding or through a confirmed forwarding hook with a separated selector boundary.");
  }
  if (consumer ? source.owner !== target.owner : !sameOwner(source, target)) return result("out-of-scope", "The subscribed store belongs to another owner; its own selector layout applies independently.");
  return result(ownSelector === undefined ? "conditional" : ownSelector ? "allowed" : "forbidden",
    "Subscriptions in this binding use a named selector from the actual store owner's separated selector boundary.",
    [condition("owned-selector", "Resolve the actual subscription target and selector provenance; action-only and type-only bindings need no selector import.")]);
}

export function evaluateDirectStateSelectorUse(source: Endpoint, target: Endpoint, ownSelector?: boolean): PolicyEffectEvaluation {
  if (!source || !target?.statePolicy) return result("unknown", "Resolve the subscribed store before applying its selector layout.");
  const policy = target.statePolicy;
  if (!["ui", "composition"].includes(source.role) || ["store", "action", "selector", "binding", "runtime"].includes(source.statePolicy?.responsibility ?? "") ||
      policy.engine !== "zustand" || policy.binding !== "direct" || policy.selectors !== "directory" || policy.module !== "global-state" && source.owner !== target.owner ||
      source.statePolicy && source.statePolicy.module !== policy.module) {
    return result("out-of-scope", "This requirement applies to a direct UI consumer of its owner's Zustand store with separated selectors.");
  }
  return result(ownSelector === undefined ? "conditional" : ownSelector ? "allowed" : "forbidden",
    "A direct subscription uses a named selector from the actual store owner's selector directory.",
    [condition("owned-selector", "Resolve the actual subscription target and selector provenance.")]);
}

const families = ["binding", "writes", "selectors", "selector-binding", "selector-direct", "subscriptions", "atomic-subscriptions", "engine"];
export function hasStatePolicyEvaluator(id: string): boolean {
  return Object.keys(architectureDecisionCatalog.modules).some((module) => architectureDecisionCatalog.modules[module].state && families.some((family) => id === `${module}-${family}`));
}

/** Spatial assessment describes the selected target owner; it does not infer a consumer's imported store. */
export function evaluateStatePolicyEffect(
  effect: Effect,
  { reference, node, facts = {} }: { reference?: { nodes: readonly PolicyModelBoundary[] }; node?: Endpoint; facts?: StateFacts } = {},
): PolicyEffectEvaluation {
  if (effect.applicability === "out-of-scope") return result("out-of-scope", "This state contract is inactive for its owner.");
  if (!node || !reference?.nodes) return result("unknown", "A resolved consumer and architecture boundaries are required.");
  if (node.owner !== effect.owner && effect.definitionId !== "global-state-selector-direct") return result("out-of-scope", "This place belongs to another state owner.");
  if (effect.applicability === "unknown") return result("unknown", "The effective state decisions are unavailable.");
  const family = effect.definitionId.slice(effect.module.length + 1);
  const owned = node.statePolicy?.module === effect.module;
  if (node.statePolicy && !owned) return result("out-of-scope", "This place has an independently owned state responsibility.");
  const target = facts.target;
  const hasTarget = Object.hasOwn(facts, "target");
  if (target && (target.owner !== effect.owner || target.statePolicy?.module !== effect.module)) return result("out-of-scope", "This operation targets another state contract.");
  const store = reference.nodes.find((entry) => entry.owner === effect.owner && entry.statePolicy?.module === effect.module && entry.stateRole === "store");
  const operationTarget = hasTarget ? target : store;
  if (family === "engine") return evaluateEngineEffect(effect, node, owned, facts);
  if (family === "selectors") return evaluateSelectorEffect(effect, node, operationTarget, owned, facts);
  if (family === "selector-binding") {
    if (node.statePolicy?.responsibility !== "binding") return result("out-of-scope", "Owned selector use is assessed at the state owner's UI binding.");
    return evaluateStateSelectorUse(node, operationTarget, {
      separated: effect.parameters.placement === "directory",
      ownSelector: facts.ownSelector,
    });
  }
  if (family === "selector-direct") return evaluateDirectStateSelectorUse(node, operationTarget, facts.ownSelector);
  if (["subscriptions", "atomic-subscriptions"].includes(family)) {
    if (node.role !== "ui" || ["store", "action", "selector"].includes(node.statePolicy?.responsibility ?? "")) return result("out-of-scope", "Subscriptions are assessed at UI consumers, separately from store definitions.");
    const value = evaluateStateSubscription(operationTarget, facts);
    return { ...value, conditions: [...value.conditions, condition("operation-target", "This projection describes subscriptions to the selected owner's store, not every call at this location.")] };
  }
  if (family === "binding") {
    if (node.role !== "ui" && !owned && node.role !== "composition" && node.role !== "entrypoint") return result("out-of-scope", "This place has no UI binding or state responsibility.");
    if (!store) return result("unknown", "The target store boundary is unavailable.");
    const value = evaluateStateDependency(node, operationTarget);
    return result(hasTarget ? value.permission : value.permission === "allowed" ? "conditional" : value.permission,
      value.reason, [condition("value-dependency-target", "Applies to recognized value dependencies on this owner's state; type-only imports and unknown targets do not establish access.")]);
  }
  if (family === "writes") {
    if (!owned && node.role !== "ui" && node.role !== "composition" && node.role !== "application") return result("out-of-scope", "This place has no declared state consumer responsibility.");
    const conditions = [condition("raw-write-target", "Applies only to recognized raw write APIs on this owner's store; nested snapshot actions and unknown wrappers are not raw writes.")];
    if (facts.api && typeof facts.api === "string") return { ...evaluateStateWrite(node, operationTarget, facts.api), conditions };
    if (hasTarget && !target) return result("unknown", "The actual store target is unresolved.", conditions);
    if (!store) return result("unknown", "The target store boundary is unavailable.");
    return result(effect.parameters.mode === "actions" && !ownedDefinition(node, store) ? "forbidden" : "conditional",
      effect.parameters.mode === "actions" ? "Invoke named actions; raw writes belong to this owner's store and actions."
        : "Recognized direct writes to this owner's store are permitted subject to independent access constraints.", conditions);
  }
  return result("unsupported", "This state effect has no evaluator.");
}

function evaluateEngineEffect(effect: Effect, node: PolicyModelBoundary, owned: boolean, facts: StateFacts): PolicyEffectEvaluation {
  const policy = node.statePolicy;
  if (!owned || !policy || node.stateRole === "selector") return result("out-of-scope", "Engine compatibility applies to declared definitions, actions, bindings and runtimes; separated selectors have their own control.");
  if (facts.api && typeof facts.api !== "string") return result(stateEngineApiConflicts(policy, facts.api) ? "forbidden" : "allowed", "The recognized API follows the selected state responsibility and engine.");
  if (facts.dependencies) {
    const forbidden = policy.responsibility === "runtime"
      ? stateRuntimeConflicts(node, facts.dependencies, architectureDecisionCatalog.stateApis)
      : facts.dependencies.some(({ node: target }) => globalStateDependencyConflicts(node, target));
    return result(forbidden ? "forbidden" : "allowed", "Resolved dependencies preserve the selected state owner and runtime contract.");
  }
  return result("conditional", "Recognized state APIs and runtime dependencies must match this responsibility's selected engine.", effect.conditions);
}

function evaluateSelectorEffect(effect: Effect, node: PolicyModelBoundary, target: Endpoint, owned: boolean, facts: StateFacts): PolicyEffectEvaluation {
  if (node.statePolicy?.responsibility === "selector") return evaluateStateSelector(node, facts);
  if (owned && node.statePolicy?.responsibility === "binding") {
    return evaluateStateSelectorUse(node, target, { separated: effect.parameters.placement === "directory", ownSelector: facts.ownSelector });
  }
  return result("out-of-scope", "This is neither the separated selector nor its owning subscription binding.");
}
