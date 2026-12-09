import { hasAuthoredArchitecture } from "#src/domain/architecture/owner-architecture-config.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/resolve-config.js";
import { loadConfigurationFiles, stripOpenApiProjection } from "#src/infrastructure/configuration/configuration-files.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";

/** Read the configured contract without interpreting an unsupported architecture. */
export function readRepositoryConfig(cwd = process.cwd()) {
  const directory = resolveRepositoryRoot(cwd);
  const { parsed, authored: canonicalAuthored } = loadConfigurationFiles(directory);
  const projected = Object.values(parsed?.applications ?? {}).some((application) =>
    Boolean(application?.architecture?.fastify?.openapiEvidence));
  return { directory, parsed, ...(canonicalAuthored ? { authored: canonicalAuthored }
    : projected ? { authored: stripOpenApiProjection(parsed) } : {}) };
}

export function loadConfig(cwd = process.cwd()) {
  const { directory, parsed, authored } = readRepositoryConfig(cwd);
  return resolveRepositoryConfig(parsed, directory, {
    ownerConfigurationVersion: hasAuthoredArchitecture(authored) ? authored.architectureVersion : undefined,
  });
}
