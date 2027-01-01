import path from "node:path";

import { minimatch } from "minimatch";

import {
  isRepositoryNativeCheckSelected,
  selectWorkspaceTools,
  workspaceCommandFlags,
} from "#src/features/analysis/application/command-selection.js";
import type { ProviderOutput, WorkspaceProject, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { workspaceLintFlags } from "#src/features/analysis/application/workspace-arguments.js";
import { consumerProjectFiles } from "#src/features/analysis/composition/consumer-project-files.js";
import { isTypeLocalitySource, TYPE_LOCALITY_EXECUTOR, TYPE_LOCALITY_RULE_IDS, runWorkspaceTypeLocality } from "#src/features/analysis/composition/workspace-type-locality.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { hasUnknownLintCoverage } from "#src/features/analysis/domain/source-lint.js";
import type { SourceLintInput } from "#src/features/analysis/domain/source-lint.types.js";
import { attachUiPolicyExecutionRecords } from "#src/features/analysis/domain/ui-policy-execution.js";
import { lintProjectIndex } from "#src/features/analysis/infrastructure/eslint/lint-project-index.js";
import { createWorkspaceClientLintSession } from "#src/features/analysis/infrastructure/eslint/workspace-client-lint.js";
import { packagePortEntrypoints, packagePortReferences, providerCompatibilityIssue, type RepositoryModel, type RepositoryModelConfig } from "#src/features/architecture/index.js";
import type { resolveUiPolicies } from "#src/features/architecture/inspection.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import type { SemanticPortTypes } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

type ConsumerIndex = NonNullable<NonNullable<Parameters<typeof runWorkspaceTypeLocality>[0]>["consumerIndex"]>;
type Package = RepositoryModel["packages"][number];
interface FileFact { path: string; workspaceId: string; toolingConfig?: boolean; testOnly?: boolean }
interface Inventory { files?: readonly FileFact[]; nodes?: readonly { id: string; workspaceId?: string; root: string; managed?: boolean; toolingEntries?: readonly string[] }[]; excluded?: readonly (string | object)[] }
interface Tooling {
  respectGitignore?: boolean;
  typescript?: { manifest?: readonly string[]; projects?: readonly string[] };
  tools?: { eslint?: { enabled?: boolean }; typecheck?: { projects?: readonly string[] } };
  rules?: Readonly<Record<string, unknown>>;
  typeLocality?: { ignoredPrefixes?: readonly string[] };
  ignores?: readonly string[];
}
interface PackageModel {
  packages: readonly Package[];
  tooling?: Tooling | RepositoryModel["tooling"];
}

// Keep authored declarations for the lint worker while planning from resolved packages.
type PackageConfig = Tooling & { tooling?: Tooling } & (
  | { model: PackageModel; packages?: RepositoryModelConfig["packages"] | readonly Package[] }
  | { model?: undefined; packages?: readonly Package[] }
);
interface Input {
  root: string;
  config: PackageConfig;
  projects?: readonly Project[];
  inventory: Inventory;
  command?: string;
  ownerWorkspaceIds?: readonly string[];
  consumerProjectsIndex?: ConsumerIndex["projects"];
  eslintArgs?: readonly string[];
  timeoutMs?: number;
  toolchain?: Parameters<typeof providerCompatibilityIssue>[0];
  extensionPath?: string | null;
  semanticPortTypes?: object;
  sourceLint?: SourceLintInput;
  uiPolicyApplications?: ReturnType<typeof resolveUiPolicies>["applications"];
}
type Owner = { kind: "package"; packageId: string; workspaceId: string };
type Project = Omit<WorkspaceProject, "fileNames"> & { files?: string[]; fileNames?: string[] };
type PackageContext = Pick<Input, "root" | "config"> & { pkg: Package };
type Output = Pick<ProviderOutput, "diagnostics" | "errors" | "execution">;
interface Request {
  syntaxOnly?: boolean;
  sourceLint?: SourceLintInput;
  packageId: string;
  extensionPath?: string | null;
  fix: boolean;
  eslintOnly: boolean;
  typescriptProject: string | null;
  files: string[];
  timeoutMs: number;
  clientRuntime: false;
  packageRuntime: { files: string[]; capabilities: readonly string[]; nonProduction?: boolean }[];
}
interface LintOutput extends Pick<Output, "diagnostics"> {
  execution: ExecutionRecord[];
  errors: string[];
  paths: string[];
}
interface Plan extends Output {
  owner: Owner;
  files: string[];
  requests: Request[];
  finish?: (responses: (LintOutput | Error)[]) => void;
}

const SOURCE_EXTENSIONS = new Set([".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx"]);
const TYPESCRIPT_EXTENSIONS = new Set([".cts", ".mts", ".ts", ".tsx"]);
const ESLINT_EXECUTOR = { provider: "eslint", integration: "command", rule: "eslint" };
const TYPESCRIPT_PROJECT_EXECUTOR = { provider: "typescript", integration: "project", rule: "typescript-project-membership" };
const ruleDefinitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const uiPolicyExecutor = (ruleId: string) => ruleDefinitions.get(ruleId)?.executors.find(({ provider, integration }) => provider === "oxlint" && integration === "native");
const relative = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/");
const inside = (parent: string, child: string) => parent === child || child.startsWith(`${parent}${path.sep}`);

function object<T extends object>(value?: T): Partial<T> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function ownerFor(pkg: Package): Owner {
  return pkg.owner?.kind === "package" ? pkg.owner : { kind: "package", packageId: pkg.id, workspaceId: pkg.workspaceId };
}

function packageFiles({ root, inventory, pkg, owner, ignores }: { root: string; inventory: Inventory; pkg: Package; owner: Owner; ignores: readonly string[] }) {
  const packageRoot = path.resolve(root, pkg.root);
  return [...new Set((inventory.files ?? []).filter((file) => {
    if (file.workspaceId !== owner.workspaceId || typeof file.path !== "string") return false;
    const absolute = path.resolve(root, file.path);
    return inside(packageRoot, absolute) && SOURCE_EXTENSIONS.has(path.extname(absolute).toLowerCase()) &&
      !isIgnoredPath(relative(root, absolute), ignores);
  }).map((file) => path.resolve(root, file.path)))].sort();
}

function record({ owner, executor = ESLINT_EXECUTOR, ruleId, status, paths = [], coverage = "unknown", description, error }: {
  owner: Owner; executor?: ExecutionRecord["executor"]; ruleId?: string; status: ExecutionRecord["status"];
  paths?: string[]; coverage?: ExecutionRecord["scope"]["coverage"]; description: string; error?: WorkspaceRecord["error"];
}): WorkspaceRecord {
  return {
    ...createExecutionRecord({ executor, ruleId, status,
      scope: { kind: "paths", paths, coverage, description }, error }),
    owner: structuredClone(owner),
  };
}

function unsupportedArguments(eslintArgs: readonly string[]) {
  const internal = new Set(["--checks-only", "--eslint-only", "--fix"]);
  return workspaceLintFlags(eslintArgs).filter((argument) => !internal.has(argument));
}

function packageTooling(config: PackageConfig): Tooling {
  return object((config.tooling ?? config.model?.tooling) as Tooling | undefined);
}

function packageAnalysisContext({ root, config, pkg }: PackageContext) {
  const tooling = packageTooling(config);
  if (!pkg || typeof pkg.root !== "string" || !pkg.policy || typeof pkg.policy !== "object") {
    throw new TypeError("Package analysis requires a declared package root and policy.");
  }
  return { root: path.resolve(root), typescript: object(tooling.typescript), owner: ownerFor(pkg) };
}

function packageProjectIndex({ root, packageRoot, pkg, projects, tooling }: { tooling: Tooling; root: string; packageRoot: string; pkg: Package; projects: readonly Project[] }) {
  return lintProjectIndex(root, projects.filter((project) =>
    (project.owner?.packageId === pkg.id || project.workspaceId === pkg.workspaceId) &&
      inside(packageRoot, path.resolve(root, project.path))), tooling);
}

function packageFactsByPath(inventory: Inventory) {
  const factsByPath = new Map<string, FileFact>();
  for (const fact of inventory?.files ?? []) {
    if (!factsByPath.has(fact.path)) factsByPath.set(fact.path, fact);
  }
  return factsByPath;
}

function packageRuntimeIndexes(pkg: Package, factsByPath: Map<string, FileFact>) {
  const entriesByPath = new Map<string, { capabilities: readonly string[] }[]>();
  for (const entry of Object.values(pkg.contract?.entries ?? {})) {
    const filename = path.posix.join(pkg.root, entry.source);
    if (!entriesByPath.has(filename)) entriesByPath.set(filename, []);
    entriesByPath.get(filename)!.push(entry);
  }
  return { factsByPath, entriesByPath };
}

function packageRuntimeScopes(root: string, pkg: Package, files: string[], { factsByPath, entriesByPath }: ReturnType<typeof packageRuntimeIndexes>) {
  const groups = new Map<string, Request["packageRuntime"][number]>();
  for (const file of files) {
    const filename = relative(root, file);
    const fact = factsByPath.get(filename);
    const entries = entriesByPath.get(filename) ?? [];
    const capabilities = fact?.toolingConfig ? ["node"] : entries.length ? [...new Set(entries.flatMap((entry) => entry.capabilities))] : pkg.capabilities;
    const nonProduction = fact?.toolingConfig || fact?.testOnly;
    const key = (nonProduction ? "support:" : "") + [...capabilities].sort().join(":");
    if (!groups.has(key)) groups.set(key, { files: [], capabilities, ...(nonProduction ? { nonProduction: true } : {}) });
    groups.get(key)!.files.push(filename);
  }
  return [...groups.values()];
}

function membershipIssue({ root, file, owner, reason }: { root: string; file: string; owner: Owner; reason: string }) {
  const filePath = relative(root, file);
  const message = `TypeScript file ${filePath} is ${reason}; it was not parsed by ESLint.`;
  return {
    error: { stage: "eslint", message, owner: structuredClone(owner) },
    execution: record({ owner, executor: TYPESCRIPT_PROJECT_EXECUTOR, status: "unknown", paths: [filePath],
      description: message, error: message }),
  };
}

function packageTypeLocality({ consumerIndex, root, config, pkg, owner, files, inventory, projects, command, eslintArgs, diagnostics, errors, execution }: PackageContext & Output & {
  consumerIndex: ConsumerIndex;
  owner: Owner; files: string[]; inventory: Inventory; projects: readonly Project[]; command: string; eslintArgs: readonly string[];
}) {
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const tooling = packageTooling(config);
  const packageConfig = { typeLocality: tooling.typeLocality ?? config.typeLocality, rules: tooling.rules ?? config.rules, respectGitignore: tooling.respectGitignore };
  const nonProduction = new Set((inventory.files ?? []).filter((entry) => entry.workspaceId === owner.workspaceId &&
    (entry.testOnly || entry.toolingConfig)).map((entry) => path.resolve(root, entry.path)));
  const typed = files.filter((file) => !nonProduction.has(file) &&
    isTypeLocalitySource(relative(root, file), packageConfig.typeLocality?.ignoredPrefixes));
  const paths = typed.map((file) => relative(root, file));
  const ownerProjects = projects.filter((project) => {
    const projectRoot = path.resolve(root, project.path);
    return (project.owner?.packageId === pkg.id || project.workspaceId === pkg.workspaceId) && inside(path.resolve(root, pkg.root), projectRoot);
  });
  const typedSet = new Set(typed);
  const eligibleFiles = [...new Set(ownerProjects.flatMap((project) => project.fileNames ?? project.files ?? [])
    .map((file) => path.resolve(root, file)).filter((file) => typedSet.has(file)))];
  const packageRoot = path.resolve(root, pkg.root);
  const eligibleSet = new Set(eligibleFiles);
  const publicApiFiles = packagePortEntrypoints(pkg).map((entry) => path.resolve(root, entry))
    .filter((file) => file !== packageRoot && inside(packageRoot, file) && eligibleSet.has(file));
  const enabledRules = TYPE_LOCALITY_RULE_IDS.filter((ruleId) => getRuleControl(packageConfig.rules, ruleId).enabled);
  let result;
  let executionError;
  const shouldRun = selected && enabledRules.length > 0 && typed.length > 0;
  if (shouldRun && eligibleFiles.length) {
    try {
      const consumerProjects = projects.flatMap((project) => {
        if (ownerProjects.includes(project)) return [];
        const files = consumerProjectFiles(root, project, inventory, tooling.ignores);
        return files.length ? [{ path: project.path, files }] : [];
      });
      result = runWorkspaceTypeLocality({ root, repositoryRoot: root, config: packageConfig, consumerProjects, consumerIndex,
        projects: ownerProjects, eligibleFiles, requiredFiles: typed, sourceRoots: [pkg.root],
        portReferences: packagePortReferences(pkg), publicApiFiles });
      diagnostics.push(...result.diagnostics);
    } catch (error) {
      executionError = error instanceof Error ? error.message : String(error);
    }
  }
  for (const ruleId of TYPE_LOCALITY_RULE_IDS) {
    const control = getRuleControl(packageConfig.rules, ruleId);
    const prefix = { owner, executor: TYPE_LOCALITY_EXECUTOR, ruleId, paths,
      description: `Type-locality for package ${owner.packageId}.` };
    if (!selected) {
      execution.push(record({ ...prefix, status: "not-selected", description: `Type-locality was not selected for command "${command}".` }));
    } else if (!control.enabled) {
      execution.push(record({ ...prefix, status: "disabled", description: `Rule ${ruleId} is disabled for package ${owner.packageId}.` }));
    } else if (!Array.isArray(inventory?.files)) {
      const message = `Package inventory is unavailable for type-locality owner ${owner.packageId}.`;
      errors.push({ stage: "type-locality", message, owner: structuredClone(owner) });
      execution.push(record({ ...prefix, status: "unknown", error: message }));
    } else if (!typed.length) {
      execution.push(record({ ...prefix, status: "not-applicable", description: `Package ${owner.packageId} has no TypeScript source files.` }));
    } else if (!eligibleFiles.length) {
      const message = `Package ${owner.packageId} has TypeScript files but no explicit owned TypeScript project; type-locality coverage is unknown.`;
      errors.push({ stage: "type-locality", message, owner: structuredClone(owner) });
      execution.push(record({ ...prefix, status: "failed", error: message }));
    } else {
      if (executionError) {
        errors.push({ stage: "type-locality", message: executionError, owner: structuredClone(owner) });
        execution.push(record({ ...prefix, status: "failed", error: executionError }));
      } else execution.push(record({ ...prefix, status: "completed", paths: result?.evidence[ruleId]?.paths ?? [], coverage: result?.evidence[ruleId]?.coverage === "observed" ? "observed" : "unknown" }));
    }
  }
}

function addLintResult({ root, owner, files, lint, diagnostics, execution }: Pick<Output, "diagnostics" | "execution"> & { root: string; owner: Owner; files: string[]; lint: LintOutput }) {
  diagnostics.push(...lint.diagnostics);
  const messages = [...lint.errors];
  const expected = new Set(files.map((file) => path.resolve(file)));
  const observed = new Set(lint.paths.map((file) => path.resolve(file)));
  const unexpected = [...observed].filter((file) => !expected.has(file));
  const missing = [...expected].filter((file) => !observed.has(file));
  if (unexpected.length) messages.push(`ESLint returned results outside the package invocation scope: ${unexpected.map((file) => relative(root, file)).join(", ")}.`);
  if (missing.length) messages.push(`ESLint returned no file results for: ${missing.map((file) => relative(root, file)).join(", ")}.`);

  const observedRules = lint.execution.map((entry) => ({
    ...entry,
    owner: structuredClone(owner),
    scope: { ...entry.scope, paths: [...(entry.scope?.paths ?? [])] },
  }));
  execution.push(...observedRules);
  const failedRules = observedRules.filter((entry) => entry.status === "failed");
  if (failedRules.length) messages.push(`${failedRules.length} ESLint rule execution(s) failed.`);
  return {
    messages,
    observedPaths: [...observed],
    hasUnknownRules: observedRules.some(hasUnknownLintCoverage),
  };
}

async function executePackagePlans(packages: readonly Package[], planPackage: (pkg: Package) => Plan, lintSession: ReturnType<typeof createWorkspaceClientLintSession>, batch: boolean): Promise<Plan[]> {
  const results: Plan[] = [];
  try {
    if (batch && lintSession.canBatch()) {
      results.push(...packages.map(planPackage));
      const lint = await lintSession.lintBatch(results.flatMap(({ requests }) => requests));
      let offset = 0;
      for (const { requests, finish } of results) {
        const end = offset + requests.length;
        finish?.(lint.slice(offset, end));
        offset = end;
      }
    } else {
      for (const pkg of packages) {
        const result = planPackage(pkg);
        const responses = [];
        for (const request of result.requests) {
          try {
            const response = await lintSession.lint(request);
            responses.push(response ?? new Error("Missing package ESLint response."));
          }
          catch (error) { responses.push(error instanceof Error ? error : new Error(String(error))); }
        }
        result.finish?.(responses);
        results.push(result);
      }
    }
  } finally {
    await lintSession.close();
  }
  return results;
}

/** Execute package-owned ESLint rules using a private package owner context. */
export async function runWorkspacePackageAnalysis({
  root,
  config,
  inventory,
  ownerWorkspaceIds,
  consumerProjectsIndex,
  projects = [],
  command = "check",
  eslintArgs = [],
  timeoutMs = 120_000,
  toolchain,
  extensionPath,
  semanticPortTypes,
  sourceLint, uiPolicyApplications = [],
}: Input): Promise<Output & { limitations: string[] }> {
  if (typeof root !== "string") {
    throw new TypeError("Package analysis requires a repository root.");
  }
  const repositoryRoot = path.resolve(root);
  const tooling = packageTooling(config);
  const model = config?.model ?? config;
  const batchOwners = ownerWorkspaceIds && new Set(ownerWorkspaceIds);
  const inputs: readonly Package[] = Array.isArray(model?.packages) ? model.packages : [];
  const packages = inputs.filter((pkg) =>
    !batchOwners || batchOwners.has(pkg.workspaceId ?? ownerFor(pkg).workspaceId));
  const limitations: string[] = [];
  const eslintSelected = selectWorkspaceTools(command, eslintArgs).has("eslint");
  const selectionFlags = workspaceCommandFlags(eslintArgs);
  const rejectedArguments = unsupportedArguments(eslintArgs);
  const fix = eslintArgs.includes("--fix");
  let factsByPath: Map<string, FileFact> | undefined;

  const owners = new Set(packages.map((pkg) => ownerFor(pkg).workspaceId));
  const consumerIndex: ConsumerIndex = {
    ownerFiles: new Set((inventory.files ?? []).filter((file) => owners.has(file.workspaceId))
      .map((file) => path.resolve(repositoryRoot, file.path))),
    projects: consumerProjectsIndex ?? new Map<string, Map<string, Set<string>>>(),
  };
  const supportFiles = new Set((inventory.files ?? []).filter(({ testOnly, toolingConfig }) => testOnly || toolingConfig)
    .map(({ path: file }) => path.resolve(repositoryRoot, file)));
  const planPackage = (pkg: Package): Plan => {
    const owner = ownerFor(pkg);
    const files = packageFiles({ root: repositoryRoot, inventory, pkg, owner, ignores: tooling.ignores ?? [] });
    const output: Plan = { owner, files: files.filter((file) => !supportFiles.has(file)), diagnostics: [], errors: [], execution: [], requests: [] };
    const { diagnostics, errors, execution, requests } = output;
    const relativeFiles = files.map((file) => relative(repositoryRoot, file));
    packageTypeLocality({ consumerIndex, root: repositoryRoot, config, pkg, owner, files, inventory, projects, command, eslintArgs,
      diagnostics, errors, execution });
    if (!eslintSelected) {
      const flagSelection = selectionFlags.checksOnly || selectionFlags.eslintOnly;
      const reason = flagSelection ? "flag-selection" : "command-selection";
      execution.push(record({ owner, status: "not-selected", paths: relativeFiles,
        description: `Package ESLint was not selected for command "${command}".`,
        error: { kind: reason, message: `Not selected for ${command}.` } }));
      return output;
    }
    if (tooling.tools?.eslint?.enabled === false) {
      execution.push(record({ owner, status: "disabled", paths: relativeFiles,
        description: `ESLint is disabled for package ${owner.packageId}.` }));
      return output;
    }
    const explicitLint = uiPolicyApplications.some((policy) => policy.repositoryOwner.kind === "package" &&
      policy.repositoryOwner.packageId === pkg.id && uiPolicyExecutor(policy.ruleId) !== undefined && policy.controls.enabled);
    if (pkg.policy?.enabled === false && pkg.policy.sourceLint !== true && !explicitLint) {
      execution.push(record({ owner, status: "disabled", paths: relativeFiles,
        description: `Package architecture and source lint are disabled for package ${owner.packageId}.` }));
      return output;
    }
    const compatibilityIssue = providerCompatibilityIssue(toolchain, "eslint");
    if (compatibilityIssue) {
      errors.push({ stage: "eslint", code: "unsupported-provider", message: compatibilityIssue, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "failed", paths: relativeFiles,
        description: "ESLint could not run because the selected provider is unsupported.", error: compatibilityIssue }));
      return output;
    }
    if (rejectedArguments.length) {
      const message = `Package ESLint does not support forwarded arguments: ${rejectedArguments.join(" ")}.`;
      errors.push({ stage: "eslint", message, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "failed", paths: relativeFiles,
        description: "ESLint arguments could not be applied by the project-specific API runner.", error: message }));
      return output;
    }
    if (!Array.isArray(inventory?.files)) {
      const message = `Resolved inventory file facts are unavailable for package ${owner.packageId}; ESLint scope is unknown.`;
      errors.push({ stage: "eslint", message, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "unknown", paths: [], description: message, error: message }));
      return output;
    }
    if (!files.length) {
      const message = `Inventory has no owned source files for package ${owner.packageId}; ESLint scope is unknown.`;
      errors.push({ stage: "eslint", message, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "unknown", paths: [], description: message, error: message }));
      return output;
    }

    let packageContext;
    try {
      packageContext = packageAnalysisContext({ root: repositoryRoot, config, pkg });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ stage: "package-analysis", message, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "failed", paths: relativeFiles,
        description: "Package settings could not be projected to the private owner analysis context.", error: message }));
      return output;
    }

    const packageRoot = path.resolve(repositoryRoot, pkg.root);
    const manifest = packageContext.typescript.manifest ?? [];
    let projectByFile: Map<string, Project | null> | undefined;
    const eligible: string[] = [];
    const membershipErrors = [];
    for (const file of files) {
      if (!TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase())) {
        eligible.push(file);
        continue;
      }
      const inManifest = manifest.some((pattern) => minimatch(relative(repositoryRoot, file), pattern, { dot: true }));
      if (!inManifest) {
        membershipErrors.push(membershipIssue({ root: repositoryRoot, file, owner, reason: "outside the declared typescript.manifest" }));
        continue;
      }
      projectByFile ??= packageProjectIndex({ root: repositoryRoot, packageRoot, pkg, projects, tooling });
      const project = projectByFile.get(file);
      if (!project) {
        membershipErrors.push(membershipIssue({ root: repositoryRoot, file, owner, reason: project === null ? "in multiple explicit package-owned TypeScript projects" : "outside every explicit package-owned TypeScript project" }));
        continue;
      }
      eligible.push(file);
    }
    errors.push(...membershipErrors.map(({ error }) => error));
    execution.push(...membershipErrors.map(({ execution: entry }) => entry));

    const groups = new Map<Project | null, string[]>();
    projectByFile ??= new Map<string, Project>();
    const untypedFiles = eligible.filter((file) => !TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase()));
    if (untypedFiles.length) groups.set(null, untypedFiles);
    for (const file of eligible.filter((entry) => TYPESCRIPT_EXTENSIONS.has(path.extname(entry).toLowerCase()))) {
      const project = projectByFile.get(file);
      if (!project) throw new TypeError("Missing eligible project for " + file);
      if (!groups.has(project)) groups.set(project, []);
      groups.get(project)!.push(file);
    }
    const lintMessages: string[] = [];
    const observedFiles: string[] = [];
    let hasUnknownRules = false;
    if (groups.size) factsByPath ??= packageFactsByPath(inventory);
    const runtimeIndexes = groups.size ? packageRuntimeIndexes(pkg, factsByPath!) : null;
    for (const [project, groupFiles] of groups) {
      try {
        requests.push({ sourceLint: (pkg.policy.sourceLint ?? pkg.policy.enabled) ? sourceLint : undefined, packageId: pkg.id, extensionPath, fix, eslintOnly: selectionFlags.eslintOnly,
          typescriptProject: project ? relative(repositoryRoot, path.resolve(repositoryRoot, project.path)) : null,
          files: groupFiles, timeoutMs, clientRuntime: false,
          packageRuntime: packageRuntimeScopes(repositoryRoot, pkg, groupFiles, runtimeIndexes!) });
      } catch (error) {
        lintMessages.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (!selectionFlags.eslintOnly && membershipErrors.length && (pkg.policy.sourceLint ?? pkg.policy.enabled)) {
      const missing = membershipErrors.flatMap(({ execution }) => execution.scope.paths)
        .filter(file => sourceLint?.byFile[file]).map(file => path.resolve(repositoryRoot, file));
      if (missing.length) requests.push({ packageId: pkg.id, sourceLint, syntaxOnly: true,
        typescriptProject: null, files: missing, timeoutMs, clientRuntime: false, packageRuntime: [], fix: false, eslintOnly: false });
    }
    const finish: NonNullable<Plan["finish"]> = (responses) => {
      for (const [index, response] of responses.entries()) {
        try {
          if (response instanceof Error) throw response;
          const result = addLintResult({ root: repositoryRoot, owner, files: requests[index].files, lint: response, diagnostics, execution });
          lintMessages.push(...result.messages);
          if (!requests[index].syntaxOnly) observedFiles.push(...result.observedPaths);
          hasUnknownRules ||= result.hasUnknownRules;
        } catch (error) {
          lintMessages.push(error instanceof Error ? error.message : String(error));
        }
      }
      const observedSet = new Set(observedFiles);
      const missingFiles = eligible.filter((file) => !observedSet.has(path.resolve(file)));
      if (missingFiles.length) lintMessages.push(`ESLint returned no file results for: ${missingFiles.map((file) => relative(repositoryRoot, file)).join(", ")}.`);
      if (lintMessages.length) errors.push({ stage: fix ? "eslint-fix" : "eslint", message: lintMessages.join("\n"), owner: structuredClone(owner) });

      const status = lintMessages.length ? "failed" : membershipErrors.length || hasUnknownRules ? "unknown" : "completed";
      const observedPaths = [...observedSet].map((file) => relative(repositoryRoot, file));
      const summaryError = [...lintMessages, ...(membershipErrors.length && !lintMessages.length
        ? ["Some package TypeScript files were excluded because their project membership or manifest scope was unknown."] : [])].join("\n");
      execution.push(record({ owner, status, paths: observedPaths, coverage: status === "completed" ? "observed" : "unknown",
        description: `ESLint returned results for ${observedPaths.length} inventory-owned files for package ${owner.packageId}.`,
        ...(summaryError ? { error: summaryError } : {}) }));
    };
    return { ...output, finish };
  };

  const lintSession = createWorkspaceClientLintSession({ root: repositoryRoot, config, uiPolicyApplications,
    semanticPortTypes: semanticPortTypes as SemanticPortTypes | undefined, timeoutMs });
  const results = await executePackagePlans(packages, planPackage, lintSession, command === "check" && !fix && !selectionFlags.eslintOnly);

  if (packages.length) {
    limitations.push("Package ESLint checks source files in each enabled package owner context; rule-level evidence contains only observed rule/file executions. Cross-workspace package API and dependency contracts remain covered by the native workspace graph.");
  }
  return { diagnostics: results.flatMap(({ diagnostics }) => diagnostics), errors: results.flatMap(({ errors }) => errors),
    execution: results.flatMap(({ execution, owner, files }) => attachUiPolicyExecutionRecords({ records: execution,
      owner, ownerIdentity: { kind: "package", packageId: owner.packageId }, files, root: repositoryRoot, policies: uiPolicyApplications,
      ownerStatus: execution.find(({ executor }) => executor.provider === ESLINT_EXECUTOR.provider && executor.rule === ESLINT_EXECUTOR.rule)?.status,
      executorForRule: uiPolicyExecutor })), limitations };
}
