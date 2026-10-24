import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const reactPlatform = defineMessage({
  code: "DEPS-007",
  summary: "The application package must use the supported React runtime.",
  reason:
    "RepoAtlas currently supports React applications. Keeping React and React DOM declared in the application package makes the UI platform explicit and reproducible.",
  fix:
    "Declare react and react-dom in the package that owns paths.source using the supported version range, then install that package's dependencies.",
  capability: "project.ui.react-runtime",
  certainty: "deterministic",
  tags: ["dependencies", "ui-platform", "react"],
  executors: [
    {
      provider: "repoatlas",
      integration: "native",
      rule: "react-platform",
      file: "src/infrastructure/repository/checks/react-platform.js",
    },
  ],
});
