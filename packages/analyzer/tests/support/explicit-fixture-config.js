import { materializeRepositoryConfig } from "@repoatlas/analyzer/config";

/** Complete a test fixture at its authoring boundary before persisting or resolving it. */
export function explicitFixtureConfig(input = {}, options = {}) {
  const complete = materializeRepositoryConfig(input, options);
  const overlay = (base, authored) => {
    if (authored === undefined) return base;
    if (!authored || typeof authored !== "object" || Array.isArray(authored)) return authored;
    return Object.fromEntries([...new Set([...Object.keys(base ?? {}), ...Object.keys(authored)])]
      .map((key) => [key, Object.hasOwn(authored, key)
        ? overlay(base?.[key], authored[key])
        : base[key]]));
  };
  const testing = overlay(complete.testing, input.testing);
  if (input.testing && Object.hasOwn(input.testing, "packages")) testing.packages = complete.testing.packages;
  return {
    ...complete,
    ...input,
    // The authoring helper expands draft architecture and application projections.
    applications: complete.applications,
    architecture: complete.architecture,
    paths: overlay(complete.paths, input.paths),
    typescript: overlay(complete.typescript, input.typescript),
    typeLocality: overlay(complete.typeLocality, input.typeLocality),
    packagePolicy: overlay(complete.packagePolicy, input.packagePolicy),
    testing,
    tools: overlay(complete.tools, input.tools),
    rules: overlay(complete.rules, input.rules),
  };
}

