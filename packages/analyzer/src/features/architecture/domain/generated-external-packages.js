import { resolveArchitectureSelections } from "#src/features/architecture/domain/decisions.js";
import { libraryIntegrationCatalog } from "#src/features/architecture/domain/library-integrations.js";
import { normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
import runtimeCatalog from "#src/features/architecture/domain/seed-runtime-catalog.json" with { type: "json" };

const GENERATED_BROWSER_ENTRIES = {
  react: [".", "./jsx-runtime"],
  "react-dom": ["./client"],
  zustand: [".", "./vanilla"],
  xstate: ["."],
  "@xstate/react": ["."],
  "@tanstack/query-core": ["."],
  "@tanstack/react-query": ["."],
};

/**
 * Author reviewed runtime package contracts for generated browser applications.
 * This does not infer contracts while reading a consumer configuration.
 */
export function generatedBrowserPackageContracts(architecture) {
  if (!architecture || typeof architecture !== "object" || Array.isArray(architecture)) {
    throw new TypeError("Generated browser package contracts require an application architecture.");
  }
  const normalized = normalizeArchitecture(architecture);
  const versions = { ...runtimeCatalog["react-vite"].dependencies };
  for (const definition of Object.values(libraryIntegrationCatalog.integrations)) {
    const selected = [undefined, ...Object.keys(normalized.features)].some((featureName) => {
      const { decisionRecord, extensionRecord } = resolveArchitectureSelections(normalized, featureName);
      const decision = decisionRecord.find((entry) => entry.id === definition.decision);
      const extension = extensionRecord.find((entry) => entry.id === definition.module);
      return decision?.active === true && decision.value === definition.value && extension?.enabled === true &&
        decision.owner === extension.owner;
    });
    if (!selected) continue;
    for (const entry of definition.packages) {
      if (entry.manifestFields.includes("dependencies")) versions[entry.name] = entry.version;
    }
  }
  return Object.fromEntries(Object.entries(versions).filter(([name]) => GENERATED_BROWSER_ENTRIES[name])
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, version]) => [name, {
      version,
      entries: Object.fromEntries(GENERATED_BROWSER_ENTRIES[name].map((subpath) => [subpath, {
        capabilities: ["browser"], kind: "runtime",
      }])),
    }]));
}

/** Reviewed public runtime entries used by the generated Fastify app and its plugins. */
export function generatedServerPackageContracts(dependencies) {
  const names = ["fastify", "@fastify/autoload", "@fastify/jwt", "@fastify/cors", "@fastify/rate-limit",
    "@fastify/helmet", "@fastify/multipart", "@fastify/swagger", "pg"];
  return Object.fromEntries(names.filter((name) => Object.hasOwn(dependencies, name)).map((name) =>
    [name, { version: dependencies[name], entries: { ".": { capabilities: ["node"], kind: "runtime" } } }]));
}
