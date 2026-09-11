import { defineMessage } from "../define-message.js";

export const infrastructureToUi = defineMessage({
  code: "ARCH-010",
  summary: "Infrastructure must not depend on UI.",
  reason:
    "Technical adapters must remain independent of presentation code so dependencies continue to point inward.",
  fix: "Move presentation behavior to UI or expose an Infrastructure capability through an Application/Domain contract.",
  executors: [
    {
      kind: "eslint-plugin",
      plugin: "eslint-plugin-boundaries",
      rule: "boundaries/dependencies",
      file: "eslint.config.js",
    },
  ],
});
