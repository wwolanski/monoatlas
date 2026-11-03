import fs from "node:fs";
import path from "node:path";
import { minimatch } from "minimatch";

import { createExecutionRecord } from "#src/application/analysis/execution-evidence.js";
import { providerCompatibilityIssue } from "#src/domain/architecture/provider-compatibility.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/resolve-config.js";
import { isIgnoredPath } from "#src/infrastructure/repository/ignored-path.js";
import { runWorkspaceClientLint } from "#src/infrastructure/eslint/workspace-client-lint.js";
import { hasGeneratedNoopExtension } from "#src/infrastructure/extensions/generated-noop-extension.js";

const SOURCE_EXTENSIONS = new Set([".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx"]);
const TYPESCRIPT_EXTENSIONS = new Set([".cts", ".mts", ".ts", ".tsx"]);
const ESLINT_EXECUTOR = { provider: "eslint", integration: "command", rule: "eslint" };
const TYPESCRIPT_PROJECT_EXECUTOR = { provider: "typescript", integration: "project", rule: "typescript-project-membership" };
const relative = (root, file) => path.relative(root, file).split(path.sep).join("/");
const inside = (parent, child) => parent === child || child.startsWith(`${parent}${path.sep}`);

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function ownerFor(pkg) {
  return pkg.owner ?? { kind: "package", packageId: pkg.id, workspaceId: pkg.workspaceId };
}

function packageFiles({ root, inventory, pkg, owner, ignores }) {
  const packageRoot = path.resolve(root, pkg.root);
  return [...new Set((inventory.files ?? []).filter((file) => {
    if (file.workspaceId !== owner.workspaceId || typeof file.path !== "string") return false;
    const absolute = path.resolve(root, file.path);
    return inside(packageRoot, absolute) && SOURCE_EXTENSIONS.has(path.extname(absolute).toLowerCase()) &&
      !isIgnoredPath(relative(root, absolute), ignores);
  }).map((file) => path.resolve(root, file.path)))].sort();
}

function record({ owner, executor = ESLINT_EXECUTOR, ruleId, status, paths = [], coverage = "unknown", description, error }) {
  return {
    ...createExecutionRecord({ executor, ruleId, status,
      scope: { kind: "paths", paths, coverage, description }, ...(error ? { error } : {}) }),
    owner: structuredClone(owner),
  };
}

function selectedEslint(command, eslintArgs) {
  return ["check", "lint"].includes(command) && !eslintArgs.includes("--checks-only");
}

function unsupportedArguments(eslintArgs) {
  const internal = new Set(["--checks-only", "--eslint-only"]);
  return eslintArgs.filter((argument) => !internal.has(argument));
}

function toV1PackagePolicy(policy) {
  return {
    enabled: policy.enabled,
    layout: policy.layout,
    layers: structuredClone(policy.layers),
    sourceEntrypoints: [...policy.sourceEntrypoints],
    allowedDependencies: policy.allowedDependencies === null ? null : [...policy.allowedDependencies],
    enforcePublicImports: policy.enforcePublicImports,
    typeLocality: policy.typeLocality,
  };
}

/** Project one explicit v2 package policy onto the validated v1 package ESLint contract. */
export function projectWorkspacePackageConfig({ root, config, pkg } = {}) {
  const repositoryRoot = path.resolve(root);
  const model = config?.model ?? config;
  const policy = pkg?.policy;
  if (!pkg || typeof pkg.root !== "string" || !policy || typeof policy !== "object") {
    throw new TypeError("Package ESLint projection requires a declared package root and policy.");
  }

  const authored = object(config?.tooling ?? model?.tooling);
  const paths = { ...object(authored.paths), packages: pkg.root };
  const packagePolicy = {
    enabled: true,
    defaultLayout: "flat",
    typeLocality: policy.typeLocality,
    packages: { [pkg.root]: toV1PackagePolicy(policy) },
  };
  const projected = resolveRepositoryConfig({
    ...authored,
    configVersion: 1,
    architecture: null,
    applications: null,
    scaffolding: null,
    paths,
    packagePolicy,
  }, repositoryRoot);
  return { ...projected, ownerRoot: path.resolve(repositoryRoot, pkg.root), ownerRootRelative: pkg.root };
}

function projectForFile({ root, packageRoot, pkg, projects, file }) {
  for (const project of projects) {
    const projectRoot = path.resolve(root, project.path);
    const belongsToPackage = project.owner?.packageId === pkg.id || project.workspaceId === pkg.workspaceId;
    if (!belongsToPackage || !inside(packageRoot, projectRoot)) continue;
    const projectFiles = project.fileNames ?? project.files ?? [];
    if (projectFiles.some((entry) => path.resolve(root, entry) === file)) return project;
  }
  return null;
}

function packageRuntimeScopes(root, pkg, files, inventory) {
  const groups = new Map();
  for (const file of files) {
    const filename = relative(root, file);
    const fact = inventory.files.find((entry) => entry.path === filename);
    const entries = Object.values(pkg.contract?.entries ?? {}).filter((entry) => path.posix.join(pkg.root, entry.source) === filename);
    const capabilities = fact?.toolingConfig ? ["node"] : entries.length ? [...new Set(entries.flatMap((entry) => entry.capabilities))] : pkg.capabilities;
    const key = [...capabilities].sort().join(":");
    if (!groups.has(key)) groups.set(key, { files: [], capabilities });
    groups.get(key).files.push(filename);
  }
  return [...groups.values()];
}

function membershipIssue({ root, file, owner, reason }) {
  const filePath = relative(root, file);
  const message = `TypeScript file ${filePath} is ${reason}; it was not parsed by ESLint.`;
  return {
    error: { stage: "eslint", message, owner: structuredClone(owner) },
    execution: record({ owner, executor: TYPESCRIPT_PROJECT_EXECUTOR, status: "unknown", paths: [filePath],
      description: message, error: message }),
  };
}

function addLintResult({ root, owner, files, lint, diagnostics, execution }) {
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
    hasUnknownRules: observedRules.some((entry) => entry.status === "unknown" || entry.scope?.coverage === "unknown"),
  };
}

/** Execute package-owned ESLint rules using each v2 package's explicit v1 policy projection. */
export function runWorkspacePackageAnalysis({
  root,
  config,
  inventory,
  projects = [],
  command = "check",
  eslintArgs = [],
  timeoutMs = 120_000,
  toolchain,
} = {}) {
  if (typeof root !== "string") {
    throw new TypeError("Package analysis requires a repository root.");
  }
  const repositoryRoot = path.resolve(root);
  const tooling = object(config?.tooling ?? config?.model?.tooling);
  const model = config?.model ?? config;
  const packages = Array.isArray(model?.packages) ? model.packages : [];
  const diagnostics = [];
  const errors = [];
  const execution = [];
  const limitations = [];
  const eslintSelected = selectedEslint(command, eslintArgs);
  const rejectedArguments = unsupportedArguments(eslintArgs);
  const extensionPath = path.join(repositoryRoot, ".repoatlas", "index.js");

  for (const pkg of packages) {
    const owner = ownerFor(pkg);
    const files = packageFiles({ root: repositoryRoot, inventory, pkg, owner, ignores: tooling.ignores ?? [] });
    const relativeFiles = files.map((file) => relative(repositoryRoot, file));
    if (!eslintSelected) {
      const flagSelection = eslintArgs.includes("--checks-only") || eslintArgs.includes("--eslint-only");
      const reason = flagSelection ? "flag-selection" : "command-selection";
      execution.push(record({ owner, status: "not-selected", paths: relativeFiles,
        description: `Package ESLint was not selected for command "${command}".`,
        error: { kind: reason, message: `Not selected for ${command}.` } }));
      continue;
    }
    if (tooling.tools?.eslint?.enabled === false) {
      execution.push(record({ owner, status: "disabled", paths: relativeFiles,
        description: `ESLint is disabled for package ${owner.packageId}.` }));
      continue;
    }
    if (pkg.policy?.enabled === false) {
      execution.push(record({ owner, status: "disabled", paths: relativeFiles,
        description: `Package policy is disabled for package ${owner.packageId}.` }));
      continue;
    }
    const compatibilityIssue = providerCompatibilityIssue(toolchain, "eslint");
    if (compatibilityIssue) {
      errors.push({ stage: "eslint", code: "unsupported-provider", message: compatibilityIssue, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "failed", paths: relativeFiles,
        description: "ESLint could not run because the selected provider is unsupported.", error: compatibilityIssue }));
      continue;
    }
    if (rejectedArguments.length) {
      const message = `Package ESLint does not support forwarded arguments: ${rejectedArguments.join(" ")}.`;
      errors.push({ stage: "eslint", message, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "failed", paths: relativeFiles,
        description: "ESLint arguments could not be applied by the project-specific API runner.", error: message }));
      continue;
    }
    if (fs.existsSync(extensionPath) && !hasGeneratedNoopExtension(repositoryRoot)) {
      const message = "The repository ESLint extension at .repoatlas/index.js cannot be projected safely into isolated package execution.";
      errors.push({ stage: "eslint", message, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "unsupported", paths: relativeFiles,
        description: message, error: message }));
      limitations.push(`Package ${owner.packageId} was not linted because .repoatlas/index.js cannot be projected into package ESLint.`);
      continue;
    }
    if (!Array.isArray(inventory?.files)) {
      const message = `Resolved inventory file facts are unavailable for package ${owner.packageId}; ESLint scope is unknown.`;
      errors.push({ stage: "eslint", message, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "unknown", paths: [], description: message, error: message }));
      continue;
    }
    if (!files.length) {
      const message = `Inventory has no owned source files for package ${owner.packageId}; ESLint scope is unknown.`;
      errors.push({ stage: "eslint", message, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "unknown", paths: [], description: message, error: message }));
      continue;
    }

    let packageConfig;
    try {
      packageConfig = projectWorkspacePackageConfig({ root: repositoryRoot, config, pkg });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ stage: "package-analysis", message, owner: structuredClone(owner) });
      execution.push(record({ owner, status: "failed", paths: relativeFiles,
        description: "Package configuration could not be projected to the validated v1 checker contract.", error: message }));
      continue;
    }

    const packageRoot = path.resolve(repositoryRoot, pkg.root);
    const manifest = packageConfig.typescript.manifest;
    const eligible = [];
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
      const project = projectForFile({ root: repositoryRoot, packageRoot, pkg, projects, file });
      if (!project) {
        membershipErrors.push(membershipIssue({ root: repositoryRoot, file, owner, reason: "outside every explicit package-owned TypeScript project" }));
        continue;
      }
      eligible.push(file);
    }
    errors.push(...membershipErrors.map(({ error }) => error));
    execution.push(...membershipErrors.map(({ execution: entry }) => entry));

    const groups = new Map();
    const untypedFiles = eligible.filter((file) => !TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase()));
    if (untypedFiles.length) groups.set(null, untypedFiles);
    for (const file of eligible.filter((entry) => TYPESCRIPT_EXTENSIONS.has(path.extname(entry).toLowerCase()))) {
      const project = projectForFile({ root: repositoryRoot, packageRoot, pkg, projects, file });
      if (!groups.has(project)) groups.set(project, []);
      groups.get(project).push(file);
    }
    const lintMessages = [];
    const observedFiles = [];
    let hasUnknownRules = false;
    for (const [project, groupFiles] of groups) {
      const lintConfig = { ...packageConfig, typescript: { ...packageConfig.typescript,
        lintProject: project ? relative(repositoryRoot, path.resolve(repositoryRoot, project.path)) : null } };
      try {
        const lint = runWorkspaceClientLint({ root: repositoryRoot, config: lintConfig, files: groupFiles, timeoutMs, clientRuntime: false,
          packageRuntime: packageRuntimeScopes(repositoryRoot, pkg, groupFiles, inventory) });
        const result = addLintResult({ root: repositoryRoot, owner, files: groupFiles, lint, diagnostics, execution });
        lintMessages.push(...result.messages);
        observedFiles.push(...result.observedPaths);
        hasUnknownRules ||= result.hasUnknownRules;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        lintMessages.push(message);
      }
    }
    const observedSet = new Set(observedFiles);
    const missingFiles = eligible.filter((file) => !observedSet.has(path.resolve(file)));
    if (missingFiles.length) lintMessages.push(`ESLint returned no file results for: ${missingFiles.map((file) => relative(repositoryRoot, file)).join(", ")}.`);
    if (lintMessages.length) errors.push({ stage: "eslint", message: lintMessages.join("\n"), owner: structuredClone(owner) });

    const status = lintMessages.length ? "failed" : membershipErrors.length || hasUnknownRules ? "unknown" : "completed";
    const observedPaths = [...observedSet].map((file) => relative(repositoryRoot, file));
    const summaryError = [...lintMessages, ...(membershipErrors.length && !lintMessages.length
      ? ["Some package TypeScript files were excluded because their project membership or manifest scope was unknown."] : [])].join("\n");
    execution.push(record({ owner, status, paths: observedPaths, coverage: status === "completed" ? "observed" : "unknown",
      description: `ESLint returned results for ${observedPaths.length} inventory-owned files for package ${owner.packageId}.`,
      ...(summaryError ? { error: summaryError } : {}) }));
  }

  if (packages.length) {
    limitations.push("Package ESLint projects each declared package policy into the v1 package checker; rule-level evidence contains only observed rule/file executions. Cross-workspace package API and dependency contracts remain covered by the native workspace graph.");
  }
  return { diagnostics, errors, execution, limitations };
}
