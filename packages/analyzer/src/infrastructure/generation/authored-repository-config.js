import { canonicalJson } from "#src/domain/architecture/canonical-json.js";
import { authorRepositoryConfiguration } from "#src/domain/architecture/owner-architecture-config.js";

/** Serialize the canonical owner-architecture form at repository config persistence boundaries. */
export function authoredRepositoryConfigJson(config) {
  return canonicalJson(authorRepositoryConfiguration(config), 2) + "\n";
}
