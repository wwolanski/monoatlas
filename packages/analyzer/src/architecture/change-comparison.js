import { architectureDecisionCatalog as catalog } from "#src/architecture/decisions.js";
import { createReferenceArchitecture } from "#src/architecture/reference.js";
import { getArchitectureSeedPlan } from "#src/architecture/seed-plan.js";
import { canonicalJson } from "#src/architecture/canonical-json.js";
import { normalizeScaffolding } from "#src/architecture/seed-project.js";
import { resolveApplicationPaths, resolveClientApplication } from "#src/architecture/applications.js";
import { normalizeClientTesting, resolveClientTesting } from "#src/architecture/client-testing.js";
import { getSeedExclusionReason, selectActiveSeedSelection } from "#src/architecture/seed-selection.js";
import { assertFeatureName } from "#src/architecture/feature-name.js";
import { libraryIntegrationCatalog } from "#src/architecture/library-integrations.js";
import { extensionRequirements } from "#src/architecture/validate-catalog.js";
import { materializeArchitecture } from "#src/architecture/explicit-architecture.js";

export { canonicalJson } from "#src/architecture/canonical-json.js";

function mapping(value, field, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${field} must be a mapping.`);
  if (keys) for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new TypeError(`${field} has unsupported field "${key}".`);
  }
}

function patchMapping(current, patch, field) {
  mapping(patch, field);
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) throw new TypeError(`${field} has invalid key "${key}".`);
    if (value === null) delete next[key];
    else next[key] = structuredClone(value);
  }
  return next;
}

function applyPresetDecisionDefaults(feature, module, preset) {
  const definition = catalog.presets[module];
  const currentPreset = feature.presets?.[module]?.preset;
  const previous = definition?.options[currentPreset]?.decisions;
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
function retireDisabledStateChoices(feature, change) {
  const blueprint = catalog.blueprints[feature.blueprint ?? "feature-layered"];
  const disabled = new Set(Object.entries(change.extensions ?? {}).filter(([id, enabled]) => enabled === false ||
    enabled === null && !blueprint.extensions[id]).map(([id]) => id));
  let previousSize;
  do {
    previousSize = disabled.size;
    for (const [id, definition] of Object.entries(catalog.extensions)) {
      if (extensionRequirements(definition).some((dependency) => disabled.has(dependency))) disabled.add(id);
    }
  } while (disabled.size !== previousSize);
  for (const key of ["extensions", "decisions", "presets"]) {
    for (const [id, value] of Object.entries(feature[key] ?? {})) {
      if (change[key]?.[id] != null) continue;
      const definition = catalog[key][id];
      const required = [...extensionRequirements(definition), ...(key === "decisions" && value !== null ? extensionRequirements(definition.options[value]) : [])];
      if (key === "extensions" ? disabled.has(id) : required.some((dependency) => disabled.has(dependency))) delete feature[key][id];
    }
  }
}

function integrationPrerequisiteExtensions(integration, visited = new Set()) {
  if (visited.has(integration)) return [];
  visited.add(integration);
  const decision = catalog.decisions[integration.decision];
  const option = decision?.options[integration.value];
  const module = catalog.modules[integration.module];
  const required = [
    ...extensionRequirements(decision ?? {}),
    ...extensionRequirements(option ?? {}),
    ...(module?.extension ? [module.extension] : []),
    ...extensionRequirements(module ?? {}),
    ...integration.requires.flatMap((id) => integrationPrerequisiteExtensions(libraryIntegrationCatalog.integrations[id], visited)),
  ];
  const closure = new Set();
  const visit = (id) => {
    if (closure.has(id)) return;
    closure.add(id);
    const extension = catalog.extensions[id];
    if (!extension) throw new TypeError(`Library integration "${integration.label}" requires unknown extension "${id}".`);
    for (const dependency of extensionRequirements(extension)) visit(dependency);
  };
  required.forEach(visit);
  return [...closure];
}

/** Change requests are data; they never contain commands or executable transforms. */
function proposeArchitectureContract(contract, change) {
  mapping(contract, "contract");
  mapping(change, "change", ["kind", "feature", "scope", "decisions", "extensions", "presets", "policy", "moves", "testing"]);
  if (typeof change.kind !== "string" || !change.kind) throw new TypeError("change.kind is required.");
  if (change.testing !== undefined && change.kind !== "configure-tests") {
    throw new TypeError("change.testing is supported only by configure-tests.");
  }
  const applicationScope = change.scope?.kind === "application";
  const repositoryScope = change.scope?.kind === "repository";
  if (change.scope !== undefined && (applicationScope
    ? (change.kind !== "configure-tests" || Object.keys(change.scope).some((key) => !["kind", "application"].includes(key)))
    : (!repositoryScope || Object.keys(change.scope).some((key) => key !== "kind")))) {
    throw new TypeError('change.scope must be { kind: "repository" } or, for configure-tests, { kind: "application", application: "<id>" }.');
  }
  if (repositoryScope) {
    if (change.kind !== "configure-state" || change.feature !== undefined) {
      throw new TypeError('Repository scope is supported only by configure-state and must not include change.feature. configure-tests requires application scope.');
    }
  } else if (applicationScope) {
    if (typeof change.scope.application !== "string" || !change.scope.application) {
      throw new TypeError("configure-tests application scope requires a non-empty application identity.");
    }
    if (change.feature !== undefined) throw new TypeError("configure-tests application scope must not include change.feature.");
  } else assertFeatureName(change.feature, "change.feature must be a single feature directory name.");
  if (!contract.architecture) throw new TypeError("Planning requires an existing feature-layered architecture contract.");
  const supported = ["add-feature", "organize-api", "configure-library", "configure-state", "configure-tests"].includes(change.kind);
  if (change.kind === "configure-tests") {
    if (!applicationScope || change.decisions !== undefined || change.extensions !== undefined || change.presets !== undefined ||
        change.policy !== undefined || change.moves !== undefined || change.feature !== undefined) {
      throw new TypeError("configure-tests requires application scope and accepts only that application's testing choices.");
    }
    if (!contract.applications) throw new TypeError("configure-tests requires an explicit applications.<id> declaration. Declare the React client and its root before configuring tests.");
    const application = resolveClientApplication(contract.applications);
    if (application.id !== change.scope.application) {
      throw new TypeError(`configure-tests targets application "${change.scope.application}", but the declared application identity is "${application.id}".`);
    }
    const testing = normalizeClientTesting({ ...application.testing, ...change.testing });
    const next = structuredClone(contract);
    next.applications[application.id].testing = testing;
    const resolvedPaths = resolveApplicationPaths(next.applications, contract.paths ?? {}, { allowResolved: true });
    return { supported, contract: next, clientTesting: resolveClientTesting(resolvedPaths, testing) };
  }
  if (change.kind === "configure-state" && (change.policy !== undefined || change.moves !== undefined)) {
    throw new TypeError("configure-state changes state and UI organization choices; policy changes and semantic file moves are separate work.");
  }
  if (repositoryScope) {
    if (change.presets !== undefined || change.policy !== undefined || change.moves !== undefined) {
      throw new TypeError("Repository configure-state accepts only repository global-state choices; feature choices, policy, and moves are separate operations.");
    }
    for (const key of ["decisions", "extensions"]) {
      if (change[key] === undefined) continue;
      mapping(change[key], `change.${key}`);
      for (const [id, value] of Object.entries(change[key])) {
        const definition = catalog[key][id];
        if (!definition || definition.scope !== "repository" || definition.module !== "global-state") {
          throw new TypeError(`Repository configure-state ${key} may only change repository choices owned by global-state; "${id}" is outside that module.`);
        }
        if (value !== null && (key === "extensions" ? typeof value !== "boolean" : typeof value !== "string" || !Object.hasOwn(definition.options, value))) {
          throw new TypeError(`change.${key}.${id} has an invalid catalog choice.`);
        }
      }
    }
    if (!change.decisions && !change.extensions) throw new TypeError("Repository configure-state requires at least one global-state choice.");
  }
  if (change.kind === "configure-library") {
    if (change.presets !== undefined || change.policy !== undefined || change.moves !== undefined) {
      throw new TypeError("configure-library accepts only a library decision and its prerequisite extension choices; policy, preset, and move changes are separate operations.");
    }
    mapping(change.decisions, "change.decisions");
    const integrationDecisions = new Set(Object.values(libraryIntegrationCatalog.integrations).map((entry) => entry.decision));
    if (Object.keys(change.decisions).length !== 1 || Object.keys(change.decisions).some((id) => !integrationDecisions.has(id))) {
      throw new TypeError(`configure-library requires exactly one decision from the library integration catalog: ${[...integrationDecisions].join(", ")}.`);
    }
    const [decisionId, value] = Object.entries(change.decisions)[0];
    const decision = catalog.decisions[decisionId];
    const supportedValues = Object.keys(decision.options);
    if (typeof value !== "string" || !supportedValues.includes(value)) {
      throw new TypeError(`change.decisions.${decisionId} must be one of: ${supportedValues.join(", ")}.`);
    }
    const allowedPrerequisites = new Set(Object.values(libraryIntegrationCatalog.integrations)
      .filter((entry) => entry.decision === decisionId)
      .flatMap((entry) => integrationPrerequisiteExtensions(entry)));
    if (change.extensions !== undefined) {
      mapping(change.extensions, "change.extensions");
      for (const [id, value] of Object.entries(change.extensions)) {
        if (!allowedPrerequisites.has(id) || typeof value !== "boolean") {
          throw new TypeError(`configure-library extension choices may only set catalog prerequisites (${[...allowedPrerequisites].join(", ")}) to booleans.`);
        }
      }
    }
  }
  if (change.moves !== undefined) {
    if (change.kind !== "organize-api" || !Array.isArray(change.moves) || !change.moves.length) {
      throw new TypeError("change.moves requires organize-api and a non-empty list of explicit { from, to } assignments.");
    }
    const sources = new Set();
    const targets = new Set();
    for (const move of change.moves) {
      mapping(move, "change.moves entry", ["from", "to"]);
      for (const field of ["from", "to"]) {
        if (typeof move[field] !== "string" || /[\\\\:]/.test(move[field]) || [...move[field]].some((char) => char.charCodeAt(0) < 32) ||
            move[field].split("/").some((part) => !part || part === "." || part === "..")) {
          throw new TypeError(`change.moves.${field} must be a normalized repository-relative file path.`);
        }
      }
      if (move.from === move.to || sources.has(move.from) || targets.has(move.to)) {
        throw new TypeError("Each move must have a distinct source and destination, with no repeated assignments.");
      }
      sources.add(move.from);
      targets.add(move.to);
    }
  }
  const next = structuredClone(contract);
  if (!supported) return { supported, contract: next };
  const feature = { ...next.architecture.features?.[change.feature] };
  const choices = repositoryScope ? { ...next.architecture } : feature;
  for (const key of ["decisions", "extensions", "presets"]) {
    if (repositoryScope && key === "presets") continue;
    if (change[key] === undefined) continue;
    mapping(change[key], `change.${key}`);
    // Validate patch addresses before null removes them from the target contract.
    for (const id of Object.keys(change[key])) {
      if (!Object.hasOwn(catalog[key], id)) throw new TypeError(`change.${key} has unknown key "${id}".`);
      const definition = catalog[key][id];
      if (definition.scope !== (repositoryScope ? "repository" : "feature")) throw new TypeError(`change.${key}.${id} is ${definition.scope}-scoped and cannot be changed in this request scope.`);
      if (repositoryScope && definition.module !== "global-state") throw new TypeError(`Repository configure-state only changes global-state choices; "${id}" is outside that module.`);
      if (change.kind === "organize-api" && definition.module !== "backend-integration") {
        throw new TypeError(`organize-api only changes feature-local backend-integration choices; "${id}" is outside that module.`);
      }
      if (change.kind === "configure-state" && !catalog.modules[definition.module]?.state && definition.module !== "ui") {
        throw new TypeError(`configure-state only changes state and UI organization choices; "${id}" is outside those modules.`);
      }
    }
    if (key === "presets" && !repositoryScope) {
      for (const [module, value] of Object.entries(change.presets)) {
        if (value !== null && typeof value?.preset === "string") applyPresetDecisionDefaults(feature, module, value.preset);
      }
    }
    choices[key] = patchMapping(choices[key], change[key], `change.${key}`);
  }
  if (change.kind === "configure-state") retireDisabledStateChoices(choices, change);
  const selectedIntegrations = Object.values(libraryIntegrationCatalog.integrations).filter((entry) =>
    ["add-feature", "configure-library"].includes(change.kind) && change.decisions?.[entry.decision] === entry.value);
  for (const selectedIntegration of selectedIntegrations) {
    const prerequisites = integrationPrerequisiteExtensions(selectedIntegration);
    if (prerequisites.length) feature.extensions ??= {};
    for (const id of prerequisites) {
      if (change.extensions?.[id] === false) {
        throw new TypeError(`Selecting "${selectedIntegration.value}" requires the ${id} extension to remain enabled for this feature.`);
      }
      feature.extensions[id] = true;
    }
  }
  // Adding an instance with inherited choices does not materialize default selections.
  if (repositoryScope) {
    next.architecture = choices;
  } else if (Object.keys(feature).length) next.architecture.features = { ...next.architecture.features, [change.feature]: feature };
  if (change.policy !== undefined) {
    mapping(change.policy, "change.policy", ["rules", "ignores", "tools"]);
    if (change.policy.rules !== undefined) next.rules = patchMapping(next.rules, change.policy.rules, "change.policy.rules");
    if (change.policy.ignores !== undefined) next.ignores = structuredClone(change.policy.ignores);
    if (change.policy.tools !== undefined) {
      mapping(change.policy.tools, "change.policy.tools", ["eslint", "typecheck", "knip"]);
      next.tools = { ...next.tools };
      for (const [provider, value] of Object.entries(change.policy.tools)) {
        mapping(value, `change.policy.tools.${provider}`, ["enabled"]);
        next.tools[provider] = { ...next.tools[provider], ...value };
      }
    }
  }
  const featureNames = new Set(Object.keys(next.architecture.features ?? {}));
  if (!repositoryScope && change.kind === "add-feature") featureNames.add(change.feature);
  next.architecture = materializeArchitecture(next.architecture, { featureNames: [...featureNames] });
  return { supported, contract: next };
}

function differences(before, after, prefix = "") {
  if (canonicalJson(before) === canonicalJson(after)) return [];
  if (before && after && typeof before === "object" && typeof after === "object" && !Array.isArray(before) && !Array.isArray(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
      .flatMap((key) => differences(before[key], after[key], prefix ? `${prefix}.${key}` : key));
  }
  return [{ field: prefix, before: before ?? null, after: after ?? null }];
}

function recordChanges(before, after, key = "id") {
  const left = new Map(before.map((entry) => [entry[key], entry]));
  const right = new Map(after.map((entry) => [entry[key], entry]));
  return [...new Set([...left.keys(), ...right.keys()])].sort().flatMap((id) =>
    canonicalJson(left.get(id)) === canonicalJson(right.get(id)) ? [] : [{ [key]: id, before: left.get(id) ?? null, after: right.get(id) ?? null }]);
}

function structure(nodes, featurePath) {
  return nodes.filter((node) => (node.path === featurePath || node.path.startsWith(`${featurePath}/`)) && node.presence !== "illustrative" && node.contentKind !== "example")
    .map(({ path, nodeId, kind, role, module, presence, open, allowFiles, requirement }) =>
      ({ path, nodeId, kind, role, module: module ?? null, presence, open, allowFiles, requirement: requirement ?? null }));
}

/** Browser-safe comparison of intent and observations; no checks or filesystem writes. */
export function compareArchitectureChange({ contract, change, observation = { entries: [], imports: [], limitations: [] }, paths: requestedPaths } = {}) {
  const proposal = proposeArchitectureContract(contract, change);
  const paths = requestedPaths ?? (contract?.applications
    ? resolveApplicationPaths(contract.applications, contract.paths ?? {}, { allowResolved: true })
    : contract?.paths);
  const repositoryScope = change.scope?.kind === "repository";
  const applicationScope = change.scope?.kind === "application";
  const referenceFeature = repositoryScope || applicationScope ? Object.keys(contract.architecture.features ?? {})[0] ?? "repoatlas" : change.feature;
  const before = createReferenceArchitecture({ architecture: contract.architecture, paths, featureName: referenceFeature });
  const after = createReferenceArchitecture({ architecture: proposal.contract.architecture, paths, featureName: referenceFeature });
  const featurePath = change.kind === "configure-tests"
    ? proposal.clientTesting.root
    : repositoryScope ? `${paths?.source ?? "src"}/app` : after.nodes.find((node) => node.role === "feature" && !node.template).path;
  const stateOwner = repositoryScope || applicationScope ? "repository" : change.feature;
  if (["configure-state", "configure-library"].includes(change.kind) && proposal.contract.scaffolding?.selection?.excluded) {
    proposal.contract.scaffolding.selection.excluded = proposal.contract.scaffolding.selection.excluded.filter((entry) => {
      if (entry.owner !== stateOwner) return true;
      const node = after.nodes.find((candidate) => candidate.nodeId === entry.nodeId && candidate.owner === entry.owner);
      return !node || !getSeedExclusionReason(node, after);
    });
  }
  if (["configure-library", "configure-state"].includes(change.kind)) {
    const examples = proposal.contract.scaffolding?.selection?.examples;
    if (Array.isArray(examples)) {
      const retiredExamples = new Set(Object.values(libraryIntegrationCatalog.integrations).filter((integration) =>
        integration.seed?.example && before.decisionRecord.some((record) => record.id === integration.decision &&
          record.active && record.value === integration.value) && !after.decisionRecord.some((record) => record.id === integration.decision &&
          record.active && record.value === integration.value)).map((integration) => integration.seed.example));
      if (retiredExamples.size) {
        proposal.contract.scaffolding.selection.examples = examples.filter((entry) =>
          entry.owner !== stateOwner || !retiredExamples.has(entry.id));
      }
    }
  }
  if (change.kind === "organize-api" && !after.extensionRecord.some((entry) => entry.id === "backend-integration" && entry.enabled)) {
    throw new TypeError("organize-api requires backend-integration to be enabled for the selected feature.");
  }
  const activeIntegrations = Object.values(libraryIntegrationCatalog.integrations).filter((integration) =>
    after.decisionRecord.some((entry) => entry.id === integration.decision && entry.active && entry.value === integration.value));
  if (change.kind === "configure-library" && activeIntegrations.length) {
    for (const id of activeIntegrations.flatMap((integration) => integrationPrerequisiteExtensions(integration))) {
      if (!after.extensionRecord.some((entry) => entry.id === id && entry.enabled)) {
        throw new TypeError(`configure-library with ${activeIntegrations.map((entry) => entry.label).join(", ")} requires ${id} to be enabled for the selected feature.`);
      }
    }
  }
  const baseline = change.kind === "add-feature" ? [] : before.nodes;
  const boundaries = recordChanges(structure(baseline, featurePath), structure(after.nodes, featurePath), "path");
  const selection = normalizeScaffolding(proposal.contract.scaffolding ?? contract.scaffolding).selection;
  // Scaffolding preferences for inactive variants remain persisted; they do not
  // introduce paths into a migration or require a configuration write in advance.
  const localSelection = selectActiveSeedSelection(after, selection);
  if (["organize-api", "configure-state"].includes(change.kind)) localSelection.examples = [];
  const integrationModules = new Set(activeIntegrations.flatMap((integration) => [
    integration.module,
    ...integrationPrerequisiteExtensions(integration).map((id) => catalog.extensions[id]?.module).filter(Boolean),
  ]));
  const integrationRoles = new Set();
  for (const integration of activeIntegrations) {
    const decision = after.decisionRecord.find((entry) => entry.id === integration.decision && entry.active && entry.value === integration.value);
    const option = catalog.decisions[integration.decision]?.options[decision?.value];
    for (const module of option?.affects ?? []) integrationModules.add(module);
    for (const role of option?.requiresLayers ?? []) integrationRoles.add(role);
  }
  for (const [id, enabled] of Object.entries(change.extensions ?? {})) {
    if (enabled && catalog.extensions[id]?.module) integrationModules.add(catalog.extensions[id].module);
  }
  const requirements = getArchitectureSeedPlan(after, {
    includeRoots: ["packages", "tests"].filter((role) => paths?.[role]), selection: localSelection,
  }).entries.filter((entry) => (change.kind !== "configure-state" ||
    (repositoryScope ? entry.owner === "repository" : entry.owner === change.feature)) &&
    (change.kind === "add-feature" || (entry.required && (
    (change.kind === "organize-api" && entry.module === "backend-integration") ||
    (change.kind === "configure-state" && (catalog.modules[entry.module]?.state || entry.module === "ui" || repositoryScope && entry.module === "global-state")) ||
    (change.kind === "configure-library" && (integrationModules.has(entry.module) || integrationRoles.has(entry.role)))
  ))));
  const libraryDecision = change.kind === "configure-library" ? Object.keys(change.decisions ?? {})[0] : null;
  const stateInventory = (reference) => reference.nodes.filter((node) => node.statePolicy && node.contentKind !== "example" &&
      (repositoryScope ? node.owner === "repository" && node.module === "global-state" : node.owner === change.feature))
    .map(({ nodeId, path, kind, role, statePolicy }) => ({ nodeId, path, kind, role, ...statePolicy }));
  const stateChange = change.kind === "configure-state" || change.kind === "configure-library" && catalog.modules[catalog.decisions[libraryDecision].module]?.state || change.kind === "add-feature" && stateInventory(after).length > 0
    ? { apiVersion: "repoatlas.state-change/v1", before: change.kind === "add-feature" ? [] : stateInventory(before), after: stateInventory(after) } : null;
  if (stateChange && proposal.contract.scaffolding?.selection?.examples) {
    proposal.contract.scaffolding.selection.examples = proposal.contract.scaffolding.selection.examples.filter((entry) =>
      entry.owner !== stateOwner || !catalog.examples[entry.id]?.requiresDecisions ||
      Object.entries(catalog.examples[entry.id].requiresDecisions).every(([id, values]) => after.decisionRecord.some((choice) => choice.id === id && choice.active && values.includes(choice.value))));
  }
  return {
    apiVersion: "repoatlas.architecture-change/v1",
    supported: proposal.supported,
    ...(stateChange ? { stateChange } : {}),
    change: structuredClone(change),
    scope: { kind: applicationScope ? "application" : repositoryScope ? "repository" : "feature",
      ...(applicationScope ? { application: change.scope.application } : repositoryScope ? {} : { feature: change.feature }),
      path: featurePath, module: change.kind === "configure-tests" ? "tests" : repositoryScope ? "global-state" : change.kind === "organize-api" ? "backend-integration" : change.kind === "configure-library" ? catalog.decisions[libraryDecision].module : "feature" },
    targetContract: proposal.contract,
    choices: {
      explicit: differences(repositoryScope ? { decisions: contract.architecture.decisions, extensions: contract.architecture.extensions } : contract.architecture.features?.[change.feature] ?? {},
        repositoryScope ? { decisions: proposal.contract.architecture.decisions, extensions: proposal.contract.architecture.extensions } : proposal.contract.architecture.features?.[change.feature] ?? {},
        repositoryScope ? "architecture" : `architecture.features.${change.feature}`),
      effective: recordChanges(before.decisionRecord, after.decisionRecord),
      extensions: recordChanges(before.extensionRecord, after.extensionRecord),
      presets: recordChanges(before.presetRecord, after.presetRecord, "module"),
    },
    boundaries,
    moduleBoundaries: { before: structure(before.nodes, featurePath).filter((node) => node.module === "backend-integration"),
      after: structure(after.nodes, featurePath).filter((node) => node.module === "backend-integration") },
    policies: { bindings: recordChanges(before.policyBindings, after.policyBindings), analysis: "not-run" },
    requirements,
    observation: structuredClone(observation),
  };
}
