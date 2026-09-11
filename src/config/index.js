import { createKukla2dConfig } from "../../repo-specific/kukla2d.js";

import { loadConfig } from "./load-config.js";

const config = loadConfig();

export default createKukla2dConfig({
  ...config,
  includeRepoSpecific: config.repoSpecific.preset === "kukla2d",
});

export { loadConfig };

