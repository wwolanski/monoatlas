import catalog from "#src/features/architecture/domain/client-testing-catalog.json" with { type: "json" };
import type {
  ClientTestingOptions, ClientTestingPlan, PackageTestingOptions, ReferenceArchitecturePaths,
} from "#src/features/architecture/domain/model.types.js";

export const clientTestingCatalog = catalog;

function dependencies(environment: string, coverage: string) {
  return Object.fromEntries(Object.entries(catalog.devDependencies).filter(([name]) =>
    (environment === "jsdom" || ["vitest", "@vitest/coverage-v8"].includes(name)) &&
    (coverage === "v8" || name !== "@vitest/coverage-v8")));
}

function commands(coverage: string, browser: boolean) {
  return Object.fromEntries(Object.entries(catalog.commands).filter(([name]) =>
    (name !== "coverage" || coverage === "v8") && (name !== "e2e" || browser))) as ClientTestingPlan["commands"];
}

export function normalizeClientTesting(value: unknown = {}, field = "testing.client"): Required<ClientTestingOptions> {
  const options: Record<string, string[]> = catalog.options;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${field} must be a mapping.`);
  for (const [key, choice] of Object.entries(value)) {
    if (!Object.hasOwn(catalog.options, key) || typeof choice !== "string" || !options[key].includes(choice)) {
      throw new TypeError(`Unsupported ${field}.${key}: ${JSON.stringify(choice)}. Supported choices: ${(options[key] ?? []).join(", ") || "none"}.`);
    }
  }
  return { ...catalog.defaults, ...value } as Required<ClientTestingOptions>;
}

function normalizedPath(value: unknown, field: string) {
  if (typeof value !== "string" || !value || /[\\:*?{}\u005B\u005D]/.test(value) ||
      value.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new TypeError(`${field} must be a normalized repository-relative directory for client testing.`);
  }
  return value;
}

/** Browser-safe testing contract shared by seed, checker, lint and workspace. */
export function resolveClientTesting(paths: ReferenceArchitecturePaths, client: unknown = {}): ClientTestingPlan & { sourceRoots: string[]; mirrorRoot: string } {
  const selection = normalizeClientTesting(client);
  const source = normalizedPath(paths.source, "paths.source");
  const tests = normalizedPath(paths.tests, "paths.tests");
  const features = paths.features === null ? null : normalizedPath(paths.features ?? `${source}/features`, "paths.features");
  if (source === tests || tests.startsWith(`${source}/`) || source.startsWith(`${tests}/`)) {
    throw new TypeError("Client testing requires separate source and test roots; place paths.tests outside paths.source.");
  }
  if (features && !features.startsWith(`${source}/`)) throw new TypeError("Mirrored client tests require paths.features inside paths.source.");
  const root = tests;
  const mirrorRoot = `${root}/src`;
  return { ...selection, root, source, sourceRoots: [source], mirrorRoot,
    featureRoot: features ? `${mirrorRoot}/${features.slice(source.length + 1)}` : null,
    e2eRoot: `${tests}/${catalog.directories.e2e}`, setupFile: `${root}/setup.ts`, supportRoot: `${root}/${catalog.directories.support}`,
    configFile: "vitest.config.js", manifest: "package.json", dependencies: dependencies(selection.environment, selection.coverage),
    include: [`${root}/**/*.{unit,integration,e2e}.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}`],
    exclude: [`${tests}/${catalog.directories.e2e}/**`, "**/node_modules/**", "**/dist/**"],
    commands: commands(selection.coverage, true), review: [...catalog.review],
  };
}

/** Package tests own their runtime and mirror the package source, independently of React. */
export function normalizePackageTesting(value: unknown): Required<PackageTestingOptions> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("testing.packages entries must be mappings.");
  for (const key of Object.keys(value)) if (!["path", "source", "tests", "environment", "coverage"].includes(key)) throw new TypeError(`Unknown testing.packages field: ${key}.`);
  const result = { ...catalog.packageDefaults, ...value } as Required<PackageTestingOptions>;
  for (const key of ["path", "source", "tests"] as const) normalizedPath(result[key], `testing.packages.${key}`);
  if (!catalog.packageEnvironments.includes(result.environment)) throw new TypeError("Package test environment must be node or jsdom.");
  if (!catalog.options.coverage.includes(result.coverage)) throw new TypeError("Package test coverage must be v8 or none.");
  if (result.source === result.tests || result.source.startsWith(`${result.tests}/`) || result.tests.startsWith(`${result.source}/`)) throw new TypeError("Package tests and source must have separate roots.");
  return result;
}

export function resolvePackageTesting(
  paths: ReferenceArchitecturePaths, entry: unknown,
): Omit<ClientTestingPlan, "setupFile" | "environment"> & Required<PackageTestingOptions> & { setupFile: string | null; mirrorRoot: string } {
  const selected = normalizePackageTesting(entry);
  const scope = normalizedPath(paths.packages, "paths.packages");
  if (!selected.path.startsWith(`${scope}/`)) throw new TypeError("testing.packages.path must identify a package below paths.packages.");
  const root = `${selected.path}/${selected.tests}`;
  return { runner: "vitest" as const, layout: "mirrored" as const, ...selected, root, source: `${selected.path}/${selected.source}`,
    mirrorRoot: `${root}/src`, featureRoot: null, e2eRoot: `${root}/${catalog.directories.e2e}`,
    setupFile: selected.environment === "jsdom" ? `${root}/setup.ts` : null,
    supportRoot: `${root}/support`, configFile: `${selected.path}/vitest.config.js`, manifest: `${selected.path}/package.json`,
    include: [`${root}/**/*.{unit,integration,e2e}.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}`],
    exclude: [`${root}/${catalog.directories.e2e}/**`, "**/node_modules/**", "**/dist/**"],
    dependencies: dependencies(selected.environment, selected.coverage), commands: commands(selected.coverage, false), review: [...catalog.review],
  };
}
