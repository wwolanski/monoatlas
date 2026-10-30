import { minimatch } from "minimatch";
import fs from "node:fs";
import path from "node:path";

const DIRECTORY_PATHS = ["source", "features", "packages", "tests"];

function absolutePath(root, value) {
  return path.resolve(root, value);
}

function relativePath(root, value) {
  return path.relative(root, value) || ".";
}

function pathHint(field) {
  if (field.startsWith("testing.roots[")) {
    return "A test root must be an existing repository-relative directory. Use ownership: mirrored when its first child directories match feature names, otherwise use external.";
  }
  if (field.startsWith("typescript.projects[")) {
    return "Each typed-ESLint project must be an existing repository-relative tsconfig file. Rerun `repoatlas init` after adding or moving frontend projects.";
  }
  if (field.startsWith("packagePolicy.packages[")) {
    return "Each configured package and source entrypoint must exist under paths.packages. Use the package directory and source paths from its build configuration.";
  }
  if (field === "typescript.lintProject") {
    return "The single TypeScript project used by typed ESLint. `repoatlas init` generates `.repoatlas/tsconfig.eslint.json` when the frontend has multiple contexts.";
  }
  if (field.startsWith("tools.typecheck.projects[")) {
    return "Each frontend or package typecheck project must be an existing repository-relative tsconfig file. Keep separate app, package, e2e and scripts projects when they model different environments.";
  }
  const hints = {
    "paths.source":
      "The production-code directory scanned by ESLint and architecture checks. Use `.` when code lives at the repository root.",
    "paths.features":
      "An optional directory whose immediate children are treated as feature modules. Set `features: null` when the repository has no separate features directory.",
    "paths.packages":
      "An optional workspace/package directory. Set `packages: null` when the repository has no `packages/` directory.",
    "paths.tests":
      "The optional dedicated test directory, usually `test`, `tests`, or `__tests__`. Colocated `*.test.*` files are recognized without it; set `tests: null` when no dedicated directory exists.",
    "paths.tsconfig":
      "The primary production TypeScript project used by type-locality. Run `repoatlas init` to detect the frontend project; `.repoatlas/tsconfig.json` is used only when no project exists.",
    "tools.typecheck.project":
      "The legacy single project used by `repoatlas typecheck`. Prefer tools.typecheck.projects when the frontend has app, e2e, or scripts projects.",
    "tools.knip.project":
      "Use `auto` to let Knip read each workspace's own TypeScript project, or set an explicit repository-relative tsconfig for a single project.",
    "tools.knip.directory":
      "The optional working directory passed to Knip. In a monorepo this is usually the package directory such as `client`; leave it unset when the repository has a root package.json.",
    "tools.knip.config":
      "The Knip configuration file. `repoatlas init` creates `.repoatlas/knip.json`; point this field to another repository-relative Knip config only when needed.",
  };
  return hints[field];
}

function pathIssue({ field, value, absolute, expected, reason }) {
  return {
    severity: "error",
    field,
    value,
    hint: pathHint(field),
    message:
      `${field} must point to an existing ${expected}. ` +
      `Configured value: "${value}"; resolved path: "${absolute}". ${reason}`,
  };
}

function inspectPath(issues, root, field, value, expected, { required = false } = {}) {
  if (value === null) {
    if (required) {
      issues.push(
        pathIssue({
          field,
          value: null,
          absolute: "(not configured)",
          expected,
          reason:
            "No path is configured. Set this field to an existing repository-relative file, or disable the tool that uses it.",
        }),
      );
    }
    return;
  }

  const absolute = absolutePath(root, value);
  let stats;
  try {
    stats = fs.statSync(absolute);
  } catch (error) {
    const reason = error?.code === "ENOENT"
      ? "The path does not exist."
      : `The path could not be read: ${error.message}`;
    issues.push(pathIssue({ field, value, absolute, expected, reason }));
    return;
  }

  const matchesType = expected === "directory"
    ? stats.isDirectory()
    : stats.isFile();
  if (!matchesType) {
    issues.push(
      pathIssue({
        field,
        value,
        absolute,
        expected,
        reason: `The resolved path is not a ${expected}.`,
      }),
    );
  }
}

function addDirectoryRequirements(requirements, config, names) {
  for (const name of names) {
    if (name === "tests" && config.applications && Object.values(config.applications).every((app) => app.testing === null)) continue;
    requirements.set(`paths.${name}`, {
      value: config.paths[name],
      expected: "directory",
    });
  }
}

function getRequirements(config, command) {
  const requirements = new Map();
  for (const [packagePath, packageConfig] of Object.entries(config.packagePolicy?.packages ?? {})) {
    if (config.packagePolicy.enabled === false || packageConfig.enabled === false) continue;
    requirements.set(`packagePolicy.packages[${packagePath}]`, {
      value: packagePath,
      expected: "directory",
      required: true,
    });
    for (const [index, entrypoint] of packageConfig.sourceEntrypoints.entries()) {
      requirements.set(`packagePolicy.packages[${packagePath}].sourceEntrypoints[${index}]`, {
        value: path.posix.join(packagePath, entrypoint),
        expected: "file",
        required: true,
      });
    }
    for (const [layer, layerPath] of Object.entries(packageConfig.layout === "layered" ? packageConfig.layers : {})) {
      requirements.set(`packagePolicy.packages[${packagePath}].layers.${layer}`, {
        value: path.posix.join(packagePath, layerPath),
        expected: "directory",
        required: true,
      });
    }
  }
  const eslintRuns =
    command === "lint"
      ? config.tools.eslint.enabled
      : command === "check" && config.tools.eslint.enabled;
  const typeLocalityRuns = command === "check" || command === "repo";

  if (eslintRuns) {
    addDirectoryRequirements(requirements, config, DIRECTORY_PATHS);
    if (config.paths.tsconfig !== null) {
      requirements.set("paths.tsconfig", {
        value: config.paths.tsconfig,
        expected: "file",
      });
    }
    if (config.typescript?.lintProject) {
      requirements.set("typescript.lintProject", {
        value: config.typescript.lintProject,
        expected: "file",
      });
    }
    for (const [index, testRoot] of (config.testing?.roots ?? []).entries()) {
      // The application classifier describes ownership even before a feature has tests.
      // It must not turn an optional mirrored subtree into required example code.
      if (config.applications && config.testing?.client && testRoot.path === path.posix.join(config.paths.tests,
        path.posix.relative(config.paths.source, config.paths.features))) continue;
      requirements.set(`testing.roots[${index}].path`, {
        value: testRoot.path,
        expected: "directory",
      });
    }
  } else if (typeLocalityRuns) {
    addDirectoryRequirements(requirements, config, [
      "source",
      "features",
      "packages",
    ]);
    if (config.paths.tsconfig !== null) {
      requirements.set("paths.tsconfig", {
        value: config.paths.tsconfig,
        expected: "file",
      });
    }
  }

  const typecheckRuns =
    config.tools.typecheck.enabled &&
    (command === "check" || command === "typecheck");
  if (typecheckRuns) {
    const projects = config.tools.typecheck.projects ?? [];
    if (projects.length > 0) {
      for (const [index, project] of projects.entries()) {
        requirements.set(`tools.typecheck.projects[${index}]`, {
          value: project,
          expected: "file",
          required: true,
        });
      }
    } else {
      requirements.set("tools.typecheck.project", {
        value: config.tools.typecheck.project,
        expected: "file",
        required: true,
      });
    }
  }

  const knipRuns =
    config.tools.knip.enabled && (command === "check" || command === "dead-code");
  if (knipRuns) {
    if (config.tools.knip.directory !== null && config.tools.knip.directory !== undefined) {
      requirements.set("tools.knip.directory", {
        value: config.tools.knip.directory,
        expected: "directory",
      });
    }
    requirements.set("tools.knip.config", {
      value: config.tools.knip.config,
      expected: "file",
    });
    if (config.tools.knip.project !== null && config.tools.knip.project !== undefined && config.tools.knip.project !== "auto") {
      requirements.set("tools.knip.project", {
        value: config.tools.knip.project,
        expected: "file",
      });
    }
  }

  return requirements;
}

/**
 * Check the on-disk paths required by the selected command before providers
 * are started. `null` disables an optional scope or TypeScript integration for
 * repositories that do not use that concept.
 */
export function validateRepositoryLayout(config, { command = "check" } = {}) {
  if (config.configVersion === 2) return [{ field: "configVersion", code: "unsupported-execution", message: "Per-owner filesystem and executor validation for configuration v2 requires R2; no checks have run." }];
  const root = path.resolve(config.root ?? process.cwd());
  const issues = [];
  for (const [field, requirement] of getRequirements(config, command)) {
    inspectPath(
      issues,
      root,
      field,
      requirement.value,
      requirement.expected,
      { required: requirement.required },
    );
  }

  if (config.architecture && config.paths?.features) {
    const scope = config.paths.features;
    const directory = path.resolve(root, scope);
    let entries = [];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
    catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
    for (const entry of entries) {
      const relative = `${scope}/${entry.name}`;
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "__tests__" ||
          (config.ignores ?? []).some((pattern) => minimatch(relative, pattern, { dot: true }) || minimatch(`${relative}/`, pattern, { dot: true }))) continue;
      if (!Object.hasOwn(config.architecture.features, entry.name)) issues.push({
        field: `architecture.features.${entry.name}`, value: relative, code: "undeclared-feature",
        message: "Feature directory has no explicit architecture declaration; its decisions cannot be inferred from the template during check.",
        hint: "Declare this feature's decisions, extensions and presets. Review repoatlas config --proposal before adopting the proposed choices.",
      });
    }
  }

  return issues.map((issue) => ({
    ...issue,
    ...(config.applications && ["paths.source", "paths.features", "paths.tests"].includes(issue.field) ? {
      hint: `This directory is derived from applications.${Object.keys(config.applications)[0]}.root. Restore the application's conventional directory at ${issue.value}; do not override the derived path or disable its scope. Change the application root only when relocating the whole application.`,
    } : {}),
    root,
    ...(issue.value !== null && issue.value !== undefined
      ? { relative: relativePath(root, absolutePath(root, issue.value)) }
      : {}),
  }));
}
