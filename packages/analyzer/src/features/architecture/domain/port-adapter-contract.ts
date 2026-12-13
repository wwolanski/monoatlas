import type {
  PolicyEffectEvaluation, PolicyEffectInstance, PolicyEffectProjectionSupport, PolicyModelBoundary, ResolvedPolicyEffect,
} from "#src/features/architecture/domain/model.types.js";

type PortAdapterEffect = Pick<PolicyEffectInstance | ResolvedPolicyEffect, "definitionId" | "owner" | "applicability">;
type PolicyBoundary = Pick<PolicyModelBoundary, "path" | "owner" | "role"> & Partial<Pick<PolicyModelBoundary, "nodeId" | "kind" | "module" | "provenance">> & { responsibility?: string };
type PolicyReference = { profile?: string; version?: number; nodes: readonly (PolicyBoundary & { nodeId: string })[] };
type AdapterFacts = { targetPath?: unknown; sourceIsTest?: unknown; adapterPoint?: AdapterPoint; sourceFile?: unknown };
type PortDirection = "in" | "out" | null;
type PortAdapterLocation = { port: PortDirection; adapter: PortDirection; underBoundary?: boolean; application: boolean };
type PortAdapterRequiredContext = { reference: PolicyReference; node: PolicyBoundary; path: string | undefined; facts: AdapterFacts };
type AdapterPoint = {
  status: "declared" | "missing" | "invalid" | "unknown";
  owner?: string;
  reason?: string;
  ports?: readonly unknown[];
  portBindings?: readonly { direction: string; owner: string }[];
};
type PortAdapterContext = {
  reference?: PolicyReference;
  node?: PolicyBoundary | null;
  path?: string;
  facts?: AdapterFacts;
};

export const directionalPortAdapterRules = Object.freeze({
  "adapter-port-direction": "BOUNDARY-059",
  "adapter-direction-isolation": "BOUNDARY-060",
  "inbound-port-application-dependencies": "BOUNDARY-061",
  "port-direction-isolation": "BOUNDARY-062",
  "port-adapter-direction-placement": "STRUCTURE-008",
  "inbound-adapter-port-declaration": "API-010",
});

export const portAdapterFilenameRules: Readonly<Record<string, { ruleId: string; nodeId: string; token: string }>> = Object.freeze({
  "port-filename": { ruleId: "STRUCTURE-009", nodeId: "feature.ports-dir", token: "-port" },
  "adapter-filename": { ruleId: "STRUCTURE-010", nodeId: "feature.adapters-dir", token: "-adapter" },
});

const RULES: Readonly<Record<string, string>> = Object.freeze({
  "port-application-dependencies": "BOUNDARY-040",
  "technical-application-dependencies": "BOUNDARY-041",
  "adapter-privacy": "BOUNDARY-042",
  "adapter-port-declaration": "API-006",
  ...directionalPortAdapterRules,
  ...Object.fromEntries(Object.entries(portAdapterFilenameRules).map(([id, rule]) => [id, rule.ruleId])),
});

export const portAdapterRuleIds = Object.freeze(["BOUNDARY-039", ...Object.values(RULES), "BOUNDARY-063", "API-011", "API-012"]);

const within = (candidate: unknown, boundary: PolicyBoundary | undefined) => typeof candidate === "string" && Boolean(boundary) &&
  (candidate === boundary?.path || candidate.startsWith(`${boundary?.path}/`));

function result(permission: PolicyEffectEvaluation["permission"], reason: string, ruleId: string | null = null): PolicyEffectEvaluation {
  return { permission, presence: "out-of-scope", conditions: [], reason, ...(ruleId ? { ruleId } : {}) };
}

function boundary(reference: PolicyReference, owner: string, nodeId: string): PolicyBoundary | undefined {
  return reference.nodes.find((entry) => entry.owner === owner && entry.nodeId === nodeId);
}

function applicationTarget(reference: PolicyReference, owner: string, targetPath: unknown): PolicyBoundary | null {
  const application = boundary(reference, owner, "feature.application");
  return application && within(targetPath, application) ? application : null;
}

function direction(path: string | undefined, root: PolicyBoundary | undefined): PortDirection {
  if (!path || !root || !within(path, root) || path === root.path) return null;
  const child = path.slice(root.path.length + 1).split("/", 1)[0];
  return child === "in" || child === "out" ? child : null;
}

/** Classify a file relative to an owner's resolved port and adapter roots. */
function portAdapterLocation(path: string | undefined, { ports, adapters, application }: { ports?: PolicyBoundary; adapters?: PolicyBoundary; application?: PolicyBoundary }): PortAdapterLocation {
  return {
    port: direction(path, ports),
    adapter: direction(path, adapters),
    underBoundary: within(path, ports) || within(path, adapters),
    application: within(path, application),
  };
}

export function directionalPortAdapterDependency(effectId: string, source: PortAdapterLocation, target: PortAdapterLocation): string | null {
  switch (effectId) {
    case "adapter-port-direction":
      return source.adapter && target.port && source.adapter !== target.port
        ? "Use a port of the same direction as this adapter. Connect the two sides in composition." : null;
    case "adapter-direction-isolation":
      return source.adapter && target.adapter && source.adapter !== target.adapter
        ? "Pass the required operation through a port and connect the adapters in composition." : null;
    case "inbound-port-application-dependencies":
      return source.port === "in" && target.application && !target.port
        ? "Declare the operation in the input port and have application implement it." : null;
    case "port-direction-isolation":
      return source.port && target.port && source.port !== target.port
        ? "Keep contracts for each direction independent. Put shared business types in domain." : null;
    default:
      return null;
  }
}

export const directionalPortAdapterDependencyIds = Object.freeze([
  "adapter-port-direction", "adapter-direction-isolation",
  "inbound-port-application-dependencies", "port-direction-isolation",
]);

const directional = (reference: PolicyReference, owner: string) => Boolean(boundary(reference, owner, "feature.ports-in-dir"));

export const portAdapterSourceFile = (path: string): boolean => /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path);

export function portAdapterFilenameIssue(path: string, token: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.includes(token) ? null : `Rename this source file to include "${token}" in its filename and update its imports.`;
}

function directionalLocation(reference: PolicyReference, owner: string, path: string | undefined): PortAdapterLocation {
  return portAdapterLocation(path, {
    ports: boundary(reference, owner, "feature.ports-dir"),
    adapters: boundary(reference, owner, "feature.adapters-dir"),
    application: boundary(reference, owner, "feature.application"),
  });
}

function active(effect: PortAdapterEffect, reference?: PolicyReference, node?: PolicyBoundary | null): PolicyEffectEvaluation | null {
  if (!RULES[effect.definitionId]) return result("unknown", "The ports-and-adapters requirement is unavailable.");
  if (effect.applicability === "out-of-scope") return result("out-of-scope", "The ports-and-adapters requirement is not active for this feature.");
  if (effect.applicability === "unknown") return result("unknown", "The ports-and-adapters selection could not be resolved.");
  if (effect.applicability !== "applicable") return result("unknown", "The ports-and-adapters requirement has no resolved activation status.");
  if (!reference || !["feature-layered", "package"].includes(reference.profile ?? "") || reference.version !== 2 || !Array.isArray(reference.nodes)) {
    return result("unknown", "A resolved feature-layered architecture reference is required.");
  }
  if (!node || typeof node.owner !== "string" || node.owner !== effect.owner) {
    return result("out-of-scope", "This requirement applies only to the owning feature.");
  }
  return null;
}

function resolvedTarget(facts: AdapterFacts): PolicyEffectEvaluation | null {
  if (!Object.hasOwn(facts, "targetPath")) return result("conditional", "A statically resolved local dependency target is required to evaluate this boundary.");
  if (typeof facts.targetPath !== "string" || !facts.targetPath.trim()) return result("unknown", "The local dependency target could not be resolved to a repository path.");
  return null;
}

function evaluatePortApplication(effect: PortAdapterEffect, { reference, node, path, facts }: PortAdapterRequiredContext): PolicyEffectEvaluation {
  if (node.role !== "application") return result("out-of-scope", "This requirement applies to dependencies from the owning feature's application ports.");
  const ports = boundary(reference, effect.owner, "feature.ports-dir");
  const application = boundary(reference, effect.owner, "feature.application");
  if (!ports || !application || !within(path, ports)) return result("out-of-scope", "The source is outside the owning feature's declared application ports.");
  const isDirectional = directional(reference, effect.owner);
  if (isDirectional && direction(path, ports) !== "out") {
    return result("out-of-scope", "This requirement applies to outbound port contracts.");
  }
  const unresolved = resolvedTarget(facts);
  if (unresolved) return unresolved;
  if (isDirectional ? direction(facts.targetPath as string, ports) : within(facts.targetPath, ports)) {
    return result("allowed", "Ports may depend on their own port contracts.");
  }
  if (!within(facts.targetPath, application)) return result("out-of-scope", "This dependency does not target the owning feature's application.");
  return result("forbidden", "Keep application implementation behind the port: move the shared contract into application/ports and update the import.", RULES[effect.definitionId]);
}

const excludedTechnicalModules = new Set(["adapters", "cache", "server-cache", "transport"]);
const excludedTechnicalResponsibilities = new Set(["adapter", "outbound-adapter", "cache", "transport"]);

function isTechnicalApiOrStorage(reference: PolicyReference, node: PolicyBoundary, path: string | undefined): boolean {
  if (node.nodeId === "feature.adapters-dir" || excludedTechnicalModules.has(node.module ?? "") ||
    excludedTechnicalResponsibilities.has(node.responsibility ?? "")) return false;
  const api = ["feature.api-dir", "feature.backend-integration.infrastructure.api"]
    .map((nodeId) => boundary(reference, node.owner, nodeId)).find(Boolean);
  const storage = boundary(reference, node.owner, "feature.storage-dir");
  return within(path, api) || within(path, storage) ||
    node.nodeId === "feature.api-dir" || node.nodeId === "feature.backend-integration.infrastructure.api" ||
    node.nodeId === "feature.storage-dir" || node.nodeId === "feature.storage-file";
}

function evaluateTechnicalApplication(effect: PortAdapterEffect, { reference, node, path, facts }: PortAdapterRequiredContext): PolicyEffectEvaluation {
  if (node.role !== "infrastructure" || !isTechnicalApiOrStorage(reference, node, path)) {
    return result("out-of-scope", "This requirement applies to technical api and storage responsibilities, excluding separately classified adapters, cache and transport.");
  }
  const application = applicationTarget(reference, effect.owner, facts.targetPath);
  if (!application) {
    const unresolved = resolvedTarget(facts);
    return unresolved ?? result("out-of-scope", "This dependency does not target the owning feature's application.");
  }
  return result("forbidden", "Keep api and storage integration code independent of application; expose a port in application and implement it in the adapter boundary.", RULES[effect.definitionId]);
}

function evaluateAdapterPrivacy(effect: PortAdapterEffect, { reference, node, facts }: PortAdapterRequiredContext): PolicyEffectEvaluation {
  const adapters = boundary(reference, effect.owner, "feature.adapters-dir");
  if (!adapters) return result("out-of-scope", "The owning feature has no resolved adapters boundary.");
  const unresolved = resolvedTarget(facts);
  if (unresolved) return unresolved;
  if (!within(facts.targetPath, adapters)) return result("out-of-scope", "This dependency does not target the owning feature's adapters.");
  if (facts.sourceIsTest === true || node.role === "composition" || node.nodeId === "feature.composition" ||
    node.nodeId === "feature.adapters-dir" || within(node.path, adapters)) {
    return result("allowed", "Adapter implementations are available to their own adapter code, composition and classified tests.");
  }
  return result("forbidden", "Keep concrete adapters private; use the application port from this role and construct the adapter in composition.", RULES[effect.definitionId]);
}

function evaluateAdapterPortDeclaration(effect: PortAdapterEffect, { reference, node, path, facts }: PortAdapterRequiredContext): PolicyEffectEvaluation {
  if (node.role !== "infrastructure") return result("out-of-scope", "This declaration requirement applies to exported adapter points in infrastructure.");
  const adapters = boundary(reference, effect.owner, "feature.adapters-dir");
  if (!adapters || !within(path, adapters)) return result("out-of-scope", "This path is outside the owning feature's adapters boundary.");
  const isDirectional = directional(reference, effect.owner);
  const side = effect.definitionId === "inbound-adapter-port-declaration" ? "in" : "out";
  if (isDirectional && direction(path, adapters) !== side) {
    return result("out-of-scope", "This requirement applies to a different adapter direction.");
  }
  return evaluateAdapterDeclaration(effect.definitionId, facts.adapterPoint, isDirectional ? side : null);
}

export function evaluateAdapterDeclaration(effectId: string, point: AdapterPoint | undefined, side: PortDirection): PolicyEffectEvaluation {
  if (!point || typeof point !== "object") return result("unknown", "No supported exported adapter point was resolved for this source location.");
  if (point.status === "declared" && Array.isArray(point.ports) && point.ports.some((port) => typeof port === "string" && port.trim())) {
    if (!side || point.portBindings?.some((binding) => binding.direction === side && binding.owner === point.owner)) {
      return result("allowed", "The exported adapter point declares at least one resolved port of the required direction.");
    }
    if (!point.portBindings) return result("unknown", "The adapter port directions could not be resolved.");
    return result("forbidden", `Declare a port from application/ports/${side} owned by this adapter's package, module or feature.`, RULES[effectId]);
  }
  if (point.status === "missing") return result("forbidden", "Declare at least one own application port on this exported adapter point using a supported type or JSDoc annotation.", RULES[effectId]);
  if (point.status === "invalid") return result("forbidden", point.reason || "The adapter declaration must identify at least one port owned by the same package, module or feature.", RULES[effectId]);
  return result("unknown", point.reason || "The adapter declaration could not be resolved in a supported form.");
}

function evaluateDirectionalPlacement(effect: PortAdapterEffect, { reference, path, facts }: PortAdapterRequiredContext): PolicyEffectEvaluation {
  const source = directionalLocation(reference, effect.owner, path);
  if (!source.underBoundary) return result("out-of-scope", "This location is outside the configured port and adapter roots.");
  if (source.port || source.adapter) return result("allowed", "This location has a declared direction.");
  if (facts.sourceFile !== true) return result("conditional", "Source files in this directory need an in or out direction.");
  return result("forbidden", "Move this file into the appropriate in or out directory.", RULES[effect.definitionId]);
}

function evaluateFilename(effect: PortAdapterEffect, { reference, path, facts }: PortAdapterRequiredContext): PolicyEffectEvaluation {
  const { nodeId, token, ruleId } = portAdapterFilenameRules[effect.definitionId];
  if (!within(path, boundary(reference, effect.owner, nodeId))) {
    return result("out-of-scope", "This location is outside the configured boundary for the filename requirement.");
  }
  if (facts.sourceFile !== true) return result("conditional", `Source filenames in this boundary must include "${token}".`);
  const reason = portAdapterFilenameIssue(path!, token);
  return reason ? result("forbidden", reason, ruleId) : result("allowed", "The source filename identifies its responsibility.");
}

function evaluateDirectionalDependency(effect: PortAdapterEffect, { reference, path, facts }: PortAdapterRequiredContext): PolicyEffectEvaluation {
  const source = directionalLocation(reference, effect.owner, path);
  const comparesPorts = ["inbound-port-application-dependencies", "port-direction-isolation"].includes(effect.definitionId);
  if (!(comparesPorts ? source.port : source.adapter) ||
      effect.definitionId === "inbound-port-application-dependencies" && source.port !== "in") {
    return result("out-of-scope", "This dependency starts outside the directions checked by this requirement.");
  }
  const unresolved = resolvedTarget(facts);
  if (unresolved) return unresolved;
  const target = directionalLocation(reference, effect.owner, facts.targetPath as string);
  const reason = directionalPortAdapterDependency(effect.definitionId, source, target);
  return reason ? result("forbidden", reason, RULES[effect.definitionId])
    : result("allowed", "This dependency respects the selected port and adapter directions.");
}

/** Evaluate one ports-and-adapters obligation from resolved architecture and checker facts. */
export function evaluatePortAdapterEffect(effect: PortAdapterEffect, {
  reference,
  node,
  path = node?.path,
  facts = {},
}: PortAdapterContext = {}): PolicyEffectEvaluation {
  const unavailable = active(effect, reference, node);
  if (unavailable) return unavailable;
  if (!reference || !node) return result("unknown", "A resolved feature responsibility is required to assess this policy effect.");
  if (!facts || typeof facts !== "object" || Array.isArray(facts)) return result("unknown", "Resolved checker facts are required.");
  const context: PortAdapterRequiredContext = { reference, node, path, facts };
  switch (effect.definitionId) {
    case "port-application-dependencies":
      return evaluatePortApplication(effect, context);
    case "technical-application-dependencies":
      return evaluateTechnicalApplication(effect, context);
    case "adapter-privacy":
      return evaluateAdapterPrivacy(effect, context);
    case "adapter-port-declaration":
    case "inbound-adapter-port-declaration":
      return evaluateAdapterPortDeclaration(effect, context);
    case "port-adapter-direction-placement":
      return evaluateDirectionalPlacement(effect, context);
    case "port-filename":
    case "adapter-filename":
      return evaluateFilename(effect, context);
    case "adapter-port-direction":
    case "adapter-direction-isolation":
    case "inbound-port-application-dependencies":
    case "port-direction-isolation":
      return evaluateDirectionalDependency(effect, context);
    default:
      return result("unknown", "The ports-and-adapters requirement is unavailable.");
  }
}

export function hasPortAdapterPolicyEvaluator(definitionId: string): boolean {
  return Object.hasOwn(RULES, definitionId);
}

export function getPortAdapterPolicyProjection(definitionId: string): PolicyEffectProjectionSupport {
  return hasPortAdapterPolicyEvaluator(definitionId)
    ? { support: "spatial",
      reason: ["adapter-port-declaration", "inbound-adapter-port-declaration"].includes(definitionId)
        ? "The declaration checker is limited to exported adapter points inside the owning adapters boundary; declaration facts remain separate from import projection."
        : "The shared evaluator resolves owner-scoped ports, technical responsibilities and adapter boundaries; dependency recognition and executor evidence remain separate." }
    : { support: "unsupported", reason: "This policy effect has no ports-and-adapters evaluator." };
}
