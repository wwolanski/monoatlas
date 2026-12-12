import { hasAuthoredArchitecture } from "#src/domain/architecture/owner-architecture-config.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/resolve-config.js";
import { loadConfigurationFiles, stripOpenApiProjection } from "#src/infrastructure/configuration/configuration-files.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";

/** Read the configured contract without interpreting an unsupported architecture. */
function readConfiguration(cwd) {
  const directory = resolveRepositoryRoot(cwd);
  const { files, parsed, authored: canonicalAuthored } = loadConfigurationFiles(directory);
  const projected = Object.values(parsed?.applications ?? {}).some((application) =>
    Boolean(application?.architecture?.fastify?.openapiEvidence));
  return { files, state: { directory, parsed, ...(canonicalAuthored ? { authored: canonicalAuthored }
    : projected ? { authored: stripOpenApiProjection(parsed) } : {}) } };
}

export function readRepositoryConfig(cwd = process.cwd()) {
  return readConfiguration(cwd).state;
}

export function loadConfig(cwd = process.cwd()) {
  const { files, state: { directory, parsed, authored } } = readConfiguration(cwd);
  const config = resolveRepositoryConfig(parsed, directory, {
    ownerConfigurationVersion: hasAuthoredArchitecture(authored) ? authored.architectureVersion : undefined,
  });
  // Keep the original documents out of serialized configuration and provider jobs.
  Object.defineProperty(config, "configurationSources", { value: new Map(
    [...files].map(([file, { source }]) => [file, source]),
  ) });
  return config;
}
