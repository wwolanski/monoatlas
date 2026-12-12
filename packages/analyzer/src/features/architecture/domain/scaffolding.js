import catalog from "#src/features/architecture/domain/decision-catalog.json" with { type: "json" };
import skeleton from "#src/features/architecture/domain/decision-skeleton.json" with { type: "json" };
import { assertFeatureName } from "#src/features/architecture/domain/feature-name.js";
import { normalizeSeedRuntime } from "#src/features/architecture/domain/seed-runtime.js";
import { getSeedExclusionReason } from "#src/features/architecture/domain/seed-selection.js";

const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;

export function mapping(value, field, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${field} must be a mapping.`);
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw new TypeError(`${field} has unknown field "${key}".`);
}

export function featureName(value, field) {
  return assertFeatureName(value, `${field} must be a single feature name; reserved names are not allowed.`);
}

function authoredNodes() {
  return [...skeleton, ...Object.values(catalog.sharedNodes ?? {}), ...Object.values(catalog.extensions).flatMap((entry) => entry.nodes),
    ...Object.entries(catalog.decisions).flatMap(([id, entry]) => Object.values(entry.options)
      .flatMap((option) => option.nodes.map((node) => ({ ...node, provenance: [{ kind: "decision", id }] })))),
    ...Object.values(catalog.examples ?? {}).flatMap((entry) => entry.nodes)];
}

/** Validate the persisted selection without inventing filesystem or library defaults. */
export function normalizeSeedSelection(value = {}) {
  mapping(value, "selection", ["starters", "excluded", "examples"]);
  if (value.starters !== undefined && typeof value.starters !== "boolean") throw new TypeError("selection.starters must be a boolean.");
  return { starters: value.starters ?? true, ...Object.fromEntries(["excluded", "examples"].map((group) => {
    const entries = value[group] === undefined ? [] : value[group];
    if (!Array.isArray(entries)) throw new TypeError(`selection.${group} must be an array.`);
    const seen = new Set();
    const idKey = group === "excluded" ? "nodeId" : "id";
    return [group, entries.map((entry) => {
      mapping(entry, `selection.${group}[]`, [idKey, "owner"]);
      if (typeof entry[idKey] !== "string" || !/^[a-z][a-z0-9.-]*$/.test(entry[idKey])) throw new TypeError(`selection.${group} requires a catalog ${idKey}.`);
      if (entry.owner !== "repository") featureName(entry.owner, `selection.${group}.owner`);
      if (group === "examples" && entry.owner === "repository") throw new TypeError("Examples need a feature owner.");
      if (group === "excluded") {
        const nodes = authoredNodes().filter((node) => node.nodeId === entry.nodeId);
        if (!nodes.length) throw new TypeError(`Unknown seed node "${entry.nodeId}".`);
        if (!nodes.some((node) => (node.owner === "repository") === (entry.owner === "repository"))) throw new TypeError(`Invalid owner for seed node "${entry.nodeId}".`);
        for (const node of nodes) {
          const reason = getSeedExclusionReason(node);
          if (reason) throw new TypeError(reason);
        }
      } else if (!Object.hasOwn(catalog.examples ?? {}, entry.id)) throw new TypeError(`Unknown seed example "${entry.id}".`);
      const key = `${entry.owner}:${entry[idKey]}`;
      if (seen.has(key)) throw new TypeError(`Duplicate selection.${group} entry: ${key}.`);
      seen.add(key);
      return { [idKey]: entry[idKey], owner: entry.owner };
    }).sort((left, right) => lexical(`${left.owner}:${left[idKey]}`, `${right.owner}:${right[idKey]}`))];
  })) };
}

export function normalizeScaffolding(value = { version: 1 }) {
  mapping(value, "scaffolding", ["version", "selection", "runtime"]);
  if (value.version !== 1) throw new TypeError("scaffolding.version must be 1.");
  return { version: 1, selection: normalizeSeedSelection(value.selection), runtime: normalizeSeedRuntime(value.runtime) };
}
