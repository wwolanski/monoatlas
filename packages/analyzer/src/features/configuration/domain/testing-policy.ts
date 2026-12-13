import { resolveClientTesting } from "#src/features/architecture/index.js";

export const TEST_CODE_EXTENSIONS = "{cjs,cts,js,jsx,mjs,mts,ts,tsx}";

const DEFAULT_TEST_FILE_PATTERNS = Object.freeze([
  `**/__tests__/**/*.${TEST_CODE_EXTENSIONS}`,
  `**/{test,tests}/**/*.${TEST_CODE_EXTENSIONS}`,
  `**/*.{test,spec}.${TEST_CODE_EXTENSIONS}`,
]);

const DEFAULT_TEST_EXTERNAL_PATTERNS = Object.freeze([
  `**/{integration,e2e,contract,contracts,acceptance}/**/*.${TEST_CODE_EXTENSIONS}`,
  `**/*.{integration,e2e,contract,acceptance}.{test,spec}.${TEST_CODE_EXTENSIONS}`,
]);

const DEFAULT_TEST_SUPPORT_PATTERNS = Object.freeze([
  `**/{fixtures,mocks,__mocks__,testing}/**/*.${TEST_CODE_EXTENSIONS}`,
]);

export const DEFAULT_TESTING_CONFIG = Object.freeze({
  roots: Object.freeze([]),
  filePatterns: DEFAULT_TEST_FILE_PATTERNS,
  externalPatterns: DEFAULT_TEST_EXTERNAL_PATTERNS,
  supportPatterns: DEFAULT_TEST_SUPPORT_PATTERNS,
});

export interface TestRoot {
  path: string;
  ownership: string;
}

export interface TestingPolicy {
  client?: object | null;
  roots: readonly TestRoot[];
}

type TestPaths = { source?: string; tests?: string | null; features?: string | null };
type Application = { id: string; testing?: object | null };

/** Project explicit client testing choices into the shared test-owner classifier. */
export function deriveClientTestingRoots(paths: TestPaths, testing: TestingPolicy): TestingPolicy {
  if (!testing.client) return testing;
  const plan = resolveClientTesting(paths, testing.client);
  if (!plan.featureRoot) return testing;
  return { ...testing, roots: [
    ...testing.roots.filter((entry) => entry.path !== plan.featureRoot),
    { path: plan.featureRoot, ownership: "mirrored" },
  ] };
}

/** Resolve one application's client testing policy without leaking another owner's mirror. */
export function deriveApplicationTestingRoots(paths: TestPaths, testing: TestingPolicy, application: Application,
  applications: Record<string, Pick<Application, "testing">> = {}): TestingPolicy {
  const authored = applications?.[application.id];
  const hasAuthoredPolicy = authored && Object.hasOwn(authored, "testing");
  const hasModelPolicy = Object.hasOwn(application, "testing") && application.testing != null;
  const hasOwnerPolicy = hasAuthoredPolicy || hasModelPolicy;
  const client = hasAuthoredPolicy
    ? authored.testing
    : hasModelPolicy
      ? application.testing
      : testing.client;
  const roots = hasOwnerPolicy
    ? (testing.roots ?? []).filter((entry) => entry.ownership !== "mirrored" ||
      typeof paths.tests === "string" &&
      (entry.path === paths.tests || entry.path.startsWith(`${paths.tests}/`)))
    : testing.roots;
  const { client: inheritedClient, ...shared } = testing;
  void inheritedClient;
  return deriveClientTestingRoots(paths, {
    ...shared,
    ...(roots === undefined ? {} : { roots }),
    ...(client == null ? {} : { client }),
  });
}
