import { resolveRepositoryModel, RepositoryModelError } from "#src/domain/architecture/repository-model.js";
import { seedDataFingerprint } from "#src/domain/architecture/seed-fingerprint.js";

/** Authored design of repository ownership, distinct from a runnable seed design. */
export function createRepositoryDesign(config) {
  const model = resolveRepositoryModel(config);
  return { apiVersion: "repoatlas.repository-design/v1", catalogVersion: model.catalogVersion,
    fingerprint: model.fingerprint, config: structuredClone(config) };
}

export function readRepositoryDesign(design) {
  if (design?.apiVersion !== "repoatlas.repository-design/v1" || design.catalogVersion !== 1) {
    throw new RepositoryModelError([{ field: "apiVersion", code: "unsupported-version", message: "Expected repoatlas.repository-design/v1 and catalogVersion 1." }]);
  }
  const expectedKeys = ["apiVersion", "catalogVersion", "fingerprint", "config"];
  if (Object.keys(design).some((key) => !expectedKeys.includes(key)) || design.fingerprint !== seedDataFingerprint(design.config)) {
    throw new RepositoryModelError([{ field: "fingerprint", code: "invalid-design", message: "Design fields or configuration fingerprint are invalid; create a fresh design after editing the configuration." }]);
  }
  resolveRepositoryModel(design.config);
  return structuredClone(design.config);
}
