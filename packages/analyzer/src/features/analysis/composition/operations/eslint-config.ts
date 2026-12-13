import { createConfig } from "#src/features/analysis/composition/operations/create-config.js";
import { loadWorkspaceCustomization } from "#src/features/analysis/composition/operations/extensions.js";
import { loadConfig } from "#src/features/configuration/node.js";

const { extension } = await loadWorkspaceCustomization(process.cwd());
const config = loadConfig(process.cwd());

export const eslintConfig = createConfig({ config, extension });
