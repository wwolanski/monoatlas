import path from "node:path";

import semver from "semver";

import { REACT_RULE_IDS as RULE_IDS, packageManifestPath, packageProblems, physicalRoot, readManifest, resolveInstalledVersion } from "#src/features/analysis/infrastructure/checks/react-platform.js";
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

const RUNTIME: { dependencies: Record<string, string> } = runtimeCatalog["react-vite"];

export function reactPlatformScope({ root = process.cwd(), repositoryRoot, paths = {} }: ReactOptions = {}): { kind: string; paths: string[]; coverage: string; description: string; } {
  const scopeRoot = physicalRoot(root);
  const absoluteRoot = physicalRoot(repositoryRoot ?? root);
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

/** Require React and React DOM in the package that owns the configured source root.
 */
export function checkReactPlatform({ root = process.cwd(), repositoryRoot, paths = {}, ruleControls = {},
      onInstalledPair, manifestFields = ["dependencies"], requiredPackages = ["react", "react-dom"] }: ReactOptions = {}): ReturnType<typeof createDiagnostic>[] {
  const scopeRoot = physicalRoot(root);
  const absoluteRoot = physicalRoot(repositoryRoot ?? resolveRepositoryRoot(scopeRoot));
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
