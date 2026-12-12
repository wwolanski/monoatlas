import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { authorRepositoryConfiguration } from "#src/features/architecture/domain/owner-architecture-config.js";

/** Serialize the canonical owner-architecture form at repository config persistence boundaries. */
export function authoredRepositoryConfigJson(config) {
  return canonicalJson(authorRepositoryConfiguration(config), 2) + "\n";
}
