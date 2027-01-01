import {
  type ArchitectureBoundaryShape, architectureDecisionCatalog, type ArchitectureReferenceNode, extensionRequirements,
  libraryIntegrationCatalog, type LibraryIntegrationDefinition, materializeArchitecture,
  normalizeClientTesting, resolveApplicationPaths,
  resolveClientApplication, resolveClientTesting
} from "#src/features/architecture/index.js";
import { assertFeatureName, canonicalJson } from "#src/features/architecture/primitives.js";
import { getArchitectureChangeCapability, validateArchitectureChangeCapability } from "#src/features/changes/domain/change-capabilities.js";
import type { ChangeRequest } from "#src/features/changes/domain/change-capabilities.types.js";
import type { Choices, Contract } from "#src/features/changes/domain/change-comparison.types.js";

function mapping(value: unknown, field: string, keys?: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${field} must be a mapping.`);
  if (keys) for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new TypeError(`${field} has unsupported field "${key}".`);
  }
}

function patchMapping<T>(current: Record<string, T> | undefined, patch: Readonly<Record<string, T | null>>, field: string) {
  mapping(patch, field);
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) throw new TypeError(`${field} has invalid key "${key}".`);
    if (value === null) delete next[key];
    else next[key] = structuredClone(value);
  }
  return next;
}

function applyPresetDecisionDefaults(feature: Choices, module: string, preset: string) {
  const definition = architectureDecisionCatalog.presets[module];
  const currentPreset = feature.presets?.[module]?.preset;
  const previous = definition?.options[currentPreset!]?.decisions;
  const next = definition?.options[preset]?.decisions;
  if (!previous || !next) return;
  feature.decisions ??= {};
  for (const [id, previousValue] of Object.entries(previous)) {
    if (feature.decisions[id] !== previousValue || !Object.hasOwn(next, id)) continue;
    feature.decisions[id] = next[id];
  }
}

// An explicit capability removal retires its existing local choices. New,
// contradictory choices in the same request remain visible to validation.
function retireDisabledChoices(feature: Choices, change: ChangeRequest) {
  const blueprint = architectureDecisionCatalog.blueprints[feature.blueprint ?? "feature-layered"];
  const disabled = new Set(Object.entries(change.extensions ?? {}).filter(([id, enabled]) => enabled === false ||
    enabled === null && !blueprint.extensions[id]).map(([id]) => id));
  let previousSize;
  do {
    previousSize = disabled.size;
    for (const [id, definition] of Object.entries(architectureDecisionCatalog.extensions)) {
      if (extensionRequirements(definition).some((dependency) => disabled.has(dependency))) disabled.add(id);
    }
  } while (disabled.size !== previousSize);
  for (const key of ["extensions", "decisions", "presets"] as const) {
    for (const [id, value] of Object.entries(feature[key] ?? {})) {
      if (change[key]?.[id] != null) continue;
      const definition = architectureDecisionCatalog[key][id];
      const required = [...extensionRequirements(definition), ...(key === "decisions" && value !== null ? extensionRequirements(architectureDecisionCatalog.decisions[id].options[String(value)]) : [])];
      if (key === "extensions" ? disabled.has(id) : required.some((dependency) => disabled.has(dependency))) delete feature[key]![id];
    }
  }
}

export function integrationPrerequisiteExtensions(integration: LibraryIntegrationDefinition, visited = new Set<LibraryIntegrationDefinition>()): string[] {
  if (visited.has(integration)) return [];
  visited.add(integration);
  const decision = architectureDecisionCatalog.decisions[integration.decision];
  const option = decision?.options[integration.value];
  const module = architectureDecisionCatalog.modules[integration.module];
  const required = [
    ...extensionRequirements(decision ?? {}),
    ...extensionRequirements(option ?? {}),
    ...(module?.extension ? [module.extension] : []),
    ...extensionRequirements(module as Parameters<typeof extensionRequirements>[0]),
    ...integration.requires.flatMap((id) => integrationPrerequisiteExtensions(libraryIntegrationCatalog.integrations[id], visited)),
  ];
  const closure = new Set<string>();
  const visit = (id: string) => {
    if (closure.has(id)) return;
    closure.add(id);
    const extension = architectureDecisionCatalog.extensions[id];
    if (!extension) throw new TypeError(`Library integration "${integration.label}" requires unknown extension "${id}".`);
    for (const dependency of extensionRequirements(extension)) visit(dependency);
  };
  required.forEach(visit);
  return [...closure];
}

function validatePortsAndAdaptersRequest(change: ChangeRequest) {
  if (change.kind !== "configure-ports-and-adapters") return;
  if (change.scope !== undefined || change.presets !== undefined || change.policy !== undefined || change.moves !== undefined || change.testing !== undefined) {
    throw new TypeError("configure-ports-and-adapters requires a feature and accepts only its ports-and-adapters extension and layout choices.");
  }
  if (change.extensions !== undefined) {
    mapping(change.extensions, "change.extensions");
    if (Object.keys(change.extensions).length !== 1 || !Object.hasOwn(change.extensions, "ports-and-adapters") || typeof change.extensions["ports-and-adapters"] !== "boolean") {
      throw new TypeError('configure-ports-and-adapters extensions must be { "ports-and-adapters": <boolean> }.');
    }
  }
  if (change.decisions !== undefined) {
    mapping(change.decisions, "change.decisions");
    if (Object.keys(change.decisions).length !== 1 || !Object.hasOwn(change.decisions, "ports-and-adapters-layout")) {
      throw new TypeError('configure-ports-and-adapters decisions must be { "ports-and-adapters-layout": "flat" | "directional" }.');
    }
    if (change.extensions?.["ports-and-adapters"] === false) throw new TypeError("A ports-and-adapters layout cannot be selected while disabling the extension.");
  }
  if (change.extensions === undefined && change.decisions === undefined) {
    throw new TypeError("configure-ports-and-adapters requires an extension or layout choice.");
  }
}

function validateRepositoryStateRequest(change: ChangeRequest, capability: ReturnType<typeof getArchitectureChangeCapability>) {
  if (change.scope?.kind !== "repository" || capability) return;
  if (change.presets !== undefined || change.policy !== undefined || change.moves !== undefined) {
    throw new TypeError("Repository configure-state accepts only repository global-state choices; feature choices, policy, and moves are separate operations.");
  }
  for (const key of ["decisions", "extensions"] as const) {
    if (change[key] === undefined) continue;
    mapping(change[key], `change.${key}`);
    for (const [id, value] of Object.entries(change[key])) {
      const definition = architectureDecisionCatalog[key][id];
      if (!definition || definition.scope !== "repository" || definition.module !== "global-state") {
        throw new TypeError(`Repository configure-state ${key} may only change repository choices owned by global-state; "${id}" is outside that module.`);
      }
      if (value !== null && (key === "extensions" ? typeof value !== "boolean" : typeof value !== "string" || !Object.hasOwn(architectureDecisionCatalog.decisions[id].options, value))) {
        throw new TypeError(`change.${key}.${id} has an invalid catalog choice.`);
      }
    }
  }
  if (!change.decisions && !change.extensions) throw new TypeError("Repository configure-state requires at least one global-state choice.");
}

function validateLibraryRequest(change: ChangeRequest) {
  if (change.kind !== "configure-library") return;
  if (change.presets !== undefined || change.policy !== undefined || change.moves !== undefined) {
    throw new TypeError("configure-library accepts only a library decision and its prerequisite extension choices; policy, preset, and move changes are separate operations.");
  }
  mapping(change.decisions, "change.decisions");
  const integrationDecisions = new Set(Object.values(libraryIntegrationCatalog.integrations).map((entry) => entry.decision));
  if (Object.keys(change.decisions).length !== 1 || Object.keys(change.decisions).some((id) => !integrationDecisions.has(id))) {
    throw new TypeError(`configure-library requires exactly one decision from the library integration catalog: ${[...integrationDecisions].join(", ")}.`);
  }
  const [decisionId, value] = Object.entries(change.decisions)[0];
  const supportedValues = Object.keys(architectureDecisionCatalog.decisions[decisionId].options);
  if (typeof value !== "string" || !supportedValues.includes(value)) {
    throw new TypeError(`change.decisions.${decisionId} must be one of: ${supportedValues.join(", ")}.`);
  }
  const allowed = new Set(Object.values(libraryIntegrationCatalog.integrations).filter((entry) => entry.decision === decisionId)
    .flatMap((entry) => integrationPrerequisiteExtensions(entry)));
  if (change.extensions === undefined) return;
  mapping(change.extensions, "change.extensions");
  for (const [id, extensionValue] of Object.entries(change.extensions)) {
    if (!allowed.has(id) || typeof extensionValue !== "boolean") {
      throw new TypeError(`configure-library extension choices may only set catalog prerequisites (${[...allowed].join(", ")}) to booleans.`);
    }
  }
}

function validateMoves(change: ChangeRequest) {
  if (change.moves === undefined) return;
  if (change.kind !== "organize-api" || !Array.isArray(change.moves) || !change.moves.length) {
    throw new TypeError("change.moves requires organize-api and a non-empty list of explicit { from, to } assignments.");
  }
  const sources = new Set<string>();
  const targets = new Set<string>();
  for (const move of change.moves) {
    mapping(move, "change.moves entry", ["from", "to"]);
    const from = move.from as string;
    const to = move.to as string;
    for (const field of ["from", "to"] as const) {
      const value = move[field];
      if (typeof value !== "string" || /[\\\\:]/.test(value) || [...value].some((char) => char.charCodeAt(0) < 32) ||
          value.split("/").some((part) => !part || part === "." || part === "..")) {
        throw new TypeError(`change.moves.${field} must be a normalized repository-relative file path.`);
      }
    }
    if (from === to || sources.has(from) || targets.has(to)) {
      throw new TypeError("Each move must have a distinct source and destination, with no repeated assignments.");
    }
    sources.add(from);
    targets.add(to);
  }
}

function validateChoicePatch(change: ChangeRequest, key: "decisions" | "extensions" | "presets", repositoryScope: boolean,
  capability: ReturnType<typeof getArchitectureChangeCapability>) {
  const patch = change[key];
  if (patch === undefined) return;
  mapping(patch, `change.${key}`);
  for (const id of Object.keys(patch)) {
    if (!Object.hasOwn(architectureDecisionCatalog[key], id)) throw new TypeError(`change.${key} has unknown key "${id}".`);
    const definition = architectureDecisionCatalog[key][id];
    if (definition.scope !== (repositoryScope ? "repository" : "feature")) {
      throw new TypeError(`change.${key}.${id} is ${definition.scope}-scoped and cannot be changed in this request scope.`);
    }
    if (repositoryScope && !capability && definition.module !== "global-state") {
      throw new TypeError(`Repository configure-state only changes global-state choices; "${id}" is outside that module.`);
    }
    if (change.kind === "organize-api" && definition.module !== "backend-integration") {
      throw new TypeError(`organize-api only changes feature-local backend-integration choices; "${id}" is outside that module.`);
    }
    if (change.kind === "configure-state" && !architectureDecisionCatalog.modules[definition.module]?.state && definition.module !== "ui") {
      throw new TypeError(`configure-state only changes state and UI organization choices; "${id}" is outside those modules.`);
    }
  }
}

function applyChoicePatches(feature: Choices, choices: Choices, change: ChangeRequest, repositoryScope: boolean,
  capability: ReturnType<typeof getArchitectureChangeCapability>) {
  for (const key of ["decisions", "extensions", "presets"] as const) {
    if (repositoryScope && key === "presets" || change[key] === undefined) continue;
    validateChoicePatch(change, key, repositoryScope, capability);
    if (key === "presets" && !repositoryScope) {
      for (const [module, value] of Object.entries(change.presets!)) {
        if (value !== null && typeof value?.preset === "string") applyPresetDecisionDefaults(feature, module, value.preset);
      }
    }
    if (key === "extensions") choices.extensions = patchMapping(choices.extensions, change.extensions!, "change.extensions");
    else if (key === "decisions") choices.decisions = patchMapping(choices.decisions, change.decisions!, "change.decisions");
    else choices.presets = patchMapping(choices.presets, change.presets!, "change.presets");
  }
  if (change.kind === "configure-state" || capability) retireDisabledChoices(choices, change);
  const selected = Object.values(libraryIntegrationCatalog.integrations).filter((entry) =>
    ["add-feature", "configure-library"].includes(change.kind) && change.decisions?.[entry.decision] === entry.value);
  for (const integration of selected) {
    const prerequisites = integrationPrerequisiteExtensions(integration);
    if (prerequisites.length) feature.extensions ??= {};
    for (const id of prerequisites) {
      if (change.extensions?.[id] === false) throw new TypeError(`Selecting "${integration.value}" requires the ${id} extension to remain enabled for this feature.`);
      feature.extensions![id] = true;
    }
  }
}

function applyPolicyChanges(next: Contract, policy: ChangeRequest["policy"]) {
  if (policy === undefined) return;
  mapping(policy, "change.policy", ["rules", "ignores", "tools"]);
  if (policy.rules !== undefined) next.rules = patchMapping(next.rules, policy.rules, "change.policy.rules");
  if (policy.ignores !== undefined) next.ignores = structuredClone(policy.ignores);
  if (policy.tools === undefined) return;
  mapping(policy.tools, "change.policy.tools", ["eslint", "typecheck", "knip"]);
  next.tools = { ...next.tools };
  for (const [provider, value] of Object.entries(policy.tools)) {
    mapping(value, `change.policy.tools.${provider}`, ["enabled"]);
    next.tools[provider] = { ...next.tools[provider], ...value };
  }
}

/** Change requests are data; they never contain commands or executable transforms. */
export function proposeArchitectureContract(contract: Contract, change: ChangeRequest): { supported: boolean; contract: Contract; clientTesting?: ReturnType<typeof resolveClientTesting> } {
  mapping(contract, "contract");
  mapping(change, "change", ["kind", "feature", "scope", "decisions", "extensions", "presets", "policy", "moves", "testing"]);
  if (typeof change.kind !== "string" || !change.kind) throw new TypeError("change.kind is required.");
  if (change.kind === "configure-ports") throw new TypeError('configure-ports has been replaced; use configure-ports-and-adapters with extensions: { "ports-and-adapters": <boolean> } and recompute the preview.');
  if (change.testing !== undefined && change.kind !== "configure-tests") {
    throw new TypeError("change.testing is supported only by configure-tests.");
  }
  const capability = getArchitectureChangeCapability(change);
  if (capability) validateArchitectureChangeCapability(change, capability);
  const applicationScope = change.scope?.kind === "application" ? change.scope : null;
  const repositoryScope = change.scope?.kind === "repository";
  if (change.scope !== undefined && (applicationScope
    ? (change.kind !== "configure-tests" || Object.keys(change.scope).some((key) => !["kind", "application"].includes(key)))
    : (!repositoryScope || Object.keys(change.scope).some((key) => key !== "kind")))) {
    throw new TypeError('change.scope must be { kind: "repository" } or, for configure-tests, { kind: "application", application: "<id>" }.');
  }
  if (repositoryScope) {
    if ((change.kind !== "configure-state" && capability?.scope !== "repository") || change.feature !== undefined) {
      throw new TypeError('Repository scope requires configure-state or a supported configure-architecture request and must not include change.feature. configure-tests requires application scope.');
    }
  } else if (applicationScope) {
    if (typeof applicationScope.application !== "string" || !applicationScope.application) {
      throw new TypeError("configure-tests application scope requires a non-empty application identity.");
    }
    if (change.feature !== undefined) throw new TypeError("configure-tests application scope must not include change.feature.");
  } else assertFeatureName(change.feature, "change.feature must be a single feature directory name.");
  if (!contract.architecture) throw new TypeError("Planning requires an existing feature-layered architecture contract.");
  const supported = ["add-feature", "organize-api", "configure-library", "configure-state", "configure-ports-and-adapters", "configure-architecture", "configure-tests"].includes(change.kind);
  if (change.kind === "configure-tests") {
    if (!applicationScope || change.decisions !== undefined || change.extensions !== undefined || change.presets !== undefined ||
        change.policy !== undefined || change.moves !== undefined || change.feature !== undefined) {
      throw new TypeError("configure-tests requires application scope and accepts only that application's testing choices.");
    }
    if (!contract.applications) throw new TypeError("configure-tests requires an explicit applications.<id> declaration. Declare the React client and its root before configuring tests.");
    const application = resolveClientApplication(contract.applications);
    if (application.id !== applicationScope.application) {
      throw new TypeError(`configure-tests targets application "${applicationScope.application}", but the declared application identity is "${application.id}".`);
    }
    const testing = normalizeClientTesting({ ...application.testing, ...change.testing });
    const next = structuredClone(contract);
    next.applications![application.id].testing = testing;
    const resolvedPaths = resolveApplicationPaths(next.applications, contract.paths ?? {}, { allowResolved: true });
    return { supported, contract: next, clientTesting: resolveClientTesting(resolvedPaths, testing) };
  }
  if (change.kind === "configure-state" && (change.policy !== undefined || change.moves !== undefined)) {
    throw new TypeError("configure-state changes state and UI organization choices; policy changes and semantic file moves are separate work.");
  }
  validatePortsAndAdaptersRequest(change);
  validateRepositoryStateRequest(change, capability);
  validateLibraryRequest(change);
  validateMoves(change);
  const next = structuredClone(contract);
  if (!supported) return { supported, contract: next };
  const feature: Choices = { ...next.architecture.features?.[change.feature!] };
  const choices: Choices = repositoryScope ? { ...next.architecture } : feature;
  applyChoicePatches(feature, choices, change, repositoryScope, capability);
  // Adding an instance with inherited choices does not materialize default selections.
  if (repositoryScope) {
    next.architecture = choices;
  } else if (Object.keys(feature).length) next.architecture = { ...next.architecture, features: { ...next.architecture.features, [change.feature!]: feature } };
  applyPolicyChanges(next, change.policy);
  const featureNames = new Set(Object.keys(next.architecture.features ?? {}));
  if (!repositoryScope && change.kind === "add-feature") featureNames.add(change.feature!);
  next.architecture = materializeArchitecture(next.architecture, { featureNames: [...featureNames] }) as Contract["architecture"];
  return { supported, contract: next };
}

export function differences(before: unknown, after: unknown, prefix = ""): { field: string; before: unknown; after: unknown }[] {
  if (canonicalJson(before) === canonicalJson(after)) return [];
  if (before && after && typeof before === "object" && typeof after === "object" && !Array.isArray(before) && !Array.isArray(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
      .flatMap((key) => differences((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], prefix ? `${prefix}.${key}` : key));
  }
  return [{ field: prefix, before: before ?? null, after: after ?? null }];
}

export function recordChanges<K extends string = "id", T extends Record<K, string> = Record<K, string>>(before: readonly T[], after: readonly T[], key: K = "id" as K): (Record<NoInfer<K>, string> & { before: T | null; after: T | null; })[] {
  const left = new Map(before.map((entry): [T[K], T] => [entry[key], entry]));
  const right = new Map(after.map((entry) => [entry[key], entry]));
  return [...new Set([...left.keys(), ...right.keys()])].sort().flatMap((id) =>
    canonicalJson(left.get(id)) === canonicalJson(right.get(id)) ? [] : [{ [key]: id, before: left.get(id) ?? null, after: right.get(id) ?? null } as Record<NoInfer<K>, string> & { before: T | null; after: T | null }]);
}

export function structure(nodes: readonly ArchitectureReferenceNode[], featurePath: string): Required<ArchitectureBoundaryShape>[] {
  return nodes.filter((node): boolean => (node.path === featurePath || node.path.startsWith(`${featurePath}/`)) && node.presence !== "illustrative" && !["starter", "example"].includes(node.contentKind))
    .map(({ path, nodeId, kind, role, module, presence, open, allowFiles, requirement }) =>
      ({ path, nodeId, kind, role, module: module ?? null, presence: presence!, open, allowFiles: allowFiles!, requirement: requirement ?? null }));
}
