import fs from "node:fs";
import path from "node:path";

import semver from "semver";

import { isIgnoredPath } from "#src/features/configuration/domain/ignored-path.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { libraryIntegrationManifestScopes } from "#src/features/repository/infrastructure/adapters/out/library-integration-manifests.js";
import { isRuleEnabled } from "#src/features/repository/infrastructure/adapters/out/rule-controls.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

const RULE_IDS = ["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012"];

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
  const problems = new Map(RULE_IDS.map((ruleId) => [ruleId, []]));
  if (declarations.length === 0) {
    problems.get("DEPS-008").push({
      kind: "missing-declaration",
      reason: `package.json does not declare ${packageDefinition.name} in ${packageDefinition.manifestFields.join(", ")}`,
    });
  }

  for (const { field, range } of declarations) {
    if (!rangeSupportsOnlyMajor(range, packageDefinition.supportedMajor)) {
      problems.get("DEPS-010").push({
        kind: "unsupported-declaration-range", field, range,
        reason: `${field} declares unsupported range ${JSON.stringify(range)}; use a range restricted to v${packageDefinition.supportedMajor}`,
      });
    }
  }

  if (!installed) {
    problems.get("DEPS-012").push({ kind: "not-installed", reason: `the package resolver could not find an installed ${packageDefinition.name}` });
  } else if (!installed.version || semver.valid(installed.version) === null) {
    problems.get("DEPS-012").push({ kind: "invalid-installed-version", reason: `${installed.path} has no valid installed version` });
  } else {
    const actual = semver.parse(installed.version);
    if (actual.major !== packageDefinition.supportedMajor) {
      problems.get("DEPS-009").push({ kind: "unsupported-installed-major", version: actual.version, reason: `the resolved installed version is ${actual.version}; only v${packageDefinition.supportedMajor} is supported` });
    }
    if (actual.prerelease.length > 0) {
      problems.get("DEPS-009").push({ kind: "prerelease-installed-version", version: actual.version, reason: `the resolved installed version is prerelease ${actual.version}; only stable v${packageDefinition.supportedMajor} releases are supported` });
    }
    for (const { field, range } of declarations) {
      if (semver.validRange(range) !== null && !semver.satisfies(actual, range)) {
        problems.get("DEPS-011").push({ kind: "installed-outside-declared-range", field, range, version: actual.version, reason: `${field} range ${JSON.stringify(range)} does not include the resolved installed version ${actual.version}` });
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
  const controls = Object.fromEntries(RULE_IDS.map((ruleId) => [ruleId, getRuleControl(rules, ruleId)]));
  for (const [ruleId, control] of Object.entries(controls)) {
    if (Object.keys(control.options).length > 0) throw new TypeError(`rules.${ruleId}.options does not accept options`);
  }
  if (RULE_IDS.every((ruleId) => !controls[ruleId].enabled)) return [];

  const diagnostics = [];
  for (const { manifestPath, features, integration } of libraryIntegrationManifestScopes({ root: absoluteRoot, architecture, paths })) {
    const manifestRelative = relativePath(absoluteRoot, manifestPath);
    if (isIgnoredPath(manifestRelative, ignores) || !RULE_IDS.some((ruleId) =>
      controls[ruleId].enabled && isRuleEnabled(rules, ruleId, manifestRelative, { root: absoluteRoot }))) continue;
    const manifest = readManifest(manifestPath);
    for (const packageDefinition of integration.packages) {
      const installed = resolveInstalledPackage(absoluteRoot, path.dirname(manifestPath), packageDefinition.name);
      const problems = packageProblems(packageDefinition, manifest, installed);
      const scopeLabel = features.length > 0
        ? `Active feature${features.length === 1 ? "" : "s"} ${features.map((name) => `"${name}"`).join(", ")}`
        : "The application package";
      for (const [ruleId, findings] of problems) {
        const control = controls[ruleId];
        if (!findings.length || !control.enabled || !isRuleEnabled(rules, ruleId, manifestRelative, { root: absoluteRoot })) continue;
        diagnostics.push(createDiagnostic({
          ruleId,
          capability: "project.dependencies.required-packages",
          provider: { id: "monoatlas", rule: "library-dependencies", version: "2" },
          severity: control.severity ?? "error",
          certainty: "deterministic",
          location: { file: manifestRelative },
          message: `${scopeLabel} select ${integration.label}, but ${findings.map(({ reason }) => reason).join("; ")}. Resolve ${packageDefinition.name} in ${manifestRelative} for the supported v${packageDefinition.supportedMajor} integration contract.`,
          evidence: { integration: integration.id, package: packageDefinition.name, manifest: manifestRelative,
            declarations: declaredVersions(manifest, packageDefinition), installed, supportedMajor: packageDefinition.supportedMajor,
            findings, kind: findings[0]?.kind },
          fix: { available: false, automatic: false },
        }));
      }
    }
  }
  return diagnostics;
}
