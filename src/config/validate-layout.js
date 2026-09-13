import fs from "node:fs";
import path from "node:path";

const DIRECTORY_PATHS = ["source", "features", "packages", "tests"];

function absolutePath(root, value) {
  return path.resolve(root, value);
}

function relativePath(root, value) {
  return path.relative(root, value) || ".";
}

function pathIssue({ field, value, absolute, expected, reason }) {
  return {
    severity: "error",
    field,
    value,
    message:
      `${field} must point to an existing ${expected}. ` +
      `Configured value: "${value}"; resolved path: "${absolute}". ${reason}`,
  };
}

function inspectPath(issues, root, field, value, expected) {
  if (value === null) return;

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
    requirements.set(`paths.${name}`, {
      value: config.paths[name],
      expected: "directory",
    });
  }
}

function getRequirements(config, command) {
  const requirements = new Map();
  const eslintRuns =
    command === "lint"
      ? config.tools.eslint.enabled
      : command === "check" && config.tools.eslint.enabled;
  const typeLocalityRuns = command === "check" || command === "repo";

  if (eslintRuns) {
    addDirectoryRequirements(requirements, config, DIRECTORY_PATHS);
    requirements.set("paths.tsconfig", {
      value: config.paths.tsconfig,
      expected: "file",
    });
  } else if (typeLocalityRuns) {
    addDirectoryRequirements(requirements, config, [
      "source",
      "features",
      "packages",
    ]);
    requirements.set("paths.tsconfig", {
      value: config.paths.tsconfig,
      expected: "file",
    });
  }

  const typecheckRuns =
    config.tools.typecheck.enabled &&
    (command === "check" || command === "typecheck");
  if (typecheckRuns) {
    requirements.set("tools.typecheck.project", {
      value: config.tools.typecheck.project,
      expected: "file",
    });
  }

  const knipRuns =
    config.tools.knip.enabled && (command === "check" || command === "dead-code");
  if (knipRuns) {
    requirements.set("tools.knip.config", {
      value: config.tools.knip.config,
      expected: "file",
    });
    requirements.set("tools.typecheck.project", {
      value: config.tools.typecheck.project,
      expected: "file",
    });
  }

  return requirements;
}

/**
 * Check the on-disk paths required by the selected command before providers
 * are started. `null` disables an optional directory such as packages or
 * tests for repositories that do not have that concept.
 */
export function validateRepositoryLayout(config, { command = "check" } = {}) {
  const root = path.resolve(config.root ?? process.cwd());
  const issues = [];
  for (const [field, requirement] of getRequirements(config, command)) {
    inspectPath(
      issues,
      root,
      field,
      requirement.value,
      requirement.expected,
    );
  }

  return issues.map((issue) => ({
    ...issue,
    root,
    ...(issue.value
      ? { relative: relativePath(root, absolutePath(root, issue.value)) }
      : {}),
  }));
}

