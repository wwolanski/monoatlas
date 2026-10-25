import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const forbiddenPackageDependency = defineMessage({
  code: "BOUNDARY-018",
  subject: "dependency-edge",
  summary: "{{sourcePackage}} depends on {{targetPackage}}, which is outside its allowed package dependencies.",
  reason: "This package declares an explicit dependency allowlist in packagePolicy.packages.",
  fix: "Move the required contract to an allowed package, or update allowedDependencies when the architecture intentionally permits this dependency.",
  tags: ["packages", "dependencies"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/allowed-package-dependencies", file: "src/infrastructure/eslint/rules/architecture/package-boundaries.js" }],
});
