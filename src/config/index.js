import { loadWorkspaceCustomization } from "#src/workspace/workspace.js";
import { validateRepositoryLayout } from "#src/config/validate-layout.js";
import { createConfig } from "#src/config/create-config.js";
import { loadConfig } from "#src/config/load-config.js";

const { extension } = await loadWorkspaceCustomization(process.cwd());
const config = loadConfig(process.cwd());

export default createConfig({ config, extension });

export {
  createConfig,
  loadConfig,
  loadWorkspaceCustomization,
  validateRepositoryLayout,
};
