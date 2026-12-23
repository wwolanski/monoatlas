import path from "node:path";

import { isTypeScriptImplementationFile } from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-utils.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { analyzeTypeLocality } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { typesMessages } from "#src/features/rules/index.js";

export const TYPE_LOCALITY_RULE_IDS = ["TYPE-001", "TYPE-003", "TYPE-004"];
export const TYPE_LOCALITY_EXECUTOR = { provider: "monoatlas", integration: "repository-check", rule: "type-locality" };

export function isTypeLocalitySource(file: string, ignoredPrefixes: readonly string[] = []): boolean {
  return isTypeScriptImplementationFile(file) && !ignoredPrefixes.some((prefix) => file.startsWith(prefix));
}

interface LocalityOptions {
  root?: string;
  repositoryRoot?: string;
  config?: { rules?: Readonly<Record<string, unknown>>; typeLocality?: { ignoredPrefixes?: readonly string[] }; packagePolicy?: object; respectGitignore?: boolean };
  projects?: readonly (string | { path: string; fileNames?: string[]; files?: string[] })[];
  eligibleFiles?: readonly string[];
  localReferences?: NonNullable<Parameters<typeof analyzeTypeLocality>[0]>["localReferences"];
  consumerIndex?: NonNullable<Parameters<typeof analyzeTypeLocality>[0]>["consumerIndex"];
  consumerProjects?: readonly { path: string; files: readonly string[] }[];
  requiredFiles?: readonly string[];
  sourceRoots?: string[];
  featuresRoot?: string | null;
  packagesRoot?: string | null;
  packagePolicy?: object;
  publicApiFiles?: string[];
  portReferences?: NonNullable<Parameters<typeof analyzeTypeLocality>[0]>["portReferences"];
  evidence?: Record<string, { paths: string[]; coverage: string }>;
}
const relative = (root: string, target: string) => path.relative(root, target).split(path.sep).join("/");

/** Run type-locality over one explicitly owned set of TypeScript projects and files. */
export function runWorkspaceTypeLocality({
  root,
  repositoryRoot: repositoryRootInput,
  config,
  projects = [],
  eligibleFiles = [],
  consumerProjects,
  consumerIndex,
  localReferences,
  requiredFiles = eligibleFiles,
  sourceRoots = [],
  featuresRoot = null,
  packagesRoot = null,
  packagePolicy = config?.packagePolicy,
  publicApiFiles,
  portReferences = [],
  evidence = {},
}: LocalityOptions = {}): {
  diagnostics: ReturnType<typeof createDiagnostic>[];
  findings: ReturnType<typeof analyzeTypeLocality>;
  observedPaths: string[];
  evidence: NonNullable<LocalityOptions["evidence"]>;
} {
  const analysisRoot = path.resolve(root ?? process.cwd());
  const repositoryRoot = path.resolve(repositoryRootInput ?? root ?? process.cwd());
  const ownerFiles = new Set(eligibleFiles.map((file) => path.isAbsolute(file)
    ? path.resolve(file) : path.resolve(repositoryRoot, file)));
  const projectPaths = [...new Set(projects.map((project) => {
    const value = typeof project === "string" ? project : project?.path;
    return typeof value === "string" ? relative(analysisRoot, path.isAbsolute(value)
      ? path.resolve(value) : path.resolve(repositoryRoot, value)) : null;
  }).filter((file) => file !== null))];
  const ignoredPrefixes = config?.typeLocality?.ignoredPrefixes ?? [];
  const projectFiles = new Set(projects.flatMap((project) => typeof project === "string" ? [] : project.fileNames ?? project.files ?? [])
    .map((file) => path.isAbsolute(file) ? path.resolve(file) : path.resolve(repositoryRoot, file)));
  const requiredOwnerFiles = [...new Set(requiredFiles.map((file) => path.isAbsolute(file)
    ? path.resolve(file) : path.resolve(repositoryRoot, file)))].filter((file) =>
    isTypeLocalitySource(relative(analysisRoot, file), ignoredPrefixes));
  const uncoveredFiles = requiredOwnerFiles.filter((file) => !projectFiles.has(file));
  if (uncoveredFiles.length) {
    throw new Error(`Type-locality has owned TypeScript source files outside every explicit owner TypeScript project: ${uncoveredFiles.map((file) => relative(repositoryRoot, file)).join(", ")}.`);
  }
  if (ownerFiles.size && projectPaths.length === 0) {
    throw new Error("Type-locality has owned TypeScript source files but no explicit TypeScript project for this owner.");
  }

  const observedPaths = new Set<string>();
  const findings = projectPaths.length ? analyzeTypeLocality({
    root: analysisRoot,
    tsconfigPath: null,
    tsconfigPaths: projectPaths,
    eligibleFiles: ownerFiles,
    consumerProjects,
    consumerIndex,
    localReferences,
    sourceRoots,
    ignoredPrefixes,
    respectGitignore: config?.respectGitignore,
    ruleControls: config?.rules ?? {},
    featuresRoot,
    packagesRoot,
    packagePolicy,
    publicApiFiles,
    portReferences,
    portRoot: repositoryRoot,
    entrypoints: (config?.rules?.["BOUNDARY-007"] as { options?: { entrypoints?: string[] } } | undefined)?.options?.entrypoints,
    onObservedPath: (file: string) => observedPaths.add(relative(analysisRoot, file)),
  }) : [];

  const definitions = new Map(Object.values(typesMessages).map((definition) => [definition.code, definition]));
  const diagnostics = findings.map((finding: {code: string; name: string; file: string; line: number; column: number; consumers?: readonly string[]; publicContract?: unknown}) => {
    const definition = definitions.get(finding.code);
    if (!definition) throw new TypeError(`Type-locality returned an unregistered rule: ${finding.code}`);
    const replacements: Record<string, string> = { name: finding.name, consumer: finding.consumers?.[0] ?? "none" };
    const message = definition.message.replaceAll(/\{\{(\w+)\}\}/g, (_match, key: string) => replacements[key] ?? key);
    const control = getRuleControl(config?.rules, finding.code);
    return createDiagnostic({ ruleId: finding.code, capability: definition.capability ?? "project.types.locality",
      provider: { id: "monoatlas", rule: "type-locality", version: "2" },
      severity: control.severity ?? definition.defaultSeverity,
      certainty: (definition.certainty ?? "static-approximation") as ReturnType<typeof createDiagnostic>["certainty"], message,
      location: { file: finding.file, line: finding.line, column: finding.column },
      evidence: { name: finding.name, consumers: finding.consumers, publicContract: finding.publicContract },
      fix: { available: false, automatic: false } });
  });
  const paths = [...observedPaths].sort();
  for (const ruleId of TYPE_LOCALITY_RULE_IDS) evidence[ruleId] = { paths, coverage: paths.length ? "observed" : "unknown" };
  return { diagnostics, findings, observedPaths: paths, evidence };
}
