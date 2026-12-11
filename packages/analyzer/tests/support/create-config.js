import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";
import { createConfig as createRawConfig } from "@monoatlas/analyzer/eslint";

import { authoredFixtureConfig, explicitFixtureConfig } from "../../../../tests/support/explicit-fixture-config.js";

/** Build ESLint config from a complete authored fixture document. */
export function createConfig(options = {}) {
  const authored = explicitFixtureConfig(authoredFixtureConfig(options.config ?? {}));
  const root = options.root ?? options.config?.root;
  // Keep reader-derived root/model out of the authored config document.
  const config = {
    ...authored,
    model: resolveRepositoryModel(authored),
    ...(root ? { root } : {}),
  };
  return createRawConfig({ ...options, config });
}

