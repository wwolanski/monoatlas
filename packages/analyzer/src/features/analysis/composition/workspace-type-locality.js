import path from "node:path";

import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { analyzeTypeLocality } from "#src/features/repository/infrastructure/adapters/out/type-locality.mjs";
import { typesMessages } from "#src/features/rules/domain/registry/types/index.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

export const TYPE_LOCALITY_RULE_IDS = ["TYPE-001", "TYPE-003", "TYPE-004"];
export const TYPE_LOCALITY_EXECUTOR = { provider: "monoatlas", integration: "repository-check", rule: "type-locality" };

const relative = (root, target) => path.relative(root, target).split(path.sep).join("/");

/** Run type-locality over one explicitly owned set of TypeScript projects and files. */
export function runWorkspaceTypeLocality({
  root,
  repositoryRoot: repositoryRootInput,
  config,
  projects = [],
  eligibleFiles = [],
  requiredFiles = eligibleFiles,
  sourceRoots = [],
  featuresRoot = null,
  packagesRoot = null,
  packagePolicy = config?.packagePolicy,
  publicApiFiles,
  portReferences = [],
  evidence = {},
} = {}) {
  const analysisRoot = path.resolve(root ?? process.cwd());
  const repositoryRoot = path.resolve(repositoryRootInput ?? root ?? process.cwd());
  const ownerFiles = new Set(eligibleFiles.map((file) => path.isAbsolute(file)
    ? path.resolve(file) : path.resolve(repositoryRoot, file)));
  const projectPaths = [...new Set(projects.map((project) => {
    const value = typeof project === "string" ? project : project?.path;
    return typeof value === "string" ? relative(analysisRoot, path.isAbsolute(value)
      ? path.resolve(value) : path.resolve(repositoryRoot, value)) : null;
  }).filter(Boolean))];
  const ignoredPrefixes = config?.typeLocality?.ignoredPrefixes ?? [];
  const projectFiles = new Set(projects.flatMap((project) => project?.fileNames ?? project?.files ?? [])
    .map((file) => path.isAbsolute(file) ? path.resolve(file) : path.resolve(repositoryRoot, file)));
  const requiredOwnerFiles = [...new Set(requiredFiles.map((file) => path.isAbsolute(file)
    ? path.resolve(file) : path.resolve(repositoryRoot, file)))].filter((file) => {
    if (/\.d\.(?:ts|mts|cts)$/i.test(file)) return false;
    const ownerRelative = relative(analysisRoot, file);
    return !ignoredPrefixes.some((prefix) => ownerRelative.startsWith(prefix));
  });
  const uncoveredFiles = requiredOwnerFiles.filter((file) => !projectFiles.has(file));
  if (uncoveredFiles.length) {
    throw new Error(`Type-locality has owned TypeScript source files outside every explicit owner TypeScript project: ${uncoveredFiles.map((file) => relative(repositoryRoot, file)).join(", ")}.`);
  }
  if (ownerFiles.size && projectPaths.length === 0) {
    throw new Error("Type-locality has owned TypeScript source files but no explicit TypeScript project for this owner.");
  }

  const observedPaths = new Set();
  const findings = projectPaths.length ? analyzeTypeLocality({
    root: analysisRoot,
    tsconfigPath: null,
    tsconfigPaths: projectPaths,
    eligibleFiles: ownerFiles,
    sourceRoots,
    ignoredPrefixes,
    ruleControls: config?.rules ?? {},
    featuresRoot,
    packagesRoot,
    packagePolicy,
    publicApiFiles,
    portReferences,
    portRoot: repositoryRoot,
    entrypoints: config?.rules?.["BOUNDARY-007"]?.options?.entrypoints,
    onObservedPath: (file) => observedPaths.add(relative(analysisRoot, file)),
  }) : [];

  const definitions = new Map(Object.values(typesMessages).map((definition) => [definition.code, definition]));
  const diagnostics = findings.map((finding) => {
    const definition = definitions.get(finding.code);
    if (!definition) throw new TypeError(`Type-locality returned an unregistered rule: ${finding.code}`);
    const replacements = { name: finding.name, consumer: finding.consumers?.[0] ?? "none" };
    const message = definition.message.replaceAll(/\{\{(\w+)\}\}/g, (_match, key) => replacements[key] ?? key);
    const control = getRuleControl(config?.rules, finding.code);
    return createDiagnostic({ ruleId: finding.code, capability: definition.capability ?? "project.types.locality",
      provider: { id: "monoatlas", rule: "type-locality", version: "2" },
      severity: control.severity ?? definition.defaultSeverity,
      certainty: definition.certainty ?? "static-approximation", message,
      location: { file: finding.file, line: finding.line, column: finding.column },
      evidence: { name: finding.name, consumers: finding.consumers, publicContract: finding.publicContract },
      fix: { available: false, automatic: false } });
  });
  const paths = [...observedPaths].sort();
  for (const ruleId of TYPE_LOCALITY_RULE_IDS) evidence[ruleId] = { paths, coverage: paths.length ? "observed" : "unknown" };
  return { diagnostics, findings, observedPaths: paths, evidence };
}
