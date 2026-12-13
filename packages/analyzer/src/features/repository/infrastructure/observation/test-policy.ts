import fs from "node:fs";
import path from "node:path";

import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { resolveTestingFileOwner } from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import { TEST_CODE_EXTENSIONS, DEFAULT_TESTING_CONFIG } from "#src/features/configuration/index.js";

type TestPaths = { source?: string; tests?: string | null; features?: string | null };
interface TestOptions {
  roots?: readonly {path: string; ownership: string}[];
  filePatterns?: readonly string[];
  externalPatterns?: readonly string[];
  supportPatterns?: readonly string[];
  testingSystem?: TestingSystemModel;
}
interface TestSettings { root?: string; paths?: TestPaths; testing?: TestOptions; testingSystem?: TestingSystemModel }
type Classification = { relative: string; support: boolean } &
  ({kind: "module"; feature: { name: string; root: string }} | {kind: "external"; feature?: undefined});

const DEFAULT_TEST_FILE_PATTERNS = DEFAULT_TESTING_CONFIG.filePatterns;
const DEFAULT_TEST_EXTERNAL_PATTERNS = DEFAULT_TESTING_CONFIG.externalPatterns;
const DEFAULT_TEST_SUPPORT_PATTERNS = DEFAULT_TESTING_CONFIG.supportPatterns;

function normalizeSlashes(value: string) {
  return value.split(path.sep).join("/");
}

function repositoryRoot(settings: TestSettings, cwd: string) {
  return path.resolve(cwd, settings?.root || ".");
}

function absoluteFilename(filename: string, cwd: string) {
  if (
    typeof filename !== "string" ||
    filename === "" ||
    filename === "<input>" ||
    filename === "<text>"
  ) {
    return null;
  }
  return path.normalize(
    path.isAbsolute(filename) ? filename : path.resolve(cwd, filename),
  );
}

function isInside(parentPath: string, candidatePath: string) {
  const relative = path.relative(parentPath, candidatePath);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

export function isDirectory(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function matchesAny(relativeFilename: string, patterns: readonly string[]) {
  return patterns.some((pattern) =>
    matchesPathGlob(relativeFilename, pattern),
  );
}

function repoPathInside(parent: string, child: string) {
  return parent === "." || parent === child || child.startsWith(`${parent}/`);
}

function declaredTestingClassification(relative: string, system: TestingSystemModel | undefined, repositoryRoot: string): Classification | null {
  if (system?.apiVersion !== "monoatlas.testing-system/v1") return null;
  const matchingSuites = system.suites.filter((suite) =>
    suite.files?.include?.some((pattern) => matchesPathGlob(relative, pattern)) &&
    !suite.files?.exclude?.some((pattern) => matchesPathGlob(relative, pattern)));
  const ownership = resolveTestingFileOwner(system, relative, {
    ...(matchingSuites.length === 1 ? { suiteId: matchingSuites[0].id } : {}),
  });
  const owner = system.owners.find((entry) => entry.owner === ownership.owner);
  if (owner && repoPathInside(owner.testRoot, relative)) {
    const fromTestRoot = relative === owner.testRoot ? "" : relative.slice(owner.testRoot === "." ? 0 : owner.testRoot.length + 1);
    const [category] = fromTestRoot.split("/");
    if (["integration", "e2e", "fixtures", "fixture", "support"].includes(category?.toLowerCase())) {
      return { kind: "external", support: category?.toLowerCase() === "support", relative };
    }

    const matchingUnits = Object.entries(owner.unitPaths ?? {}).filter(([, unitPath]) =>
      typeof unitPath === "string" && unitPath !== "." && repoPathInside(unitPath, fromTestRoot) && unitPath !== fromTestRoot)
      .sort((left, right) => right[1].length - left[1].length);
    const selectedUnit = matchingUnits[0];
    const ambiguousUnit = selectedUnit && matchingUnits.some(([unitId, unitPath]) =>
      unitPath === selectedUnit[1] && unitId !== selectedUnit[0]);
    if (selectedUnit && !ambiguousUnit) {
      const unitPath = path.posix.join(owner.root ?? ".", selectedUnit[1]);
      return { kind: "module", support: false, relative,
        feature: { name: selectedUnit[0], root: path.resolve(repositoryRoot, unitPath) } };
    }
    return { kind: "external", support: false, relative };
  }

  const selectedSuite = matchingSuites.length === 1 ? matchingSuites[0] : null;
  return selectedSuite && (!ownership.owner || ownership.owner === selectedSuite.owner)
    ? { kind: "external", support: false, relative } : null;
}

export function effectiveTestRoots(paths: TestPaths = {}, testing: TestOptions = {}): { path: string; ownership: string }[] {
  const configuredRoots: NonNullable<TestOptions["roots"]> = Array.isArray(testing.roots) ? testing.roots : [];
  const roots = configuredRoots.map((root) => ({ ...root }));
  if (
    typeof paths.tests === "string" &&
    paths.tests !== "" &&
    !roots.some((root) => root.path === paths.tests)
  ) {
    roots.push({ path: paths.tests, ownership: "external" });
  }
  return roots;
}

export function testFilePatternsWith(useEffectiveTestRoots: typeof effectiveTestRoots, paths: TestPaths = {}, testing: TestOptions = {}): string[] {
  const roots = useEffectiveTestRoots(paths, testing);
  return [
    ...new Set([
      ...roots.map(
        (root) => `${root.path}/**/*.${TEST_CODE_EXTENSIONS}`,
      ),
      ...(testing.filePatterns ?? DEFAULT_TEST_FILE_PATTERNS),
      ...(testing.supportPatterns ?? DEFAULT_TEST_SUPPORT_PATTERNS),
    ]),
  ];
}

export const testFilePatterns = testFilePatternsWith.bind(undefined, effectiveTestRoots);

/**
 * Classify a source file as a module-owned test, an external test, or regular
 * production code. Explicit external patterns and the longest matching root
 * take precedence. A mirrored root maps its first child directory to a real
 * feature directory; unknown children remain external.
 */
export function classifyTestFileWith(useIsDirectory: typeof isDirectory, filename: string, settings: TestSettings = {}, cwd = process.cwd()): Classification | null {
  const absolute = absoluteFilename(filename, cwd);
  if (!absolute) return null;

  const root = repositoryRoot(settings, cwd);
  if (!isInside(root, absolute)) return null;
  const relative = normalizeSlashes(path.relative(root, absolute));
  const testing = settings.testing ?? {};
  const paths = settings.paths ?? {};
  const declaredSystem = settings.testingSystem ?? testing.testingSystem;
  if (declaredSystem) return declaredTestingClassification(relative, declaredSystem, root);
  const roots = effectiveTestRoots(paths, testing)
    .map((entry) => ({
      ...entry,
      absolute: path.normalize(path.resolve(root, entry.path)),
    }))
    .filter((entry) => isInside(entry.absolute, absolute))
    .sort((left, right) => right.absolute.length - left.absolute.length);
  const filePatterns = testing.filePatterns ?? DEFAULT_TEST_FILE_PATTERNS;
  const supportPatterns =
    testing.supportPatterns ?? DEFAULT_TEST_SUPPORT_PATTERNS;
  const isSupport = matchesAny(relative, supportPatterns);
  if (roots.length === 0 && !isSupport && !matchesAny(relative, filePatterns)) {
    return null;
  }

  const matchedRoot = roots[0];
  if (matchedRoot?.ownership === "mirrored") {
    const rootRelative = path.relative(matchedRoot.absolute, absolute);
    const reserved = new Set(["integration", "e2e", "fixtures", "support"]);
    const rootCategory = normalizeSlashes(rootRelative).split("/")[0];
    if (reserved.has(rootCategory)) return { kind: "external", support: isSupport, relative };

    // A mirror reflects the owner's entire source tree beneath tests/src. The
    // test filename and suite level never grant or remove local ownership.
    const source = typeof paths.source === "string" ? paths.source.replace(/\\/g, "/") : "";
    const tests = typeof paths.tests === "string" ? paths.tests.replace(/\\/g, "/") : "";
    const features = typeof paths.features === "string" ? paths.features.replace(/\\/g, "/") : null;
    const mirrorSource = tests ? `${tests}/src` : "";
    const mirroredFeatures = features && source && features.startsWith(`${source}/`)
      ? `${mirrorSource}/${features.slice(source.length + 1)}` : null;
    if (mirrorSource && relative.startsWith(`${mirrorSource}/`) && features && mirroredFeatures && relative.startsWith(`${mirroredFeatures}/`)) {
      const remainder = relative.slice(mirroredFeatures.length + 1);
      const [featureName, ...remaining] = remainder.split("/");
      const featureRoot = path.normalize(path.resolve(root, features, featureName));
      if (remaining.length > 0 && useIsDirectory(featureRoot)) {
        return { kind: "module", support: isSupport, relative,
          feature: { name: featureName, root: featureRoot } };
      }
    }

    const externalPatterns = testing.externalPatterns ?? DEFAULT_TEST_EXTERNAL_PATTERNS;
    if (matchesAny(relative, externalPatterns)) return { kind: "external", support: isSupport, relative };
    const [featureName, ...remaining] = rootRelative.split(path.sep);
    const configuredFeatures = paths.features;
    if (
      remaining.length > 0 &&
      featureName &&
      featureName !== "." &&
      typeof configuredFeatures === "string" &&
      configuredFeatures !== ""
    ) {
      const featureRoot = path.normalize(
        path.resolve(root, configuredFeatures, featureName),
      );
      if (useIsDirectory(featureRoot)) {
        return {
          kind: "module",
          support: isSupport,
          relative,
          feature: { name: featureName, root: featureRoot },
        };
      }
    }
    return { kind: "external", support: isSupport, relative };
  }
  if (matchedRoot) {
    return { kind: "external", support: isSupport, relative };
  }

  const externalPatterns = testing.externalPatterns ?? DEFAULT_TEST_EXTERNAL_PATTERNS;
  if (matchesAny(relative, externalPatterns)) return { kind: "external", support: isSupport, relative };

  const configuredFeatures = paths.features;
  if (typeof configuredFeatures === "string" && configuredFeatures !== "") {
    const featuresRoot = path.normalize(path.resolve(root, configuredFeatures));
    if (isInside(featuresRoot, absolute)) {
      const [featureName] = path.relative(featuresRoot, absolute).split(path.sep);
      if (featureName && featureName !== ".") {
        return {
          kind: "module",
          support: isSupport,
          relative,
          feature: {
            name: featureName,
            root: path.normalize(path.join(featuresRoot, featureName)),
          },
        };
      }
    }
  }

  return { kind: "external", support: isSupport, relative };
}

export const classifyTestFile = classifyTestFileWith.bind(undefined, isDirectory);
