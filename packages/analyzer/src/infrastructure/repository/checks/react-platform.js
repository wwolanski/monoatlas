import fs from "node:fs";
import path from "node:path";

import semver from "semver";

import runtimeCatalog from "#src/domain/architecture/seed-runtime-catalog.json" with { type: "json" };
import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";

export const REACT_PLATFORM_RULE_ID = "DEPS-007";
const RUNTIME = runtimeCatalog["react-vite"];
const DECLARATION_FIELDS = ["devDependencies", "optionalDependencies", "peerDependencies"];

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function packageManifestPath(root, directory) {
  const physicalRoot = fs.realpathSync(root);
  let current = path.resolve(directory);
  try {
    current = fs.realpathSync(current);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (!inside(physicalRoot, current)) {
    throw new TypeError(`The package owning paths.source resolves outside the repository root: ${directory}`);
  }
  while (inside(physicalRoot, current)) {
    const candidate = path.join(current, "package.json");
    try {
      const stat = fs.lstatSync(candidate);
      if (stat.isSymbolicLink()) throw new TypeError(`UI package manifest must not be a symbolic link: ${candidate}`);
      if (stat.isFile()) return candidate;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    if (current === physicalRoot) break;
    current = path.dirname(current);
  }
  return path.join(physicalRoot, "package.json");
}

export function reactPlatformScope({ root = process.cwd(), paths = {} } = {}) {
  const absoluteRoot = fs.realpathSync(path.resolve(root));
  const source = typeof paths.source === "string" && paths.source !== ""
    ? path.resolve(absoluteRoot, paths.source)
    : absoluteRoot;
  let manifestPath;
  try {
    manifestPath = packageManifestPath(absoluteRoot, source);
  } catch (error) {
    return {
      kind: "paths",
      paths: [],
      coverage: "unknown",
      description: `Could not resolve the source-owning package manifest: ${error.message}`,
    };
  }
  const relativeManifest = path.relative(absoluteRoot, manifestPath).split(path.sep).join("/") || "package.json";
  return {
    kind: "paths",
    paths: [relativeManifest],
    coverage: "complete",
    description: `Checks the package manifest that owns paths.source: ${relativeManifest}.`,
  };
}

function readManifest(manifestPath) {
  try {
    const value = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw new Error(`Could not read UI package manifest "${manifestPath}": ${error.message}`, { cause: error });
  }
}

function resolveInstalledVersion(root, manifestPath, packageName) {
  const boundary = fs.realpathSync(root);
  let current = path.dirname(manifestPath);
  while (inside(boundary, current)) {
    const packageDirectory = path.join(current, "node_modules", ...packageName.split("/"));
    try {
      if (fs.statSync(packageDirectory).isDirectory()) {
        const manifest = readManifest(path.join(packageDirectory, "package.json"));
        if (manifest.name !== packageName) return null;
        return typeof manifest.version === "string" ? manifest.version : null;
      }
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
    }
    const parent = path.dirname(current);
    if (parent === current || !inside(boundary, parent)) return null;
    current = parent;
  }
  return null;
}

function rangeSupportsOnlyMajor(range, major) {
  if (semver.validRange(range) === null) return false;
  return semver.subset(range, `>=${major}.0.0 <${major + 1}.0.0`, { includePrerelease: false });
}

function packageProblem(packageName, supportedVersion, manifest, installedVersion) {
  const range = manifest.dependencies?.[packageName];
  const supportedMajor = semver.major(supportedVersion);
  const problems = [];
  const additionalFields = DECLARATION_FIELDS.filter((field) =>
    typeof manifest[field]?.[packageName] === "string",
  );
  if (typeof range !== "string" || range.trim() === "") {
    problems.push(additionalFields.length
      ? `${packageName} is declared in ${additionalFields.join(" and ")}; the application runtime must declare it in dependencies`
      : `package.json does not declare ${packageName} in dependencies`);
  } else if (!rangeSupportsOnlyMajor(range, supportedMajor)) {
    problems.push(`dependencies.${packageName} must be restricted to supported v${supportedMajor}`);
  }
  if (typeof range === "string" && additionalFields.length) {
    problems.push(`${packageName} is also declared in ${additionalFields.join(" and ")}; keep one runtime declaration in dependencies`);
  }
  if (!installedVersion || semver.valid(installedVersion) === null) {
    problems.push(`${packageName} is not installed or has no valid version`);
  } else {
    if (semver.major(installedVersion) !== supportedMajor) {
      problems.push(`installed version is ${installedVersion}; supported major is v${supportedMajor}`);
    }
    if (semver.prerelease(installedVersion)?.length > 0) {
      problems.push(`installed version ${installedVersion} is a prerelease; only stable v${supportedMajor} releases are supported`);
    }
    if (typeof range === "string" && semver.validRange(range) !== null && !semver.satisfies(installedVersion, range)) {
      problems.push(`dependencies.${packageName} does not include installed version ${installedVersion}`);
    }
  }
  return problems;
}

/** Require React and React DOM in the package that owns the configured source root. */
export function checkReactPlatform({ root = process.cwd(), paths = {}, ruleControls = {} } = {}) {
  const absoluteRoot = fs.realpathSync(path.resolve(root));
  const control = getRuleControl(ruleControls, REACT_PLATFORM_RULE_ID);
  if (!control.enabled) return [];
  if (Object.keys(control.options).length > 0) {
    throw new TypeError(`rules.${REACT_PLATFORM_RULE_ID}.options does not accept options`);
  }

  const source = typeof paths.source === "string" && paths.source !== ""
    ? path.resolve(absoluteRoot, paths.source)
    : absoluteRoot;
  const manifestPath = packageManifestPath(absoluteRoot, source);
  const relativeManifest = path.relative(absoluteRoot, manifestPath).split(path.sep).join("/") || "package.json";
  if (!isRuleEnabled(ruleControls, REACT_PLATFORM_RULE_ID, relativeManifest, { root: absoluteRoot })) return [];

  const manifest = readManifest(manifestPath);
  const installedVersions = Object.fromEntries(Object.keys(RUNTIME.dependencies).map((packageName) => [
    packageName,
    resolveInstalledVersion(absoluteRoot, manifestPath, packageName),
  ]));
  const diagnostics = [];
  for (const [packageName, supportedVersion] of Object.entries(RUNTIME.dependencies)) {
    const installedVersion = installedVersions[packageName];
    const problems = packageProblem(packageName, supportedVersion, manifest, installedVersion);
    if (packageName === "react-dom" &&
        semver.valid(installedVersions.react) !== null &&
        semver.valid(installedVersions["react-dom"]) !== null &&
        installedVersions.react !== installedVersions["react-dom"]) {
      problems.push(`installed react-dom version ${installedVersions["react-dom"]} must exactly match installed react version ${installedVersions.react}`);
    }
    if (problems.length === 0) continue;
    const supportedMajor = semver.major(supportedVersion);
    diagnostics.push(createDiagnostic({
      ruleId: REACT_PLATFORM_RULE_ID,
      capability: "project.ui.react-runtime",
      provider: { id: "repoatlas", rule: "react-platform", version: "1" },
      severity: control.severity ?? "error",
      certainty: "deterministic",
      location: { file: relativeManifest },
      message: `The package owning paths.source must use React as its UI runtime. ${problems.join("; ")}. Declare ${packageName} in ${relativeManifest} with a range restricted to supported v${supportedMajor}, then install dependencies for that package.`,
      evidence: { package: packageName, manifest: relativeManifest, declaredRange: manifest.dependencies?.[packageName] ?? null, installedVersion, supportedMajor },
      fix: { available: false, automatic: false },
    }));
  }
  return diagnostics;
}
