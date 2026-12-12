import fs from "node:fs";
import path from "node:path";

import { libraryIntegrationCatalog, resolveLibraryIntegrations } from "#src/features/architecture/domain/library-integrations.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";

const nodeSettings = (nodes) => nodes.map(({ nodeId, path, role, module, kind, open, allowFiles }) =>
  ({ nodeId, path, role, module: module ?? null, kind, open, allowFiles }));

/** Observe repository feature directories and project their active integrations. */
export function repositoryLibraryIntegrations({ root, architecture, paths, catalog = libraryIntegrationCatalog }) {
  if (!architecture || typeof paths.features !== "string") return [];
  const names = new Set(Object.keys(architecture.features ?? {}));
  try {
    for (const entry of fs.readdirSync(path.resolve(root, paths.features), { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) names.add(entry.name);
    }
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  }
  const references = new Map();
  for (const name of [...names].sort()) {
    try {
      references.set(name, createReferenceArchitecture({ architecture, paths, featureName: name }));
    } catch (error) {
      if (Object.hasOwn(architecture.features ?? {}, name)) throw error;
      // Invalid inventoried names are diagnosed by the structural checker.
    }
  }
  const fallback = references.values().next().value ?? createReferenceArchitecture({ architecture, paths, featureName: "reference" });
  const repositoryNodes = nodeSettings(fallback.nodes.filter((node) => node.owner === "repository"));
  const selections = new Map([...references].map(([name, reference]) =>
    [name, new Set(resolveLibraryIntegrations(reference, { catalog }).map((entry) => entry.id))]));
  return Object.entries(catalog.integrations).map(([id, definition]) => {
    const features = Object.fromEntries([...references].map(([name, reference]) => [name, {
      active: definition.scope === "feature" && selections.get(name).has(id),
      value: reference.decisionRecord.find((record) => record.id === definition.decision)?.value ?? "none",
      nodes: nodeSettings(reference.nodes),
    }]));
    return {
      integration: structuredClone({ ...definition, id }),
      features,
      activeFeatures: [...references.keys()].filter((name) => features[name].active),
      repositoryActive: definition.scope === "repository" &&
        resolveLibraryIntegrations(fallback, { catalog }).some((entry) => entry.id === id),
      repositoryNodes: structuredClone(repositoryNodes),
    };
  });
}
