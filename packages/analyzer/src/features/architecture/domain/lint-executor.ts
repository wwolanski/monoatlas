import type { ArchitectureElement } from "#src/features/architecture/domain/architecture-elements.types.js";
import { packageLayerRuleIds } from "#src/features/architecture/domain/package-layers.js";
import { isSourceLintExecutor, sourceLintElements } from "#src/features/architecture/domain/source-lint.js";

const ruleHosts = new Map<string, "eslint">([
  ["core-rule", "eslint"],
  ["eslint-plugin", "eslint"],
  ["custom-eslint-rule", "eslint"],
]);

export const LINT_RULE_EXECUTOR_INTEGRATIONS = Object.freeze([...ruleHosts.keys()]);

const oxlintNativeLintRules = new Set([
  "monoatlas-presentation/behavioral-selectors",
  "monoatlas-presentation/raw-signals",
  "monoatlas-presentation/host-preference-keys",
  "typescript/switch-exhaustiveness-check",
]);

/** Return the command tool that hosts a rule executor, when one is known. */
export function lintToolForRuleExecutor(executor: { provider?: string; integration: string; rule?: string } | null | undefined): "eslint" | null {
  if (!executor) return null;
  if (isSourceLintExecutor(executor)) return "eslint";
  if (executor.provider === "oxlint" && executor.integration === "native" && executor.rule && oxlintNativeLintRules.has(executor.rule)) return "eslint";
  return ruleHosts.get(executor.integration) ?? null;
}

// These are the ESLint config blocks shared by client and package source globs.
// Keep the browser-safe keys here so planning can inspect the same registrations.
export const moduleEntryRules = {
  "local/no-pass-through-public-api": "error",
  "local/no-public-api-export-alias": "error",
  "local/no-public-api-wildcard-export": "error",
} as const;

export const moduleSourceRules = {
  "local/no-internal-reexports": "error",
  "local/no-internal-namespace-imports": "error",
  "local/no-internal-import-aliases": "error",
  "local/no-indirect-reexports": "error",
} as const;

export const productionTypeRules = {
  "local/no-types-types-file": "error",
  "local/type-file-requires-export": "error",
  "local/type-files-only": "error",
} as const;

export const moduleRules = {
  "local/no-private-package-imports": "error",
  "local/allowed-package-dependencies": "error",
} as const;

export const libraryImportChecks = {
  "library-integration-selected": "BOUNDARY-024",
  "library-integration-role": "BOUNDARY-025",
} as const;

export const extensionExecutor = "relative-import-extension/require-extension";
export const aliasExecutor = "internal-import-alias/no-relative-imports";

interface Integration {
  provider: string;
  integration: string;
  element: ArchitectureElement;
  rules: readonly string[];
}

function local(element: ArchitectureElement, rules: string[]): Integration {
  return { provider: "monoatlas", integration: "custom-eslint-rule", element, rules };
}

// The registered adapter groups supply both their execution identities and inspected elements.
export const lintIntegrations: readonly Integration[] = Object.freeze([
  ...Object.entries(sourceLintElements).map(([rule, element]) => ({
    provider: "oxlint", integration: "native", element, rules: [rule],
  })),
  local("source", [aliasExecutor]),
  local("typeContract", Object.keys(productionTypeRules)),
  local("importSpecifier", [extensionExecutor]),
  local("moduleEntry", Object.keys(moduleEntryRules)),
  local("moduleSource", Object.keys(moduleSourceRules)),
  local("feature", [
    ...Object.keys(moduleRules),
    ...packageLayerRuleIds.map((id) => "local/" + id.toLowerCase()),

    "local/package-domain-presentation-boundary",
    "local/package-domain-infrastructure-boundary",
    "local/application-presentation-boundary",
    "local/application-transport-boundary",
    "local/core-direct-io",
    "local/application-direct-io",
  ]),
  local("moduleLayer", [
    "local/domain-process-environment",
    "local/application-process-environment",
  ]),
  local("integrationOwner", Object.keys(libraryImportChecks).map((name) => "local/" + name)),
  local("clientModule", [
    "local/public-entrypoint-only",
    "local/explicit-port-dependencies",
    "local/port-application-dependencies",
    "local/technical-application-dependencies",
    "local/adapter-privacy",
    "local/adapter-port-declaration",
    "local/adapter-port-direction",
    "local/adapter-direction-isolation",
    "local/inbound-port-application-dependencies",
    "local/port-direction-isolation",
    "local/port-adapter-direction-placement",
    "local/inbound-adapter-port-declaration",
    "local/port-filename",
    "local/adapter-filename",
    "local/no-self-public-entrypoint-import",
    "local/boundary-026",
    "local/test-module-boundary",
  ]),
  local("workflowModule", [
    "local/portable-domain-state-boundary",
    "local/state-001",
    "local/state-005",
    "local/boundary-027",
    "local/boundary-028",
    "local/boundary-032",
    "monoatlas-xstate/initial-state",
    "monoatlas-xstate/transition-target",
    "monoatlas-xstate/unique-state-id",
    "monoatlas-xstate/valid-state-config",
    "monoatlas-xstate/synchronous-guard",
    "monoatlas-xstate/v5-config",
    "monoatlas-xstate/no-discarded-action",
    "monoatlas-xstate/no-eventless-loop",
  ]),
  local("browserModule", [
    "local/portable-domain-store-boundary",
    "local/state-002",
    "local/state-003",
    "local/state-004",
    "local/boundary-029",
    "local/boundary-030",
    "local/selector-runtime-dependencies",
    "local/selector-external-effects",
    "local/selector-input-mutation",
    "local/state-006",
    "local/state-007",
    "local/state-008",
    "local/state-009",
    "local/state-010",
    "local/state-022",
    "local/ui-hook-placement",
    "local/state-011",
    "local/state-012",
    "local/state-013",
    "local/state-023",
    "local/state-024",
    "local/ui-model-input-mutation",
    "local/ui-model-external-effects",
    "local/ui-model-runtime-boundary",
    "local/ui-formatter-mapper-boundary",
    "local/ui-model-placement",
    "local/ui-view-mapper-responsibility",
    "local/ui-view-formatter-responsibility",
    "local/zustand-selected",
    "local/zustand-stable-selector",
    "local/zustand-atomic-selector",
  ]),
  {
    provider: "eslint-plugin-boundaries", integration: "eslint-plugin", element: "clientModule",
    rules: [
      "boundaries/dependencies",
    ],
  },
  {
    provider: "@tanstack/eslint-plugin-query", integration: "eslint-plugin", element: "browserModule",
    rules: [
      "@tanstack/query/exhaustive-deps",
      "@tanstack/query/no-rest-destructuring",
      "@tanstack/query/stable-query-client",
      "@tanstack/query/no-unstable-deps",
      "@tanstack/query/infinite-query-property-order",
      "@tanstack/query/no-void-query-fn",
      "@tanstack/query/mutation-property-order",
    ],
  },
  {
    provider: "eslint-plugin-react-hooks", integration: "eslint-plugin", element: "browserModule",
    rules: [
      "monoatlas-react-hooks/rules-of-hooks",
      "monoatlas-react-hooks/exhaustive-deps",
      "monoatlas-react-hooks/static-components",
      "monoatlas-react-hooks/use-memo",
      "monoatlas-react-hooks/preserve-manual-memoization",
      "monoatlas-react-hooks/incompatible-library",
      "monoatlas-react-hooks/immutability",
      "monoatlas-react-hooks/globals",
      "monoatlas-react-hooks/refs",
      "monoatlas-react-hooks/set-state-in-effect",
      "monoatlas-react-hooks/error-boundaries",
      "monoatlas-react-hooks/purity",
      "monoatlas-react-hooks/set-state-in-render",
      "monoatlas-react-hooks/unsupported-syntax",
      "monoatlas-react-hooks/config",
      "monoatlas-react-hooks/gating",
    ],
  },
  {
    provider: "eslint", integration: "core-rule", element: "source",
    rules: [
      "no-control-regex",
    ],
  },
  {
    provider: "eslint", integration: "core-rule", element: "typeScriptSource",
    rules: ["no-restricted-syntax"],
  },
  {
    provider: "typescript-eslint", integration: "eslint-plugin", element: "typedExpression",
    rules: [
      "@typescript-eslint/no-floating-promises",
      "@typescript-eslint/no-misused-promises",
      "@typescript-eslint/switch-exhaustiveness-check",
    ],
  },
  {
    provider: "@vitest/eslint-plugin", integration: "eslint-plugin", element: "testSuite",
    rules: [
      "vitest/expect-expect",
      "vitest/no-commented-out-tests",
      "vitest/no-conditional-expect",
      "vitest/no-disabled-tests",
      "vitest/no-focused-tests",
      "vitest/no-identical-title",
      "vitest/no-import-node-test",
      "vitest/no-interpolation-in-snapshots",
      "vitest/no-mocks-import",
      "vitest/no-standalone-expect",
      "vitest/no-unneeded-async-expect-function",
      "vitest/prefer-called-exactly-once-with",
      "vitest/require-local-test-context-for-concurrent-snapshots",
      "vitest/valid-describe-callback",
      "vitest/valid-expect",
      "vitest/valid-expect-in-promise",
      "vitest/valid-title",
    ],
  },
  {
    provider: "oxlint", integration: "native", element: "browserModule",
    rules: [
      "monoatlas-presentation/behavioral-selectors",
      "monoatlas-presentation/raw-signals",
      "monoatlas-presentation/host-preference-keys",
    ],
  },
  {
    provider: "oxlint", integration: "native", element: "typedExpression",
    rules: ["typescript/switch-exhaustiveness-check"],
  },
]);

const elements = new Map(lintIntegrations.flatMap(({ provider, integration, element, rules }) =>
  rules.map((rule) => [provider + ":" + integration + ":" + rule, element] as const)));

export function lintElement(executor: { provider: string; integration: string; rule: string }): ArchitectureElement | undefined {
  return elements.get(executor.provider + ":" + executor.integration + ":" + executor.rule);
}
