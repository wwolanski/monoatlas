import { loadWorkspaceCustomization } from "../workspace/workspace.js";
import { validateRepositoryLayout } from "./validate-layout.js";
import { createConfig } from "./create-config.js";
import { loadConfig } from "./load-config.js";

const { extension } = await loadWorkspaceCustomization(process.cwd());
const config = loadConfig(process.cwd());

export default createConfig({ config, extension });

export {
  createConfig,
  loadConfig,
  loadWorkspaceCustomization,
  validateRepositoryLayout,
};
