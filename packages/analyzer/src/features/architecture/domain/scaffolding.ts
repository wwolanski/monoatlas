import { isArray } from "#src/features/architecture/domain/array-validation.js";
import { catalog, skeleton } from "#src/features/architecture/domain/catalog-data.js";
import { assertFeatureName } from "#src/features/architecture/domain/feature-name.js";
import type { SeedSelection } from "#src/features/architecture/domain/seed-model.types.js";
import { normalizeSeedRuntime } from "#src/features/architecture/domain/seed-runtime.js";
import { getSeedExclusionReason } from "#src/features/architecture/domain/seed-selection.js";

const lexical = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

export function mapping(value: unknown, field: string, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || isArray(value)) throw new TypeError(`${field} must be a mapping.`);
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw new TypeError(`${field} has unknown field "${key}".`);
}

export function featureName(value: unknown, field: string): string {
  return assertFeatureName(value, `${field} must be a single feature name; reserved names are not allowed.`);
}

function authoredNodes() {
  return [...skeleton, ...Object.values(catalog.sharedNodes ?? {}), ...Object.values(catalog.extensions).flatMap((entry) => entry.nodes),
    ...Object.entries(catalog.decisions).flatMap(([id, entry]) => Object.values(entry.options)
      .flatMap((option) => option.nodes.map((node) => ({ ...node, provenance: [{ kind: "decision", id }] })))),
    ...Object.values(catalog.examples ?? {}).flatMap((entry) => entry.nodes)];
}

/** Validate the persisted selection without inventing filesystem or library defaults. */
export function normalizeSeedSelection(value: unknown = {}): SeedSelection {
  mapping(value, "selection", ["starters", "storage", "excluded", "examples"]);
  if (value.starters !== undefined && typeof value.starters !== "boolean") throw new TypeError("selection.starters must be a boolean.");
  const storage = value.storage === undefined ? [] : value.storage;
  if (!isArray(storage)) throw new TypeError("selection.storage must be an array.");
  const seenStorage = new Set<string>();
  const normalizedStorage = storage.map((item) => {
    mapping(item, "selection.storage[]", ["owner", "enabled"]);
    if (typeof item.enabled !== "boolean") throw new TypeError("selection.storage[].enabled must be a boolean.");
    const owner = item.owner === "repository" ? item.owner : featureName(item.owner, "selection.storage[].owner");
    if (owner === "repository") throw new TypeError("selection.storage requires a feature owner.");
    if (seenStorage.has(owner)) throw new TypeError(`Duplicate selection.storage entry for "${owner}".`);
    seenStorage.add(owner);
    return { owner, enabled: item.enabled };
  }).sort((left, right) => lexical(left.owner, right.owner));
  const normalizeEntries = (group: "excluded" | "examples", idKey: "nodeId" | "id") => {
    const entries = value[group] === undefined ? [] : value[group];
    if (!isArray(entries)) throw new TypeError(`selection.${group} must be an array.`);
    const seen = new Set();
    return entries.map((entry) => {
      mapping(entry, `selection.${group}[]`, [idKey, "owner"]);
      if (typeof entry[idKey] !== "string" || !/^[a-z][a-z0-9.-]*$/.test(entry[idKey])) throw new TypeError(`selection.${group} requires a catalog ${idKey}.`);
      const owner = entry.owner === "repository" ? entry.owner : featureName(entry.owner, `selection.${group}.owner`);
      const id = entry[idKey];
      if (group === "examples" && entry.owner === "repository") throw new TypeError("Examples need a feature owner.");
      if (group === "excluded") {
        const nodes = authoredNodes().filter((node) => node.nodeId === id);
        if (!nodes.length) throw new TypeError(`Unknown seed node "${id}".`);
        if (!nodes.some((node) => (node.owner === "repository") === (entry.owner === "repository"))) throw new TypeError(`Invalid owner for seed node "${id}".`);
        for (const node of nodes) {
          const reason = getSeedExclusionReason(node);
          if (reason) throw new TypeError(reason);
        }
      } else if (!Object.hasOwn(catalog.examples ?? {}, entry[idKey])) throw new TypeError(`Unknown seed example "${id}".`);
      const key = `${owner}:${id}`;
      if (seen.has(key)) throw new TypeError(`Duplicate selection.${group} entry: ${key}.`);
      seen.add(key);
      return { id, owner };
    }).sort((left, right) => lexical(`${left.owner}:${left.id}`, `${right.owner}:${right.id}`));
  };
  const normalizedExcluded = normalizeEntries("excluded", "nodeId").map(({ id, owner }) => ({ nodeId: id, owner }));
  const normalizedExamples = normalizeEntries("examples", "id").map(({ id, owner }) => ({ id, owner }));
  return { starters: value.starters ?? true, ...(normalizedStorage.length ? { storage: normalizedStorage } : {}),
    excluded: normalizedExcluded, examples: normalizedExamples };
}

export function normalizeScaffolding(value: unknown = { version: 1 }): { version: 1; selection: SeedSelection; runtime: "react-vite"; } {
  mapping(value, "scaffolding", ["version", "selection", "runtime"]);
  if (value.version !== 1) throw new TypeError("scaffolding.version must be 1.");
  return { version: 1 as const, selection: normalizeSeedSelection(value.selection), runtime: normalizeSeedRuntime(value.runtime) };
}
