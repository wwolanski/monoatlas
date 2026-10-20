import { architectureDecisionCatalog as catalog } from "#src/architecture/decisions.js";
import { createReferenceArchitecture } from "#src/architecture/reference.js";
import { getArchitectureSeedPlan } from "#src/architecture/seed-plan.js";
import { canonicalJson } from "#src/architecture/canonical-json.js";
import { normalizeScaffolding } from "#src/architecture/seed-project.js";
import { selectActiveSeedSelection } from "#src/architecture/seed-selection.js";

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

/** Change requests are data; they never contain commands or executable transforms. */
function proposeArchitectureContract(contract, change) {
  mapping(contract, "contract");
  mapping(change, "change", ["kind", "feature", "decisions", "extensions", "presets", "policy", "moves"]);
  if (typeof change.kind !== "string" || !change.kind) throw new TypeError("change.kind is required.");
  if (typeof change.feature !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(change.feature) ||
      ["__proto__", "constructor", "prototype"].includes(change.feature)) throw new TypeError("change.feature must be a single feature directory name.");
  if (!contract.architecture) throw new TypeError("Planning requires an existing feature-layered architecture contract.");
  const supported = ["add-feature", "organize-api"].includes(change.kind);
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
  for (const key of ["decisions", "extensions", "presets"]) {
    if (change[key] === undefined) continue;
    mapping(change[key], `change.${key}`);
    // Validate patch addresses before null removes them from the target contract.
    for (const id of Object.keys(change[key])) {
      if (!Object.hasOwn(catalog[key], id)) throw new TypeError(`change.${key} has unknown key "${id}".`);
      const definition = catalog[key][id];
      if (definition.scope !== "feature") throw new TypeError(`change.${key}.${id} is repository-scoped and cannot be overridden by a feature.`);
      if (change.kind === "organize-api" && definition.module !== "backend-integration") {
        throw new TypeError(`organize-api only changes feature-local backend-integration choices; "${id}" is outside that module.`);
      }
    }
    feature[key] = patchMapping(feature[key], change[key], `change.${key}`);
  }
  // Adding an instance with inherited choices does not materialize default selections.
  if (Object.keys(feature).length) next.architecture.features = { ...next.architecture.features, [change.feature]: feature };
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
export function compareArchitectureChange({ contract, change, observation = { entries: [], imports: [], limitations: [] }, paths = contract?.paths } = {}) {
  const proposal = proposeArchitectureContract(contract, change);
  const before = createReferenceArchitecture({ architecture: contract.architecture, paths, featureName: change.feature });
  const after = createReferenceArchitecture({ architecture: proposal.contract.architecture, paths, featureName: change.feature });
  const featurePath = after.nodes.find((node) => node.role === "feature" && !node.template).path;
  if (change.kind === "organize-api" && !after.extensionRecord.some((entry) => entry.id === "backend-integration" && entry.enabled)) {
    throw new TypeError("organize-api requires backend-integration to be enabled for the selected feature.");
  }
  const baseline = change.kind === "add-feature" ? [] : before.nodes;
  const boundaries = recordChanges(structure(baseline, featurePath), structure(after.nodes, featurePath), "path");
  const selection = normalizeScaffolding(contract.scaffolding).selection;
  // Scaffolding preferences for inactive variants remain persisted; they do not
  // introduce paths into a migration or require a configuration write in advance.
  const localSelection = selectActiveSeedSelection(after, selection);
  if (change.kind === "organize-api") localSelection.examples = [];
  const requirements = getArchitectureSeedPlan(after, {
    includeRoots: ["packages", "tests"].filter((role) => paths?.[role]), selection: localSelection,
  }).entries.filter((entry) => change.kind === "add-feature" || (entry.required && entry.module === "backend-integration"));
  return {
    apiVersion: "repoatlas.architecture-change/v1",
    supported: proposal.supported,
    change: structuredClone(change),
    scope: { feature: change.feature, path: featurePath, module: change.kind === "organize-api" ? "backend-integration" : "feature" },
    targetContract: proposal.contract,
    choices: {
      explicit: differences(contract.architecture.features?.[change.feature] ?? {}, proposal.contract.architecture.features?.[change.feature] ?? {}, `architecture.features.${change.feature}`),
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
