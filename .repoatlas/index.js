import { defineMessage, defineRepoExtension } from "@repoatlas/analyzer/extension";
import globals from "globals";

import { architectureChecks, architectureRegistry } from "./rules/architecture/checks.js";
import webFeatureIsolation from "./rules/web-feature-isolation.js";

const webFeatureIsolationMessage = defineMessage({
  code: "WEB-001",
  family: "BOUNDARY",
  subject: "dependency-edge",
  summary: "Web features must not depend directly on other web features.",
  reason:
    "Direct feature dependencies couple independently owned behavior and make route composition harder to change. Public indexes do not remove that dependency.",
  details: [
    "Scope: imports originating in apps/web/src/features/**. App composition and imports outside this scope are unaffected.",
    "Static imports, re-exports, and literal dynamic imports or require() calls count as dependencies, including type-only imports.",
  ],
  fix:
    "Compose features in apps/web/src/app/routes and pass data or render slots inward. Keep each feature's behavior in its owning feature. Share only contracts that are independent of all features in shared/.",
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "This repository-specific web feature boundary is independent of the generated architecture catalog." },
    inputs: [
      { path: "apps/web/src/features/**", role: "source-scope", description: "Owns the web features whose dependency edges are checked." },
      { path: "import and re-export specifiers", role: "checker-facts", description: "Static and literal dynamic specifiers identify dependencies and their target feature." },
    ],
  },
  executors: [
    {
      provider: "repoatlas-custom",
      integration: "custom-eslint-rule",
      rule: "repoatlas-custom/web-feature-isolation",
      file: ".repoatlas/rules/web-feature-isolation.js",
    },
  ],
});

export default defineRepoExtension({
  name: "repository-custom-rules",
  registry: { architecture: architectureRegistry, web: { featureIsolation: webFeatureIsolationMessage } },
  rules: {
    "web-feature-isolation": {
      ruleId: "WEB-001",
      rule: webFeatureIsolation,
      oxlintModule: ".repoatlas/rules/web-feature-isolation.js",
      files: ["apps/web/src/features/**/*.{js,jsx,ts,tsx}"],
    },
  },
  checks: architectureChecks,
  extendConfig: ({ config }) => [
    ...config,
    {
      files: ["**/*.{js,jsx,mjs,cjs}"],
      rules: { "no-unused-vars": ["error", { args: "after-used", caughtErrors: "all" }] },
    },
    {
      files: ["docs/archive/**/*.mjs"],
      languageOptions: { globals: globals.node },
    },
  ],
});
