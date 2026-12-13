import fs from "node:fs";
import path from "node:path";

import semver from "semver";

import { seedRuntimeCatalog as runtimeCatalog } from "#src/features/architecture/catalogs.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled, resolveRepositoryRoot } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

const RULE_IDS = ["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012", "DEPS-013"];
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

/**
 * @param {{ root?: string, repositoryRoot?: string, paths?: object, ruleControls?: object }} [options]
 */
export function reactPlatformScope({ root = process.cwd(), repositoryRoot, paths = {} } = {}) {
  const scopeRoot = fs.realpathSync(path.resolve(root));
  const absoluteRoot = fs.realpathSync(path.resolve(repositoryRoot ?? root));
  const source = typeof paths.source === "string" && paths.source !== ""
    ? path.resolve(scopeRoot, paths.source)
    : scopeRoot;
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

function packageProblems(packageName, supportedVersion, manifest, installedVersion) {
  const range = manifest.dependencies?.[packageName];
  const supportedMajor = semver.major(supportedVersion);
  const problems = new Map(RULE_IDS.slice(0, 5).map((ruleId) => [ruleId, []]));
  const additionalFields = DECLARATION_FIELDS.filter((field) =>
    typeof manifest[field]?.[packageName] === "string",
  );
  if (typeof range !== "string" || range.trim() === "") {
    problems.get("DEPS-008").push({ kind: "missing-runtime-declaration", reason: additionalFields.length
      ? `${packageName} is declared in ${additionalFields.join(" and ")}; the application runtime must declare it in dependencies`
      : `package.json does not declare ${packageName} in dependencies` });
  } else if (!rangeSupportsOnlyMajor(range, supportedMajor)) {
    problems.get("DEPS-010").push({ kind: "unsupported-declaration-range", field: "dependencies", range, reason: `dependencies.${packageName} must be restricted to supported v${supportedMajor}` });
  }
  if (typeof range === "string" && additionalFields.length) {
    problems.get("DEPS-008").push({ kind: "duplicate-runtime-declaration", fields: additionalFields, reason: `${packageName} is also declared in ${additionalFields.join(" and ")}; keep one runtime declaration in dependencies` });
  }
  if (!installedVersion || semver.valid(installedVersion) === null) {
    problems.get("DEPS-012").push({ kind: "unresolved-or-invalid-installed-version", reason: `${packageName} is not installed or has no valid version` });
  } else {
    if (semver.major(installedVersion) !== supportedMajor) {
      problems.get("DEPS-009").push({ kind: "unsupported-installed-major", version: installedVersion, reason: `installed version is ${installedVersion}; supported major is v${supportedMajor}` });
    }
    if (semver.prerelease(installedVersion)?.length > 0) {
      problems.get("DEPS-009").push({ kind: "prerelease-installed-version", version: installedVersion, reason: `installed version ${installedVersion} is a prerelease; only stable v${supportedMajor} releases are supported` });
    }
    if (typeof range === "string" && semver.validRange(range) !== null && !semver.satisfies(installedVersion, range)) {
      problems.get("DEPS-011").push({ kind: "installed-outside-declared-range", field: "dependencies", range, version: installedVersion, reason: `dependencies.${packageName} does not include installed version ${installedVersion}` });
    }
  }
  return problems;
}

/** Require React and React DOM in the package that owns the configured source root.
 * @param {{ root?: string, repositoryRoot?: string, paths?: object, ruleControls?: object }} [options]
 */
export function checkReactPlatform({ root = process.cwd(), repositoryRoot, paths = {}, ruleControls = {} } = {}) {
  const scopeRoot = fs.realpathSync(path.resolve(root));
  const absoluteRoot = fs.realpathSync(path.resolve(repositoryRoot ?? resolveRepositoryRoot(scopeRoot)));
  const controls = Object.fromEntries(RULE_IDS.map((ruleId) => [ruleId, getRuleControl(ruleControls, ruleId)]));
  for (const [ruleId, control] of Object.entries(controls)) {
    if (Object.keys(control.options).length > 0) throw new TypeError(`rules.${ruleId}.options does not accept options`);
  }
  if (RULE_IDS.every((ruleId) => !controls[ruleId].enabled)) return [];

  const source = typeof paths.source === "string" && paths.source !== ""
    ? path.resolve(scopeRoot, paths.source)
    : scopeRoot;
  const manifestPath = packageManifestPath(absoluteRoot, source);
  const relativeManifest = path.relative(absoluteRoot, manifestPath).split(path.sep).join("/") || "package.json";
  if (RULE_IDS.every((ruleId) => !controls[ruleId].enabled || !isRuleEnabled(ruleControls, ruleId, relativeManifest, { root: absoluteRoot }))) return [];

  const manifest = readManifest(manifestPath);
  const ownerRelativeManifest = path.relative(scopeRoot, manifestPath).split(path.sep).join("/") || "package.json";
  const installedVersions = Object.fromEntries(Object.keys(RUNTIME.dependencies).map((packageName) => [
    packageName,
    resolveInstalledVersion(absoluteRoot, manifestPath, packageName),
  ]));
  const diagnostics = [];
  const problemsByPackage = new Map();
  for (const [packageName, supportedVersion] of Object.entries(RUNTIME.dependencies)) {
    const installedVersion = installedVersions[packageName];
    problemsByPackage.set(packageName, packageProblems(packageName, supportedVersion, manifest, installedVersion));
  }
  for (const [packageName, packageProblemsById] of problemsByPackage) {
    const supportedVersion = RUNTIME.dependencies[packageName];
    const installedVersion = installedVersions[packageName];
    const supportedMajor = semver.major(supportedVersion);
    for (const [ruleId, findings] of packageProblemsById) {
      const control = controls[ruleId];
      if (!findings.length || !control.enabled || !isRuleEnabled(ruleControls, ruleId, relativeManifest, { root: absoluteRoot })) continue;
      diagnostics.push(createDiagnostic({
        ruleId, capability: "project.dependencies.required-packages",
        provider: { id: "monoatlas", rule: "react-platform", version: "2" },
        severity: control.severity ?? "error", certainty: "deterministic", location: { file: ownerRelativeManifest },
        message: `The package owning paths.source must use React as its UI runtime. ${findings.map(({ reason }) => reason).join("; ")}. Resolve ${packageName} in ${relativeManifest} for the supported v${supportedMajor} runtime.`,
        evidence: { package: packageName, manifest: relativeManifest, declaredRange: manifest.dependencies?.[packageName] ?? null, installedVersion, supportedMajor, findings, kind: findings[0].kind },
        fix: { available: false, automatic: false },
      }));
    }
  }
  const react = installedVersions.react;
  const reactDom = installedVersions["react-dom"];
  if (semver.valid(react) !== null && semver.valid(reactDom) !== null && react !== reactDom && controls["DEPS-013"].enabled &&
      isRuleEnabled(ruleControls, "DEPS-013", relativeManifest, { root: absoluteRoot })) {
    const control = controls["DEPS-013"];
    diagnostics.push(createDiagnostic({
      ruleId: "DEPS-013", capability: "project.ui.react-runtime",
      provider: { id: "monoatlas", rule: "react-platform", version: "2" }, severity: control.severity ?? "error",
      certainty: "deterministic", location: { file: ownerRelativeManifest },
      message: `Installed React version ${react} and React DOM version ${reactDom} must match exactly. Install the same exact version of both packages in ${relativeManifest}.`,
      evidence: { kind: "react-runtime-version-mismatch", manifest: relativeManifest, reactVersion: react, reactDomVersion: reactDom },
      fix: { available: false, automatic: false },
    }));
  }
  return diagnostics;
}
