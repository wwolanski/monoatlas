import fs from "node:fs";
import path from "node:path";

import semver from "semver";

import { declaredRanges, dependencyFindings, missingManifest } from "#src/features/analysis/infrastructure/checks/dependency-findings.js";
import { parseJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";
import type { ArchitectureInput, LibraryIntegrationPackage, NormalizedArchitecture, ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { libraryIntegrationManifestScopes } from "#src/features/repository/observations.js";
import { getRuleControl, isRuleEnabled } from "#src/features/rules/controls.js";

type Manifest = Record<string, unknown>;
export interface LibraryDependencyRequirementScope {
  manifestPath: string;
  label: string;
  integrations: readonly { id: string; label: string; packages: readonly LibraryIntegrationPackage[] }[];
}
interface Config {
  root?: string;
  architecture?: ArchitectureInput | NormalizedArchitecture | null;
  paths?: ReferenceArchitecturePaths;
  rules?: object;
  ignores?: readonly string[];
}

const RULE_IDS = ["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012"];

function relativePath(root: string, absolute: string) {
  return path.relative(root, absolute).split(path.sep).join("/") || ".";
}

function readManifest(manifestPath: string): Manifest {
  try {
    return parseJsonObject(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    if (missingManifest(error)) return {};
    throw new Error(`Invalid package manifest at "${manifestPath}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

function resolveInstalledPackage(root: string, fromDirectory: string, packageName: string) {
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
      if (!missingManifest(error, true)) throw error;
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function declaredVersions(manifest: Manifest, packageDefinition: LibraryIntegrationPackage) {
  return declaredRanges(manifest, packageDefinition.manifestFields, packageDefinition.name);
}

function rangeSupportsOnlyMajor(range: string, supportedMajor: number) {
  if (semver.validRange(range) === null) return false;
  return semver.subset(
    range,
    `>=${supportedMajor}.0.0 <${supportedMajor + 1}.0.0`,
    // Supported integration contracts target stable releases.
    { includePrerelease: false },
  );
}

function packageProblems(packageDefinition: LibraryIntegrationPackage, manifest: Manifest, installed: ReturnType<typeof resolveInstalledPackage>) {
  const declarations = declaredVersions(manifest, packageDefinition);
  const problems = dependencyFindings(RULE_IDS);
  if (declarations.length === 0) {
    problems["DEPS-008"].push({
      kind: "missing-declaration",
      reason: `package.json does not declare ${packageDefinition.name} in ${packageDefinition.manifestFields.join(", ")}`,
    });
  }

  for (const { field, range } of declarations) {
    if (!rangeSupportsOnlyMajor(range, packageDefinition.supportedMajor)) {
      problems["DEPS-010"].push({
        kind: "unsupported-declaration-range", field, range,
        reason: `${field} declares unsupported range ${JSON.stringify(range)}; use a range restricted to v${packageDefinition.supportedMajor}`,
      });
    }
  }

  if (!installed) {
    problems["DEPS-012"].push({ kind: "not-installed", reason: `the package resolver could not find an installed ${packageDefinition.name}` });
  } else if (!installed.version || semver.valid(installed.version) === null) {
    problems["DEPS-012"].push({ kind: "invalid-installed-version", reason: `${installed.path} has no valid installed version` });
  } else {
    const actual = new semver.SemVer(installed.version);
    if (actual.major !== packageDefinition.supportedMajor) {
      problems["DEPS-009"].push({ kind: "unsupported-installed-major", version: actual.version, reason: `the resolved installed version is ${actual.version}; only v${packageDefinition.supportedMajor} is supported` });
    }
    if (actual.prerelease.length > 0) {
      problems["DEPS-009"].push({ kind: "prerelease-installed-version", version: actual.version, reason: `the resolved installed version is prerelease ${actual.version}; only stable v${packageDefinition.supportedMajor} releases are supported` });
    }
    for (const { field, range } of declarations) {
      if (semver.validRange(range) !== null && !semver.satisfies(actual, range)) {
        problems["DEPS-011"].push({ kind: "installed-outside-declared-range", field, range, version: actual.version, reason: `${field} range ${JSON.stringify(range)} does not include the resolved installed version ${actual.version}` });
      }
    }
  }
  return problems;
}

/** Validate the dependency contract of every explicitly selected library integration. */
export function checkLibraryDependencies(config: Config = {}): ReturnType<typeof createDiagnostic>[] {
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

  const scopes = libraryIntegrationManifestScopes({ root: absoluteRoot, architecture, paths }).map(({ manifestPath, features, integration }) => ({
    manifestPath,
    label: features.length > 0
      ? `Active feature${features.length === 1 ? "" : "s"} ${features.map((name: string) => `"${name}"`).join(", ")}`
      : "The application package",
    integrations: [integration],
  }));
  return checkLibraryDependencyRequirements({ root: absoluteRoot, scopes, rules, ignores });
}

/** Evaluate owner plans resolved by architecture composition using the common manifest contract. */
export function checkLibraryDependencyRequirements({ root, scopes, rules = {}, ignores = [] }: {
  root: string;
  scopes: readonly LibraryDependencyRequirementScope[];
  rules?: object;
  ignores?: readonly string[];
}): ReturnType<typeof createDiagnostic>[] {
  const absoluteRoot = path.resolve(root);
  const controls = Object.fromEntries(RULE_IDS.map((ruleId) => [ruleId, getRuleControl(rules, ruleId)]));
  for (const [ruleId, control] of Object.entries(controls)) {
    if (Object.keys(control.options).length > 0) throw new TypeError(`rules.${ruleId}.options does not accept options`);
  }
  if (RULE_IDS.every((ruleId) => !controls[ruleId].enabled)) return [];

  const diagnostics = [];
  for (const { manifestPath, integrations, label } of scopes) {
    const manifestRelative = relativePath(absoluteRoot, manifestPath);
    if (isIgnoredPath(manifestRelative, ignores) || !RULE_IDS.some((ruleId) =>
      controls[ruleId].enabled && isRuleEnabled(rules, ruleId, manifestRelative))) continue;
    const manifest = readManifest(manifestPath);
    for (const integration of integrations) for (const packageDefinition of integration.packages) {
      const installed = resolveInstalledPackage(absoluteRoot, path.dirname(manifestPath), packageDefinition.name);
      const problems = packageProblems(packageDefinition, manifest, installed);
      for (const [ruleId, findings] of Object.entries(problems)) {
        const control = controls[ruleId];
        if (!findings.length || !control.enabled || !isRuleEnabled(rules, ruleId, manifestRelative)) continue;
        diagnostics.push(createDiagnostic({
          ruleId,
          capability: "project.dependencies.required-packages",
          provider: { id: "monoatlas", rule: "library-dependencies", version: "2" },
          severity: control.severity ?? "error",
          certainty: "deterministic",
          location: { file: manifestRelative },
          message: `${label} selects ${integration.label}, but ${findings.map(({ reason }) => reason).join("; ")}. Resolve ${packageDefinition.name} in ${manifestRelative} for the supported v${packageDefinition.supportedMajor} integration contract.`,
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
