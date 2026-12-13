import fs from "node:fs";
import path from "node:path";

import semver from "semver";

import { dependencyFindings, missingManifest } from "#src/features/analysis/infrastructure/checks/dependency-findings.js";
import { isJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";
import { seedRuntimeCatalog as runtimeCatalog } from "#src/features/architecture/catalogs.js";
import type { ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import { getRuleControl, isRuleEnabled } from "#src/features/rules/controls.js";

interface ReactOptions {
  root?: string; repositoryRoot?: string; paths?: ReferenceArchitecturePaths; ruleControls?: object;
  manifestFields?: readonly ("dependencies" | "devDependencies" | "optionalDependencies" | "peerDependencies")[];
  onInstalledPair?: () => void;
  requiredPackages?: readonly ("react" | "react-dom")[];
}
interface Manifest {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const RULE_IDS = ["DEPS-008", "DEPS-009", "DEPS-010", "DEPS-011", "DEPS-012", "DEPS-013"];
const RUNTIME: { dependencies: Record<string, string> } = runtimeCatalog["react-vite"];
const DECLARATION_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const;
type ManifestField = typeof DECLARATION_FIELDS[number];

function inside(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function packageManifestPath(root: string, directory: string) {
  const physicalRoot = fs.realpathSync(root);
  let current = path.resolve(directory);
  try {
    current = fs.realpathSync(current);
  } catch (error) {
    if (!missingManifest(error)) throw error;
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
      if (!missingManifest(error)) throw error;
    }
    if (current === physicalRoot) break;
    current = path.dirname(current);
  }
  return path.join(physicalRoot, "package.json");
}

export function reactPlatformScope({ root = process.cwd(), repositoryRoot, paths = {} }: ReactOptions = {}): { kind: string; paths: string[]; coverage: string; description: string; } {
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
      description: `Could not resolve the source-owning package manifest: ${error instanceof Error ? error.message : String(error)}`,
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

function readManifest(manifestPath: string): Manifest {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    return isJsonObject(value) ? value : {};
  } catch (error) {
    if (missingManifest(error)) return {};
    throw new Error(`Could not read UI package manifest "${manifestPath}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

function resolveInstalledVersion(root: string, manifestPath: string, packageName: string) {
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
      if (!missingManifest(error, true)) throw error;
    }
    const parent = path.dirname(current);
    if (parent === current || !inside(boundary, parent)) return null;
    current = parent;
  }
  return null;
}

function rangeSupportsOnlyMajor(range: string, major: number) {
  if (semver.validRange(range) === null) return false;
  return semver.subset(range, `>=${major}.0.0 <${major + 1}.0.0`, { includePrerelease: false });
}

function packageProblems(packageName: string, supportedVersion: string, manifest: Manifest, installedVersion: string | null,
  manifestFields: readonly ManifestField[]) {
  const declarations = manifestFields.flatMap((field) => {
    const range = manifest[field]?.[packageName];
    return typeof range === "string" ? [{ field, range }] : [];
  });
  const supportedMajor = semver.major(supportedVersion);
  const problems = dependencyFindings(RULE_IDS.slice(0, 5));
  // A development install can exercise a library's peer contract locally.
  const hasPeer = declarations.some(({ field }) => field === "peerDependencies");
  const additionalFields = DECLARATION_FIELDS.filter((field) => !manifestFields.includes(field) &&
    !(hasPeer && field === "devDependencies") && typeof manifest[field]?.[packageName] === "string");
  if (declarations.length === 0) {
    problems["DEPS-008"].push({ kind: "missing-runtime-declaration", reason: additionalFields.length
      ? `${packageName} is declared in ${additionalFields.join(" and ")}; this owner must declare it in ${manifestFields.join(" or ")}`
      : `package.json does not declare ${packageName} in ${manifestFields.join(" or ")}` });
  }
  for (const { field, range } of declarations) {
    if (!rangeSupportsOnlyMajor(range, supportedMajor)) {
      problems["DEPS-010"].push({ kind: "unsupported-declaration-range", field, range, reason: `${field}.${packageName} must be restricted to supported v${supportedMajor}` });
    }
  }
  if (declarations.length > 1 || additionalFields.length > 0) {
    const fields = [...declarations.map(({ field }) => field), ...additionalFields];
    problems["DEPS-008"].push({ kind: "duplicate-runtime-declaration", fields, reason: `${packageName} is declared in ${fields.join(" and ")}; keep one runtime declaration in ${manifestFields.join(" or ")}` });
  }
  if (!installedVersion || semver.valid(installedVersion) === null) {
    problems["DEPS-012"].push({ kind: "unresolved-or-invalid-installed-version", reason: `${packageName} is not installed or has no valid version` });
  } else {
    if (semver.major(installedVersion) !== supportedMajor) {
      problems["DEPS-009"].push({ kind: "unsupported-installed-major", version: installedVersion, reason: `installed version is ${installedVersion}; supported major is v${supportedMajor}` });
    }
    if (semver.prerelease(installedVersion)?.length) {
      problems["DEPS-009"].push({ kind: "prerelease-installed-version", version: installedVersion, reason: `installed version ${installedVersion} is a prerelease; only stable v${supportedMajor} releases are supported` });
    }
    for (const { field, range } of declarations) if (semver.validRange(range) !== null && !semver.satisfies(installedVersion, range)) {
      problems["DEPS-011"].push({ kind: "installed-outside-declared-range", field, range, version: installedVersion, reason: `${field}.${packageName} does not include installed version ${installedVersion}` });
    }
  }
  return problems;
}

/** Require React and React DOM in the package that owns the configured source root.
 */
export function checkReactPlatform({ root = process.cwd(), repositoryRoot, paths = {}, ruleControls = {},
      onInstalledPair, manifestFields = ["dependencies"], requiredPackages = ["react", "react-dom"] }: ReactOptions = {}): ReturnType<typeof createDiagnostic>[] {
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
  if (RULE_IDS.every((ruleId) => !controls[ruleId].enabled || !isRuleEnabled(ruleControls, ruleId, relativeManifest))) return [];

  const manifest = readManifest(manifestPath);
  const ownerRelativeManifest = path.relative(scopeRoot, manifestPath).split(path.sep).join("/") || "package.json";
  const installedVersions = Object.fromEntries(requiredPackages.map((packageName) => [
    packageName,
    resolveInstalledVersion(absoluteRoot, manifestPath, packageName),
  ]));
  const diagnostics = [];
  const problemsByPackage = new Map<string, ReturnType<typeof packageProblems>>();
  for (const packageName of requiredPackages) {
    const supportedVersion = RUNTIME.dependencies[packageName];
    const installedVersion = installedVersions[packageName];
    problemsByPackage.set(packageName, packageProblems(packageName, supportedVersion, manifest, installedVersion, manifestFields));
  }
  for (const [packageName, packageProblemsById] of problemsByPackage) {
    const supportedVersion = RUNTIME.dependencies[packageName];
    const installedVersion = installedVersions[packageName];
    const supportedMajor = semver.major(supportedVersion);
    for (const [ruleId, findings] of Object.entries(packageProblemsById)) {
      const control = controls[ruleId];
      if (!findings.length || !control.enabled || !isRuleEnabled(ruleControls, ruleId, relativeManifest)) continue;
      diagnostics.push(createDiagnostic({
        ruleId, capability: "project.dependencies.required-packages",
        provider: { id: "monoatlas", rule: "react-platform", version: "2" },
        severity: control.severity ?? "error", certainty: "deterministic", location: { file: ownerRelativeManifest },
        message: `The package owning paths.source must use React as its UI runtime. ${findings.map(({ reason }) => reason).join("; ")}. Resolve ${packageName} in ${relativeManifest} for the supported v${supportedMajor} runtime.`,
        evidence: { package: packageName, manifest: relativeManifest,
          declarations: manifestFields.flatMap((field) => {
            const range = manifest[field]?.[packageName];
            return typeof range === "string" ? [{ field, range }] : [];
          }),
          installedVersion, supportedMajor, findings, kind: findings[0].kind },
        fix: { available: false, automatic: false },
      }));
    }
  }
  const react = installedVersions.react;
  const reactDom = installedVersions["react-dom"];
  const pairObserved = requiredPackages.includes("react") && requiredPackages.includes("react-dom") &&
    semver.valid(react) !== null && semver.valid(reactDom) !== null;
  if (pairObserved) onInstalledPair?.();
  if (pairObserved && react !== reactDom && controls["DEPS-013"].enabled &&
      isRuleEnabled(ruleControls, "DEPS-013", relativeManifest)) {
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
