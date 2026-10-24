import { loadWorkspaceCustomization } from "#src/infrastructure/extensions/load-extension.js";
import { createConfig } from "#src/infrastructure/eslint/create-config.js";
import { loadConfig } from "#src/infrastructure/configuration/load-config.js";

const { extension } = await loadWorkspaceCustomization(process.cwd());
const config = loadConfig(process.cwd());

export default createConfig({ config, extension });
