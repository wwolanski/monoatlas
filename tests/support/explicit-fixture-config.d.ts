import type { FixtureConfig } from "../../scripts/acceptance/fixtures/repository-model.mjs";

export function explicitFixtureConfig(
  input?: object,
  options?: { featureNames?: readonly string[] },
): FixtureConfig<never, never>;
export function authoredFixtureConfig(input: object): Record<string, unknown>;
