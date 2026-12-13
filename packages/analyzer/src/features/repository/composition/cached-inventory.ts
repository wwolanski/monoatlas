import type { AnalysisCache } from "#src/features/repository/infrastructure/observation/analysis-cache.js";
import type { WorkspaceInventory } from "#src/features/repository/infrastructure/observation/workspace-inventory.js";
import { discoverWorkspaceInventory } from "#src/features/repository/infrastructure/observation/workspace-inventory.js";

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
  const inventory = discoverWorkspaceInventory({ ...context, observeScript: cache.observeScript });
  if (!inventory.issues.length) cache.put("inventory", cache.inventorySnapshot, {
    inventory, assetFiles: inventory.assetFiles, testingFiles: inventory.testingFiles,
  });
  return inventory;
}
