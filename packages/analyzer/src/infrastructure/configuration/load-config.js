import { resolveRepositoryConfig } from "#src/domain/configuration/resolve-config.js";
import { loadConfigurationFiles, stripOpenApiProjection } from "#src/infrastructure/configuration/configuration-files.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";

/** Read the configured contract without interpreting an unsupported architecture. */
export function readRepositoryConfig(cwd = process.cwd()) {
  const directory = resolveRepositoryRoot(cwd);
  const { parsed } = loadConfigurationFiles(directory);
  const projected = Object.values(parsed?.applications ?? {}).some((application) =>
    Boolean(application?.architecture?.fastify?.openapiEvidence));
  return { directory, parsed, ...(projected ? { authored: stripOpenApiProjection(parsed) } : {}) };
}

export function loadConfig(cwd = process.cwd()) {
  const { directory, parsed } = readRepositoryConfig(cwd);
  return resolveRepositoryConfig(parsed, directory);
}
