import { defineMessage } from "../define-message.js";

export const publicInfrastructureExport = defineMessage({
  code: "ARCH-008",
  summary: "Module public API must not expose Infrastructure.",
  reason: "Infrastructure is a private implementation detail of the module.",
  fix: "Export an Application/Domain contract or a higher-level module operation instead. Keep the Infrastructure implementation private.",
  executors: [
    {
      kind: "eslint-plugin",
      plugin: "eslint-plugin-boundaries",
      rule: "boundaries/dependencies",
      file: "eslint.config.js",
    },
  ],
});
