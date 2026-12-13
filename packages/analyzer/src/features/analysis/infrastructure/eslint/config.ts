import { createConfig } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import { loadWorkspaceCustomization } from "#src/features/analysis/infrastructure/extensions/load-extension.js";
import { loadConfig } from "#src/features/configuration/node.js";

const { extension } = await loadWorkspaceCustomization(process.cwd());
const config = loadConfig(process.cwd());

export const eslintConfig = createConfig({ config, extension });
