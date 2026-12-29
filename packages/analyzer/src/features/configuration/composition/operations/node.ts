import fs from "node:fs";

import { parseDocument } from "yaml";

import { authoredConfigurationPath } from "#src/features/architecture/index.js";
import type { BoundOperation } from "#src/features/configuration/composition/operations/operation.types.js";
import { configurationFileForPathWith, loadConfigurationFilesWith, patchConfigurationFilesWith, readConfigurationFilesWith } from "#src/features/configuration/infrastructure/files/configuration-files.js";
import { inspectConfigurationLayoutWith, migrateConfigurationLayoutWith } from "#src/features/configuration/infrastructure/files/configuration-layout.js";
import { migrateConfigurationV4With } from "#src/features/configuration/infrastructure/files/configuration-v4-migration.js";
import { loadConfigWith, readConfiguration, readRepositoryConfigWith } from "#src/features/configuration/infrastructure/files/load-config.js";
import { inspectPath, validateRepositoryLayoutWith } from "#src/features/configuration/infrastructure/files/validate-layout.js";

export const configurationFileForPath: BoundOperation<typeof configurationFileForPathWith> = configurationFileForPathWith.bind(undefined, authoredConfigurationPath);
export const loadConfigurationFiles: BoundOperation<typeof loadConfigurationFilesWith> = loadConfigurationFilesWith.bind(undefined, fs);
export const inspectConfigurationLayout: BoundOperation<typeof inspectConfigurationLayoutWith> = inspectConfigurationLayoutWith.bind(undefined, loadConfigurationFiles);
export const migrateConfigurationV4: BoundOperation<typeof migrateConfigurationV4With> = migrateConfigurationV4With.bind(undefined, loadConfigurationFiles);
export const migrateConfigurationLayout: BoundOperation<typeof migrateConfigurationLayoutWith> = migrateConfigurationLayoutWith.bind(undefined, loadConfigurationFiles);
export const readConfigurationFiles: BoundOperation<typeof readConfigurationFilesWith> = readConfigurationFilesWith.bind(undefined, parseDocument);
export const patchConfigurationFiles: BoundOperation<typeof patchConfigurationFilesWith> = patchConfigurationFilesWith.bind(undefined, readConfigurationFiles);
export const loadConfig = loadConfigWith.bind(undefined, readConfiguration);
export const readRepositoryConfig = readRepositoryConfigWith.bind(undefined, readConfiguration);
export const validateRepositoryLayout: BoundOperation<typeof validateRepositoryLayoutWith> = validateRepositoryLayoutWith.bind(undefined, inspectPath);
