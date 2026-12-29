import { hasArchitectureVersion, isArchitectureDefaultsConfig } from "#src/features/architecture/domain/architecture-defaults.js";
import type { AuthoredRepositoryConfigV4 } from "#src/features/architecture/domain/architecture-defaults.types.js";
import { authorRepositoryConfiguration, hasAuthoredArchitecture, projectRepositoryArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import type { AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import { readRepositoryConfiguration, RepositoryModelError } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryDesign, RepositoryDesignV3, RepositoryModelConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";

/** Authored design of repository ownership, distinct from a runnable seed design. */
export function createRepositoryDesign(config: AuthoredRepositoryConfigV4): RepositoryDesignV3;
export function createRepositoryDesign(config: RepositoryModelConfig | AuthoredRepositoryConfig): RepositoryDesign;
export function createRepositoryDesign(config: unknown): RepositoryDesign | RepositoryDesignV3;
export function createRepositoryDesign(config: unknown): RepositoryDesign | RepositoryDesignV3 {
  const resolved = readRepositoryConfiguration(config);
  if (isArchitectureDefaultsConfig(config)) {
    const authored = authorRepositoryConfiguration(config);
    return { apiVersion: "monoatlas.repository-design/v3", catalogVersion: authored.catalogVersion,
      fingerprint: seedDataFingerprint(authored), config: authored };
  }
  const authored = authorRepositoryConfiguration(resolved);
  return { apiVersion: "monoatlas.repository-design/v2", catalogVersion: authored.catalogVersion,
    fingerprint: seedDataFingerprint(projectRepositoryArchitecture(authored)), config: authored };
}

export const isRepositoryDesign = (value: unknown): value is { apiVersion: string; catalogVersion?: unknown; config?: unknown; fingerprint?: unknown } =>
  typeof value === "object" && value !== null && "apiVersion" in value && typeof value.apiVersion === "string" &&
  ["monoatlas.repository-design/v1", "monoatlas.repository-design/v2", "monoatlas.repository-design/v3"].includes(value?.apiVersion);

export function readRepositoryDesign(design: unknown): RepositoryModelConfig {
  if (!isRepositoryDesign(design) || design.catalogVersion !== 1) {
    throw new RepositoryModelError([{ field: "apiVersion", code: "unsupported-version", message: "Expected monoatlas.repository-design/v2, monoatlas.repository-design/v3, or a versioned v1 design with catalogVersion 1." }]);
  }
  const compatible = design.apiVersion === "monoatlas.repository-design/v3"
    ? isArchitectureDefaultsConfig(design.config)
    : design.apiVersion === "monoatlas.repository-design/v2" ? hasAuthoredArchitecture(design.config) : !hasArchitectureVersion(design.config);
  if (!compatible) {
    throw new RepositoryModelError([{ field: "config.architectureVersion", code: "unsupported-version", message: "Use the architecture format specified by the repository design version." }]);
  }
  const expectedKeys = ["apiVersion", "catalogVersion", "fingerprint", "config"];
  if (Object.keys(design).some((key) => !expectedKeys.includes(key))) {
    throw new RepositoryModelError([{ field: "fingerprint", code: "invalid-design", message: "Design fields or configuration fingerprint are invalid; create a fresh design after editing the configuration." }]);
  }
  const config = readRepositoryConfiguration(design.config);
  const fingerprinted = design.apiVersion === "monoatlas.repository-design/v3" ? design.config : config;
  if (design.fingerprint !== seedDataFingerprint(fingerprinted)) {
    throw new RepositoryModelError([{ field: "fingerprint", code: "invalid-design", message: "Configuration fingerprint is invalid; create a fresh design after editing the configuration." }]);
  }
  return config;
}
