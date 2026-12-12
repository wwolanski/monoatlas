import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const reactPlatformRules = {
  matchingRuntimeVersions: defineMessage({
    code: "DEPS-013",
    family: "DEPS",
    subject: "package-manifest",
    summary: "Installed React and React DOM must have exactly the same version.",
    reason: "React and its DOM renderer must use matching releases to keep the supported UI runtime consistent.",
    fix: "Install the same exact React and React DOM version in the package that owns paths.source.",
    capability: "project.ui.react-runtime",
    certainty: "deterministic",
    tags: ["dependencies", "ui-platform", "react"],
    executors: [{ provider: "monoatlas", integration: "native", rule: "react-platform", file: "src/features/analysis/infrastructure/adapters/out/checks/react-platform.js" }],
  }),
};
