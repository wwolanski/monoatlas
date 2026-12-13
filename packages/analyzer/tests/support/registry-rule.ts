import { expect } from "vitest";

import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";

type RegistryRuleExpectation = Pick<RuleDefinition, "code" | "provider" | "certainty" | "defaultSeverity" | "executors">;

export function expectRegistryRule(
  definition: RuleDefinition,
  { code, provider, certainty, defaultSeverity, executors }: RegistryRuleExpectation,
): void {
  expect(definition).toMatchObject({
    code,
    provider,
    certainty,
    defaultSeverity,
  });
  expect(definition.executors).toEqual(executors);
}
