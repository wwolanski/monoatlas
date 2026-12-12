import { createConfig } from "#src/features/analysis/infrastructure/adapters/out/eslint/create-config.js";
import { loadWorkspaceCustomization } from "#src/features/analysis/infrastructure/adapters/out/extensions/load-extension.js";
import { loadConfig } from "#src/features/configuration/infrastructure/adapters/out/load-config.js";

const { extension } = await loadWorkspaceCustomization(process.cwd());
const config = loadConfig(process.cwd());

export default createConfig({ config, extension });
