import { defineMessage } from "#src/registry/define-message.js";

export const crossModuleDeepImport = defineMessage({
  code: "ARCH-007",
  summary: "Cross-module deep import is forbidden.",
  reason: "Other modules may access this module only through its public API.",
  fix: "Import the required symbol from the target module root entry point (index.ts). If it is not exported there, decide whether it should become part of the module's public API.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/config/create-config.js",
    },
  ],
});
