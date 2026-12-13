import { describe, expect, it } from "vitest";

import { selectorRuntimeDependencies, selectorExternalEffects, selectorInputMutation } from "#src/features/rules/domain/registry/architecture/state-selectors.js";
import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("atomic selector requirements", () => {
  it.each([
    [selectorRuntimeDependencies, "BOUNDARY-031", "dependency-edge", "local/selector-runtime-dependencies"],
    [selectorExternalEffects, "PURITY-001", "external-effect", "local/selector-external-effects"],
    [selectorInputMutation, "PURITY-002", "input-write", "local/selector-input-mutation"],
  ])("exposes a fixed inspectable requirement (%s)", (definition, code, subject, executor) => {
    expect(definition.code).toBe(code);
    expect(definition.subject).toBe(subject);
    expect(inspectRule(lintMessageRegistry, code).rule.summary).toBe(definition.summary);
    expect(definition.executors[0].rule).toBe(executor);
  });
});
