import fs from "node:fs";
import path from "node:path";

import { matchesPathGlob } from "#src/domain/configuration/path-glob.js";

import { TEST_CODE_EXTENSIONS, DEFAULT_TESTING_CONFIG } from "#src/domain/configuration/testing-policy.js";

const DEFAULT_TEST_FILE_PATTERNS = DEFAULT_TESTING_CONFIG.filePatterns;
const DEFAULT_TEST_EXTERNAL_PATTERNS = DEFAULT_TESTING_CONFIG.externalPatterns;
const DEFAULT_TEST_SUPPORT_PATTERNS = DEFAULT_TESTING_CONFIG.supportPatterns;

function normalizeSlashes(value) {
  return value.split(path.sep).join("/");
}

function repositoryRoot(settings, cwd) {
  return path.resolve(cwd, settings?.root || ".");
}

function absoluteFilename(filename, cwd) {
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

function isInside(parentPath, candidatePath) {
  const relative = path.relative(parentPath, candidatePath);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

function isDirectory(candidate) {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function matchesAny(relativeFilename, patterns) {
  return patterns.some((pattern) =>
    matchesPathGlob(relativeFilename, pattern),
  );
}

export function effectiveTestRoots(paths = {}, testing = {}) {
  const configuredRoots = Array.isArray(testing.roots) ? testing.roots : [];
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

export function testFilePatterns(paths = {}, testing = {}) {
  const roots = effectiveTestRoots(paths, testing);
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

/**
 * Classify a source file as a module-owned test, an external test, or regular
 * production code. Explicit external patterns and the longest matching root
 * take precedence. A mirrored root maps its first child directory to a real
 * feature directory; unknown children remain external.
 */
export function classifyTestFile(filename, settings = {}, cwd = process.cwd()) {
  const absolute = absoluteFilename(filename, cwd);
  if (!absolute) return null;

  const root = repositoryRoot(settings, cwd);
  if (!isInside(root, absolute)) return null;
  const relative = normalizeSlashes(path.relative(root, absolute));
  const testing = settings.testing ?? {};
  const paths = settings.paths ?? {};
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
    if (mirrorSource && relative.startsWith(`${mirrorSource}/`) && mirroredFeatures && relative.startsWith(`${mirroredFeatures}/`)) {
      const remainder = relative.slice(mirroredFeatures.length + 1);
      const [featureName, ...remaining] = remainder.split("/");
      const featureRoot = path.normalize(path.resolve(root, features, featureName));
      if (remaining.length > 0 && isDirectory(featureRoot)) {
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
      if (isDirectory(featureRoot)) {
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
