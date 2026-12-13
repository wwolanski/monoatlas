import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import type { RuleRegistry } from "#src/features/rules/domain/registry/model.types.js";

// Each client stage selects its handlers. All requirements registered on a
// handler participate, including requirements shared with other stages.
const registry: RuleRegistry = lintMessageRegistry;
const registrations = Object.values(registry).flatMap((category) =>
  Object.values(category).flatMap(({ code, executors }) => executors
    .filter(({ provider, integration }) => provider === "monoatlas" && integration === "native")
    .map(({ provider, integration, rule }) => ({ provider, integration, rule, ruleId: code }))));

function handlers(...names: string[]) {
  return registrations.filter(({ rule }) => names.includes(rule));
}

export const clientStageExecutors = {
  "port-adapter-bindings": handlers("port-adapter-bindings", "inbound-port-application-implementation", "provider-public-operation-signature"),
  "client-testing": handlers("client-test-layout", "client-test-required-files", "repository-symlink", "client-test-tooling"),
  "react-platform": handlers("react-platform"),
  "reference-structure": handlers("reference-structure"),
  "style-policy": handlers("style-policy"),
  "source-directory": handlers("source-directory"),
  "file-lines": handlers("file-lines"),
  "test-public-api": handlers("test-only-public-export"),
  "library-dependencies": handlers("library-dependencies"),
};
