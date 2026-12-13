import { composeReferenceArchitecture } from "#src/features/architecture/domain/compose-reference.js";
import { normalizeDecisionArchitecture } from "#src/features/architecture/domain/decisions.js";
import { assertFeatureName } from "#src/features/architecture/domain/feature-name.js";
import type {
  ArchitectureInput, DecisionReferenceArchitecture, ExplicitArchitecture, NormalizedArchitecture, ReferenceArchitectureOptions,
} from "#src/features/architecture/domain/model.types.js";

// Browser-safe contract shared by the reference explorer, seed and checks.
const LAYERS = Object.freeze({
  domain: "domain", application: "application", infrastructure: "infrastructure",
  ui: "ui", composition: "composition",
});

function mapping(value: unknown, field: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${field} must be a mapping`);
  }
}

function relativeName(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value)) {
    throw new TypeError(`${field} must be a single directory name (letters, digits, hyphens or underscores)`);
  }
  return value;
}

export function normalizeArchitecture(value: object): NormalizedArchitecture;
export function normalizeArchitecture(value?: unknown): NormalizedArchitecture | null;
export function normalizeArchitecture(value?: unknown): NormalizedArchitecture | null {
  if (value === undefined || value === null) return null;
  mapping(value, "architecture");
  if (value.version !== undefined && value.version !== 2) {
    throw new TypeError("architecture.version must be 2. To reinitialize an older repository, move .monoatlas/config.yaml to a backup, run `matlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.");
  }
  if (value.layers !== undefined) mapping(value.layers, "architecture.layers");
  const layers = { ...LAYERS, ...value.layers };
  for (const [role, name] of Object.entries(layers)) {
    if (!Object.hasOwn(LAYERS, role)) throw new TypeError(`architecture.layers has unknown role "${role}"`);
    relativeName(name, `architecture.layers.${role}`);
    if (role === "ui" && name !== "ui") {
      throw new TypeError('architecture.layers.ui is fixed to "ui" for the supported React feature layout');
    }
    if (["index", "tests", "__tests__"].includes(name)) throw new TypeError(`architecture.layers.${role} uses a reserved name`);
  }
  if (new Set(Object.values(layers)).size !== Object.keys(layers).length) {
    throw new TypeError("architecture.layers must use distinct directory names");
  }
  return normalizeDecisionArchitecture({ ...value, version: 2 }, layers);
}

function safePath(value: unknown, field: string) {
  if (typeof value !== "string" || !value || value.startsWith("/") || /[\\:*?{}\u005B\u005D]/.test(value) ||
      value.split("/").some((part) => !part || part === ".." || part === ".")) {
    throw new TypeError(`${field} must be a normalized repository-relative directory`);
  }
  return value;
}

export function createReferenceArchitecture(
  { architecture = {}, paths = {}, featureName = "example" }: ReferenceArchitectureOptions<ArchitectureInput | ExplicitArchitecture> = {},
): DecisionReferenceArchitecture {
  const options = normalizeArchitecture(architecture ?? {});
  assertFeatureName(featureName, "featureName must be a single directory name (letters, digits, hyphens or underscores); reserved names are not allowed");
  if (paths.features === null) throw new TypeError("feature-layered requires paths.features");
  const source = safePath(paths.source ?? "src", "paths.source");
  const features = safePath(paths.features ?? `${source}/features`, "paths.features");
  // A closed source root needs an unambiguous, immediate feature scope.
  if (!features.startsWith(`${source}/`) || features.slice(source.length + 1).includes("/") ||
      ["app", "shared", "assets"].includes(features.slice(source.length + 1))) {
    throw new TypeError("feature-layered requires paths.features to be a distinct immediate child of paths.source");
  }
  const packages = paths.packages === null ? null : safePath(paths.packages ?? "packages", "paths.packages");
  const tests = paths.tests === null ? null : safePath(paths.tests ?? "tests", "paths.tests");
  for (const [name, value] of [["packages", packages], ["tests", tests]]) {
    if (value && (value === source || value.startsWith(`${source}/`) || source.startsWith(`${value}/`))) {
      throw new TypeError(`feature-layered requires paths.${name} outside paths.source`);
    }
  }
  if (packages && tests && (packages === tests || packages.startsWith(`${tests}/`) || tests.startsWith(`${packages}/`))) {
    throw new TypeError("paths.packages and paths.tests must not overlap");
  }
  return composeReferenceArchitecture({ architecture: options, source, features, packages, tests, featureName });
}
