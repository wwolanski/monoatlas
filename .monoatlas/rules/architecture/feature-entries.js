// Entries marked browser are safe to use in both environments.
// Consumers name a package facade or a layer and its owner (including the adapter group).
export const featureEntries = {
  "analysis/comparison": {
    environment: "browser",
    consumers: [
      "index", "public/architecture",
    ],
  },
  "analysis/eslint": {
    environment: "node",
    consumers: [
      "public/eslint",
    ],
  },
  "analysis/eslint-config": {
    environment: "node",
    consumers: [
      "public/eslint-config",
    ],
  },
  "analysis/executors": {
    environment: "browser",
    consumers: [
      "composition/inspection",
    ],
  },
  "analysis/extensions": {
    environment: "node",
    consumers: [
      "public/workspace",
    ],
  },
  "analysis/index": {
    environment: "node",
    consumers: [
      "composition/changes", "index",
    ],
  },
  "analysis/projects": {
    environment: "node",
    consumers: [
      "composition/changes", "composition/inspection", "composition/testing",
    ],
  },
  "analysis/providers": {
    environment: "node",
    consumers: [
      "public/providers",
    ],
  },
  "analysis/run-events": {
    environment: "browser",
    consumers: [
      "public/run-events",
    ],
  },
  "analysis/stages": {
    environment: "browser",
    consumers: [
      "composition/inspection",
    ],
  },
  "analysis/vitest": {
    environment: "node",
    consumers: [
      "composition/testing",
    ],
  },
  "architecture/catalogs": {
    environment: "browser",
    consumers: [
      "application/changes", "application/seed", "composition/analysis", "composition/seed", "domain/seed",
      "infrastructure/analysis/checks", "infrastructure/changes/repository", "infrastructure/repository", "infrastructure/seed/generation",
      "public/architecture",
    ],
  },
  "architecture/contracts": {
    environment: "browser",
    consumers: [
      "application/analysis", "application/seed", "composition/rules", "domain/analysis", "domain/rules",
      "infrastructure/analysis/eslint", "infrastructure/configuration", "infrastructure/repository",
      "infrastructure/seed/generation",
    ],
  },
  "architecture/index": {
    environment: "browser",
    consumers: [
      "application/analysis", "application/changes", "application/inspection", "application/seed",
      "application/testing", "composition/analysis", "composition/changes", "composition/configuration",
      "composition/inspection", "composition/repository", "composition/rules", "composition/seed",
      "composition/testing", "domain/changes", "domain/configuration", "domain/inspection",
      "domain/repository", "domain/seed", "domain/testing", "infrastructure/analysis/checks",
      "infrastructure/analysis/eslint", "infrastructure/changes/repository",
      "infrastructure/changes/workspace", "infrastructure/configuration", "infrastructure/inspection",
      "infrastructure/repository", "infrastructure/seed/generation", "infrastructure/seed/workspace",
      "infrastructure/testing/evidence", "infrastructure/testing/repository", "infrastructure/testing/runner",
      "public/architecture", "public/config", "public/testing",
    ],
  },
  "architecture/inspection": {
    environment: "browser",
    consumers: [
      "composition/analysis", "composition/changes", "composition/inspection", "public/architecture",
    ],
  },
  "architecture/policies": {
    environment: "browser",
    consumers: [
      "composition/analysis", "composition/changes", "composition/rules", "public/architecture",
    ],
  },
  "architecture/primitives": {
    environment: "browser",
    consumers: [
      "application/analysis", "application/changes", "application/seed", "application/testing",
      "composition/changes", "composition/inspection", "composition/seed", "domain/analysis", "domain/changes",
      "domain/configuration", "domain/inspection", "domain/rules", "domain/testing",
      "infrastructure/analysis/checks", "infrastructure/analysis/eslint", "infrastructure/analysis/repository",
      "infrastructure/analysis/typescript", "infrastructure/changes/workspace", "infrastructure/repository",
      "infrastructure/inspection", "infrastructure/seed/generation", "infrastructure/seed/workspace", "public/architecture",
    ],
  },
  "changes/comparison": {
    environment: "browser",
    consumers: [
      "public/architecture",
    ],
  },
  "changes/http": {
    environment: "node",
    consumers: [
      "public/http",
    ],
  },
  "changes/index": {
    environment: "node",
    consumers: [
      "index",
    ],
  },
  "changes/preview": {
    environment: "browser",
    consumers: [
      "composition/inspection", "public/architecture",
    ],
  },
  "changes/workspace": {
    environment: "node",
    consumers: [
      "public/workspace",
    ],
  },
  "configuration/index": {
    environment: "browser",
    consumers: [
      "application/changes", "composition/analysis", "composition/architecture", "composition/changes",
      "composition/inspection", "composition/repository", "composition/seed", "composition/testing",
      "infrastructure/analysis/checks", "infrastructure/analysis/eslint", "infrastructure/analysis/knip",
      "infrastructure/changes/workspace", "infrastructure/repository", "infrastructure/seed/workspace",
      "public/config",
    ],
  },
  "configuration/node": {
    environment: "node",
    consumers: [
      "composition/analysis", "composition/changes", "composition/seed", "composition/testing",
      "infrastructure/analysis/extensions", "infrastructure/changes/workspace", "infrastructure/inspection",
      "infrastructure/seed/workspace", "public/config",
    ],
  },
  "configuration/sources": {
    environment: "browser",
    consumers: ["application/analysis", "composition/architecture"],
  },
  "configuration/paths": {
    environment: "browser",
    consumers: [
      "domain/rules",
    ],
  },
  "configuration/workspace": {
    environment: "node",
    consumers: [
      "composition/seed", "infrastructure/changes/repository",
      "infrastructure/seed/workspace",
    ],
  },
  "diagnostics/index": {
    environment: "browser",
    consumers: [
      "application/analysis", "composition/analysis", "domain/analysis", "infrastructure/analysis/checks",
      "infrastructure/analysis/eslint", "infrastructure/analysis/knip", "infrastructure/analysis/typescript",
      "infrastructure/testing/repository", "public/core",
    ],
  },
  "inspection/index": {
    environment: "browser",
    consumers: [
      "composition/architecture", "domain/analysis", "public/architecture",
    ],
  },
  "inspection/node": {
    environment: "node",
    consumers: [
      "index",
    ],
  },
  "inspection/review": {
    environment: "browser",
    consumers: [
      "public/architecture",
    ],
  },
  "inspection/rules": {
    environment: "browser",
    consumers: [
      "composition/architecture",
    ],
  },
  "repository/cache": {
    environment: "node",
    consumers: [
      "composition/analysis", "composition/inspection",
    ],
  },
  "repository/index": {
    environment: "node",
    consumers: [
      "composition/analysis", "composition/changes", "composition/inspection", "composition/seed",
      "infrastructure/analysis/checks", "infrastructure/analysis/eslint", "infrastructure/analysis/extensions",
      "infrastructure/analysis/knip", "infrastructure/analysis/typescript",
      "infrastructure/changes/repository", "infrastructure/changes/workspace", "infrastructure/configuration",
      "infrastructure/inspection", "infrastructure/testing/repository", "public/config", "public/extension",
      "public/workspace",
    ],
  },
  "repository/inventory": {
    environment: "node",
    consumers: [
      "composition/analysis", "composition/inspection",
    ],
  },
  "repository/observations": {
    environment: "node",
    consumers: [
      "composition/analysis", "composition/changes", "composition/seed", "infrastructure/analysis/checks",
      "infrastructure/analysis/eslint", "infrastructure/analysis/knip", "infrastructure/analysis/typescript",
      "infrastructure/changes/repository", "infrastructure/changes/workspace", "infrastructure/configuration",
      "infrastructure/seed/workspace",
    ],
  },
  "repository/resolver": {
    environment: "node",
    consumers: [
      "composition/analysis", "composition/changes", "composition/inspection", "composition/testing",
      "infrastructure/analysis/checks", "infrastructure/analysis/eslint",
      "infrastructure/analysis/operation-contracts", "infrastructure/changes/repository",
    ],
  },
  "repository/selection": {
    environment: "node",
    consumers: [
      "application/analysis", "application/inspection", "domain/analysis",
      "composition/analysis", "composition/inspection", "composition/seed", "composition/testing",
      "infrastructure/analysis/checks", "infrastructure/analysis/eslint", "infrastructure/analysis/knip",
      "infrastructure/analysis/typescript", "infrastructure/changes/repository", "infrastructure/changes/workspace",
      "infrastructure/configuration", "infrastructure/inspection", "infrastructure/seed/generation",
      "infrastructure/seed/workspace", "infrastructure/testing/evidence", "infrastructure/testing/repository",
      "infrastructure/testing/runner", "public/workspace",
    ],
  },
  "repository/styles": {
    environment: "node",
    consumers: [
      "infrastructure/analysis/checks", "infrastructure/changes/repository",
    ],
  },
  "repository/typescript": {
    environment: "node",
    consumers: [
      "composition/analysis", "composition/changes", "composition/inspection", "composition/testing",
      "infrastructure/analysis/checks", "infrastructure/analysis/eslint", "infrastructure/analysis/knip",
      "infrastructure/changes/repository", "infrastructure/inspection", "infrastructure/seed/workspace",
      "infrastructure/testing/repository",
    ],
  },
  "repository/workspace": {
    environment: "node",
    consumers: [
      "composition/analysis", "composition/changes", "composition/inspection", "composition/testing",
      "infrastructure/analysis/operation-contracts", "infrastructure/analysis/typescript",
      "infrastructure/analysis/extensions",
      "infrastructure/changes/repository", "infrastructure/configuration",
    ],
  },
  "rules/applications": {
    environment: "browser",
    consumers: [
      "composition/analysis", "composition/architecture", "composition/changes", "public/architecture",
    ],
  },
  "rules/controls": {
    environment: "browser",
    consumers: [
      "application/analysis", "application/testing", "composition/analysis", "composition/architecture",
      "composition/inspection", "composition/repository", "domain/analysis", "domain/configuration", "infrastructure/analysis/checks",
      "infrastructure/analysis/eslint", "infrastructure/analysis/extensions", "infrastructure/analysis/knip",
      "infrastructure/analysis/typescript", "infrastructure/changes/repository", "infrastructure/repository",
      "infrastructure/testing/repository", "public/extension",
    ],
  },
  "rules/executor-selectors": {
    environment: "browser",
    consumers: [
      "application/analysis",
    ],
  },
  "rules/index": {
    environment: "browser",
    consumers: [
      "application/analysis", "composition/analysis", "composition/architecture", "composition/changes",
      "composition/inspection", "domain/analysis", "infrastructure/analysis/checks", "infrastructure/analysis/eslint",
      "infrastructure/repository", "infrastructure/testing/repository", "public/architecture", "public/extension",
      "public/registry", "public/registry-browser",
    ],
  },
  "rules/validation": {
    environment: "node",
    consumers: [
      "application/analysis", "application/changes", "composition/analysis", "composition/inspection",
      "infrastructure/analysis/checks", "infrastructure/analysis/eslint", "infrastructure/analysis/extensions",
      "infrastructure/seed/workspace", "infrastructure/testing/repository", "public/extension", "public/registry",
    ],
  },
  "seed/generation": {
    environment: "browser",
    consumers: [
      "infrastructure/changes/workspace", "public/architecture",
    ],
  },
  "seed/index": {
    environment: "browser",
    consumers: [
      "composition/analysis", "composition/changes", "public/architecture",
    ],
  },
  "seed/node": {
    environment: "node",
    consumers: [
      "public/workspace",
    ],
  },
  "seed/presets": {
    environment: "browser",
    consumers: [
      "public/architecture",
    ],
  },
  "seed/workspace": {
    environment: "node",
    consumers: [
      "composition/changes", "public/workspace",
    ],
  },
  "testing/index": {
    environment: "browser",
    consumers: [
      "public/architecture",
    ],
  },
  "testing/node": {
    environment: "node",
    consumers: [
      "public/testing",
    ],
  },
  "testing/operations": {
    environment: "browser",
    consumers: [
      "composition/inspection",
    ],
  },
  "testing/workspace": {
    environment: "node",
    consumers: [
      "composition/analysis",
    ],
  },
};
