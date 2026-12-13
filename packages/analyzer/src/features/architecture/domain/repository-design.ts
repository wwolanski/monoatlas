import { authorRepositoryConfiguration, hasAuthoredArchitecture, projectRepositoryArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { readRepositoryConfiguration, RepositoryModelError } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryDesign, RepositoryModelConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";

/** Authored design of repository ownership, distinct from a runnable seed design. */
export function createRepositoryDesign(config: unknown): RepositoryDesign {
  const authored = authorRepositoryConfiguration(readRepositoryConfiguration(config));
  return { apiVersion: "monoatlas.repository-design/v2", catalogVersion: authored.catalogVersion,
    fingerprint: seedDataFingerprint(projectRepositoryArchitecture(authored)), config: authored };
}

export const isRepositoryDesign = (value: unknown): value is { apiVersion: string; catalogVersion?: unknown; config?: unknown; fingerprint?: unknown } =>
  typeof value === "object" && value !== null && "apiVersion" in value && typeof value.apiVersion === "string" &&
  ["monoatlas.repository-design/v1", "monoatlas.repository-design/v2"].includes(value?.apiVersion);

export function readRepositoryDesign(design: unknown): RepositoryModelConfig {
  if (!isRepositoryDesign(design) || design.catalogVersion !== 1) {
    throw new RepositoryModelError([{ field: "apiVersion", code: "unsupported-version", message: "Expected monoatlas.repository-design/v2 or a versioned v1 design with catalogVersion 1." }]);
  }
  if (hasAuthoredArchitecture(design.config) !== (design.apiVersion === "monoatlas.repository-design/v2")) {
    throw new RepositoryModelError([{ field: "config.architectureVersion", code: "unsupported-version", message: "Use the architecture format specified by the repository design version." }]);
  }
  const expectedKeys = ["apiVersion", "catalogVersion", "fingerprint", "config"];
  if (Object.keys(design).some((key) => !expectedKeys.includes(key))) {
    throw new RepositoryModelError([{ field: "fingerprint", code: "invalid-design", message: "Design fields or configuration fingerprint are invalid; create a fresh design after editing the configuration." }]);
  }
  const config = readRepositoryConfiguration(design.config);
  if (design.fingerprint !== seedDataFingerprint(config)) {
    throw new RepositoryModelError([{ field: "fingerprint", code: "invalid-design", message: "Configuration fingerprint is invalid; create a fresh design after editing the configuration." }]);
  }
  return config;
}
