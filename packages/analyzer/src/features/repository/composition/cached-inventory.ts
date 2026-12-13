import path from "node:path";

import { discoverWorkspaceInventory } from "#src/features/repository/composition/operations/workspace.js";
import type { AnalysisCache } from "#src/features/repository/infrastructure/observation/analysis-cache.types.js";
import type { WorkspaceInventory } from "#src/features/repository/infrastructure/observation/workspace-inventory.types.js";

/** Keep non-enumerable working data out of reports and provider IPC on hits too. */
export function discoverCachedInventory(context: Parameters<typeof discoverWorkspaceInventory>[0], cache?: AnalysisCache | null): WorkspaceInventory {
  if (!cache || context.visiblePath) return discoverWorkspaceInventory(context);
  const stored = cache.get<{inventory: WorkspaceInventory; assetFiles?: string[]; testingFiles?: WorkspaceInventory["testingFiles"]}>("inventory", cache.inventorySnapshot);
  if (stored) {
    const { inventory, assetFiles, testingFiles } = stored;
    Object.defineProperty(inventory, "assetFiles", { value: assetFiles });
    if (testingFiles) Object.defineProperty(inventory, "testingFiles", { value: testingFiles });
    return inventory;
  }
  // Local script resolution depends on the directory layout. Keep direct
  // links for unchanged files and recompute transitive fingerprints on every edit.
  type Dependencies = NonNullable<Parameters<typeof discoverWorkspaceInventory>[0]["scriptDependencies"]>;
  const prior = cache.get<{ modules: Map<string, string>; links: Dependencies }>("script-links", cache.layout);
  const scriptDependencies: Dependencies = new Map();
  if (prior) for (const [filename, facts] of prior.links) {
    const file = path.relative(context.root, filename).split(path.sep).join("/");
    const hash = cache.modules.get(file);
    if (hash && prior.modules.get(file) === hash) scriptDependencies.set(filename, facts);
  }
  const inventory = discoverWorkspaceInventory({ ...context, observeScript: cache.observeScript, scriptDependencies });
  if (!inventory.issues.length && scriptDependencies.size) {
    cache.put("script-links", cache.layout, { modules: cache.modules, links: scriptDependencies });
  }
  if (!inventory.issues.length) cache.put("inventory", cache.inventorySnapshot, {
    inventory, assetFiles: inventory.assetFiles, testingFiles: inventory.testingFiles,
  });
  return inventory;
}
