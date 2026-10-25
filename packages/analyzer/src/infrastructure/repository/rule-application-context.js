import fs from "node:fs";
import path from "node:path";
import { createReferenceArchitecture } from "#src/domain/architecture/reference.js";
import { assertFeatureName } from "#src/domain/architecture/feature-name.js";

/** Discover owners only. No source parser or extension is loaded for this contract. */
export function ruleApplicationReferences(config) {
  if (!config.architecture?.profile) return [];
  const reference = createReferenceArchitecture({ architecture: config.architecture, paths: config.paths, featureName: "reference" });
  const root = reference.nodes.find((node) => node.role === "features")?.path;
  const owners = new Set(Object.keys(config.architecture.features ?? {}));
  if (root) {
    const directory = path.resolve(config.root, root);
    if (fs.existsSync(directory)) for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      // Invalid filesystem names remain findings of STRUCTURE-002. They cannot
      // contribute a representable owner to the resolved application contract.
      try { assertFeatureName(entry.name); } catch { continue; }
      owners.add(entry.name);
    }
  }
  if (owners.size) return [...owners].sort().map((featureName) => createReferenceArchitecture({ architecture: config.architecture, paths: config.paths, featureName }));
  // Repository-only execution must not invent a feature owner.
  return [{ ...reference, moduleRecord: reference.moduleRecord.map((module) => module.scope === "feature" ? { ...module, enabled: false } : module), nodes: reference.nodes.filter((node) => node.owner === "repository") }];
}
