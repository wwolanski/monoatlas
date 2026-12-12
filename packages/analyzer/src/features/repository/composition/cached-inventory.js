import { discoverWorkspaceInventory } from "#src/features/repository/infrastructure/adapters/out/workspace-inventory.js";

/** Keep non-enumerable working data out of reports and provider IPC on hits too. */
export function discoverCachedInventory(context, cache) {
  if (!cache || context.visiblePath) return discoverWorkspaceInventory(context);
  const stored = cache.get("inventory", cache.inventorySnapshot);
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
