import { expect, expectTypeOf, it } from "vitest";

import { collectRuleDefinitions } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import type { RuleCandidate, RuleDefinition, RuleRegistration, RuleRegistry } from "#src/features/rules/domain/registry/model.types.js";

it("keeps incomplete candidates out of the registered rule model", () => {
  expectTypeOf<RuleCandidate>().not.toExtend<RuleDefinition>();
  expectTypeOf<RuleDefinition["kind"]>().toEqualTypeOf<"rule" | "project-validation">();
  const registry: RuleRegistry = lintMessageRegistry;
  const entries = collectRuleDefinitions(registry);
  expectTypeOf(entries).toEqualTypeOf<RuleRegistration[]>();
  const validations = entries.filter(({ definition }) => definition.kind === "project-validation");
  expect(validations.map(({ definition }) => definition.code)).toEqual(["TYPECHECK-001"]);
  for (const { category, name, definition } of entries) {
    expect(registry[category][name]).toBe(definition);
  }
});
