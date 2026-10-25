// Shipped adapter identities, maintained independently of rule metadata.
// The contract test verifies each identity against the actual plugin implementation.
// This module must remain data-only: inspection must not initialize analysis tools.
export const shippedEslintIntegrations = Object.freeze([
  Object.freeze({
    provider: "repoatlas", integration: "custom-eslint-rule",
    rules: Object.freeze([
      "local/type-files-only",
      "local/no-types-types-file",
      "local/type-file-requires-export",
      "local/public-entrypoint-only",
      "local/no-pass-through-public-api",
      "local/no-public-api-wildcard-export",
      "local/no-public-api-export-alias",
      "local/no-internal-reexports",
      "local/no-private-package-imports",
      "local/allowed-package-dependencies",
      "local/package-layer-boundaries",
      "local/no-self-public-entrypoint-import",
      "local/library-boundaries",
      "local/state-engine",
      "local/selector-runtime-dependencies",
      "local/selector-external-effects",
      "local/selector-input-mutation",
      "local/state-access",
      "local/ui-hook-placement",
      "local/ui-local-state",
      "local/ui-model-purity",
      "local/ui-model-placement",
      "relative-import-extension/require-extension",
      "internal-import-alias/no-relative-imports",
      "local/test-module-boundary",
      "local/zustand-selected",
      "local/zustand-stable-selector",
      "local/zustand-atomic-selector",
      "repoatlas-xstate/initial-state",
      "repoatlas-xstate/transition-target",
      "repoatlas-xstate/unique-state-id",
      "repoatlas-xstate/valid-state-config",
      "repoatlas-xstate/synchronous-guard",
      "repoatlas-xstate/v5-config",
      "repoatlas-xstate/no-discarded-action",
      "repoatlas-xstate/no-eventless-loop",
    ]),
  }),
  Object.freeze({
    provider: "eslint-plugin-boundaries", integration: "eslint-plugin",
    rules: Object.freeze([
      "boundaries/dependencies",
    ]),
  }),
  Object.freeze({
    provider: "@tanstack/eslint-plugin-query", integration: "eslint-plugin",
    rules: Object.freeze([
      "@tanstack/query/exhaustive-deps",
      "@tanstack/query/no-rest-destructuring",
      "@tanstack/query/stable-query-client",
      "@tanstack/query/no-unstable-deps",
      "@tanstack/query/infinite-query-property-order",
      "@tanstack/query/no-void-query-fn",
      "@tanstack/query/mutation-property-order",
    ]),
  }),
  Object.freeze({
    provider: "eslint-plugin-react-hooks", integration: "eslint-plugin",
    rules: Object.freeze([
      "react-hooks/rules-of-hooks",
      "react-hooks/exhaustive-deps",
      "react-hooks/static-components",
      "react-hooks/use-memo",
      "react-hooks/preserve-manual-memoization",
      "react-hooks/incompatible-library",
      "react-hooks/immutability",
      "react-hooks/globals",
      "react-hooks/refs",
      "react-hooks/set-state-in-effect",
      "react-hooks/error-boundaries",
      "react-hooks/purity",
      "react-hooks/set-state-in-render",
      "react-hooks/unsupported-syntax",
      "react-hooks/config",
      "react-hooks/gating",
    ]),
  }),
  Object.freeze({
    provider: "eslint", integration: "core-rule",
    rules: Object.freeze([
      "no-restricted-syntax",
    ]),
  }),
  Object.freeze({
    provider: "typescript-eslint", integration: "eslint-plugin",
    rules: Object.freeze([
      "@typescript-eslint/no-floating-promises",
      "@typescript-eslint/no-misused-promises",
    ]),
  }),
  Object.freeze({
    provider: "@vitest/eslint-plugin", integration: "eslint-plugin",
    rules: Object.freeze([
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
    ]),
  }),
]);

const available = new Set(shippedEslintIntegrations.flatMap(({ provider, integration, rules }) =>
  rules.map((rule) => `${provider}:${integration}:${rule}`)));

/** Availability is shipping evidence, never proof of execution or path coverage. */
export function builtinEslintExecutorAvailability(executor) {
  return available.has(`${executor.provider}:${executor.integration}:${executor.rule}`) ? "available" : "unknown";
}
