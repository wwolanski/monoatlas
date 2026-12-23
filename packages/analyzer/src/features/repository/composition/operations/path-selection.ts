import path from "node:path";

import { CONFIG_DIRECTORY, CONFIG_FILE_NAME } from "#src/features/configuration/index.js";
import { observeRepositorySelectionWith } from "#src/features/repository/application/observe-repository-selection.js";
import type { BoundOperation } from "#src/features/repository/composition/operations/operation.types.js";
import { requiredInventoryPathsWith } from "#src/features/repository/domain/inventory-paths.js";
import { observeRepositorySelectionAdapter } from "#src/features/repository/infrastructure/adapters/out/path-selection-adapter.js";
import { getRuleControl } from "#src/features/rules/controls.js";

export const observeRepositorySelection: BoundOperation<typeof observeRepositorySelectionWith> = observeRepositorySelectionWith.bind(undefined, observeRepositorySelectionAdapter);
export const requiredInventoryPaths: BoundOperation<typeof requiredInventoryPathsWith> = requiredInventoryPathsWith.bind(undefined, {
  join: (...paths) => path.posix.join(...paths),
  configDirectory: CONFIG_DIRECTORY,
  configFile: CONFIG_FILE_NAME,
  getRuleControl,
});
