import fs from "node:fs";
import path from "node:path";

import semver from "semver";

import { isIgnoredPath } from "#src/infrastructure/repository/ignored-path.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";
import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { libraryIntegrationManifestScopes } from "#src/infrastructure/repository/checks/library-integration-manifests.js";

export const LIBRARY_DEPENDENCIES_RULE_ID = "DEPS-006";

function relativePath(root, absolute) {
  return path.relative(root, absolute).split(path.sep).join("/") || ".";
}

function readManifest(manifestPath) {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      throw new TypeError("expected a JSON object");
    }
    return manifest;
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw new Error(`Invalid package manifest at "${manifestPath}": ${error.message}`, { cause: error });
  }
}

function resolveInstalledPackage(root, fromDirectory, packageName) {
  let current = path.resolve(fromDirectory);
  while (true) {
    const candidate = path.join(current, "node_modules", ...packageName.split("/"));
    try {
      if (fs.statSync(candidate).isDirectory()) {
        const manifestPath = path.join(candidate, "package.json");
        const manifest = readManifest(manifestPath);
        return {
          path: path.relative(root, manifestPath).split(path.sep).join("/"),
          version: typeof manifest.version === "string" ? manifest.version : null,
        };
      }
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function declaredVersions(manifest, packageDefinition) {
  return packageDefinition.manifestFields
    .filter((field) => typeof manifest[field]?.[packageDefinition.name] === "string")
    .map((field) => ({
      field,
      range: manifest[field][packageDefinition.name],
    }));
}

function rangeSupportsOnlyMajor(range, supportedMajor) {
  if (semver.validRange(range) === null) return false;
  return semver.subset(
    range,
    `>=${supportedMajor}.0.0 <${supportedMajor + 1}.0.0`,
    // Supported integration contracts target stable releases.
    { includePrerelease: false },
  );
}

function packageProblems(packageDefinition, manifest, installed) {
  const declarations = declaredVersions(manifest, packageDefinition);
  const problems = [];
  if (declarations.length === 0) {
    problems.push(`package.json does not declare ${packageDefinition.name} in ${packageDefinition.manifestFields.join(", ")}`);
  }

  for (const { field, range } of declarations) {
    if (!rangeSupportsOnlyMajor(range, packageDefinition.supportedMajor)) {
      problems.push(`${field} declares unsupported range ${JSON.stringify(range)}; use a range restricted to v${packageDefinition.supportedMajor}`);
    }
  }

  if (!installed) {
    problems.push(`the package resolver could not find an installed ${packageDefinition.name}`);
  } else if (!installed.version || semver.valid(installed.version) === null) {
    problems.push(`${installed.path} has no valid installed version`);
  } else {
    const actual = semver.parse(installed.version);
    if (actual.major !== packageDefinition.supportedMajor) {
      problems.push(`the resolved installed version is ${actual.version}; only v${packageDefinition.supportedMajor} is supported`);
    }
    if (actual.prerelease.length > 0) {
      problems.push(`the resolved installed version is prerelease ${actual.version}; only stable v${packageDefinition.supportedMajor} releases are supported`);
    }
    for (const { field, range } of declarations) {
      if (semver.validRange(range) !== null && !semver.satisfies(actual, range)) {
        problems.push(`${field} range ${JSON.stringify(range)} does not include the resolved installed version ${actual.version}`);
      }
    }
  }
  return problems;
}

/** Validate the dependency contract of every explicitly selected library integration. */
export function checkLibraryDependencies(config = {}) {
  const {
    root = process.cwd(),
    architecture = null,
    paths = {},
    rules = {},
    ignores = [],
  } = config;
  if (!architecture) return [];

  const absoluteRoot = path.resolve(root);
  const control = getRuleControl(rules, LIBRARY_DEPENDENCIES_RULE_ID);
  if (!control.enabled) return [];
  if (Object.keys(control.options).length > 0) {
    throw new TypeError(`rules.${LIBRARY_DEPENDENCIES_RULE_ID}.options does not accept options`);
  }

  const diagnostics = [];
  for (const { manifestPath, features, integration } of libraryIntegrationManifestScopes({ root: absoluteRoot, architecture, paths })) {
    const manifestRelative = relativePath(absoluteRoot, manifestPath);
    if (isIgnoredPath(manifestRelative, ignores) ||
        !isRuleEnabled(rules, LIBRARY_DEPENDENCIES_RULE_ID, manifestRelative, { root: absoluteRoot })) continue;
    const manifest = readManifest(manifestPath);
    for (const packageDefinition of integration.packages) {
      const installed = resolveInstalledPackage(absoluteRoot, path.dirname(manifestPath), packageDefinition.name);
      const problems = packageProblems(packageDefinition, manifest, installed);
      if (problems.length === 0) continue;
      const scopeLabel = features.length > 0
        ? `Active feature${features.length === 1 ? "" : "s"} ${features.map((name) => `"${name}"`).join(", ")}`
        : "The application package";
      diagnostics.push(createDiagnostic({
        ruleId: LIBRARY_DEPENDENCIES_RULE_ID,
        capability: "project.dependencies.runtime-integration",
        provider: { id: "repoatlas", rule: "library-dependencies", version: "1" },
        severity: control.severity ?? "error",
        certainty: "deterministic",
        location: { file: manifestRelative },
        message: `${scopeLabel} select ${integration.label}, but ${packageDefinition.name} is not valid for the active integration: ${problems.join("; ")}. Declare ${packageDefinition.name} in ${manifestRelative} with a range restricted to supported v${packageDefinition.supportedMajor}, then install dependencies from that workspace.`,
        evidence: {
          integration: integration.id,
          package: packageDefinition.name,
          manifest: manifestRelative,
          declarations: declaredVersions(manifest, packageDefinition),
          installed,
          supportedMajor: packageDefinition.supportedMajor,
          problems,
        },
        fix: { available: false, automatic: false },
      }));
    }
  }
  return diagnostics;
}
