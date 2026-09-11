import { defineMessage } from "../../src/registry/define-message.js";

export const canvasUiToLegacyIo = defineMessage({
  code: "ARCH-RS-5",
  summary: "Canvas UI must not depend directly on legacy I/O modules.",
  reason:
    "Presentation code must reach PSD/project-file operations through Application instead of bypassing the feature boundary.",
  fix: "Call a Canvas Application operation or introduce an Application port implemented by the I/O adapter.",
  executors: [
    {
      kind: "eslint-plugin",
      plugin: "eslint-plugin-boundaries",
      rule: "boundaries/dependencies",
      file: "eslint.config.js",
    },
  ],
});
