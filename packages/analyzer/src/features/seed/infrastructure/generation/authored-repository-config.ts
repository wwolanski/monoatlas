import type { RepositoryModelConfig } from "#src/features/architecture/index.js";
import { authorRepositoryConfiguration } from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";

/** Serialize the canonical owner-architecture form at repository config persistence boundaries. */
export function authoredRepositoryConfigJson(config: RepositoryModelConfig): string {
  return canonicalJson(authorRepositoryConfiguration(config), 2) + "\n";
}
