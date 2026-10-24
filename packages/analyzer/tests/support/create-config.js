import { createConfig as createRawConfig } from "@/infrastructure/eslint/create-config.js";
import { explicitFixtureConfig } from "./explicit-fixture-config.js";

/** Build ESLint config from a complete authored fixture document. */
export function createConfig(options = {}) {
  return createRawConfig({ ...options, config: explicitFixtureConfig(options.config ?? {}) });
}

