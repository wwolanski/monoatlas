import { expect } from "vitest";

export function expectRegistryRule(
  definition,
  { code, provider, certainty, defaultSeverity, executors },
) {
  expect(definition).toMatchObject({
    code,
    provider,
    certainty,
    defaultSeverity,
  });
  expect(definition.executors).toEqual(executors);
}

