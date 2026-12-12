import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";

import { resolveRepositoryModel } from "#src/features/architecture/domain/repository-model.js";

const absolutePath = (root, value) => path.resolve(root, value);
function pathIssue({ field, value, absolute, expected, reason }) {
  return { severity: "error", field, value,
    hint: "Review this path at its owning application, package or tooling declaration.",
    message: `${field} must point to an existing ${expected}. Configured value: "${value}"; resolved path: "${absolute}". ${reason}` };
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


/** Validate declared owner and selected tool inputs without executing providers. */
export function validateRepositoryLayout(config, { command = "check" } = {}) {
  const configuredRoot = config.root;
  const authored = { ...config };
  delete authored.root;
  delete authored.model;
  const model = resolveRepositoryModel(authored);
  const root = path.resolve(configuredRoot ?? process.cwd());
  const issues = [];
  const requirePath = (field, value, expected, required = true) =>
    inspectPath(issues, root, field, value, expected, { required });
  for (const [id, workspace] of Object.entries(config.workspaces)) {
    requirePath(`workspaces.${id}.root`, workspace.root, "directory");
    requirePath(`workspaces.${id}.manifest`, workspace.manifest, "file");
  }
  const architectureRuns = ["check", "repo", "lint"].includes(command);
  if (architectureRuns) for (const app of model.applications) {
    requirePath(`applications.${app.id}.source`, app.paths.source, "directory");
    requirePath(`applications.${app.id}.units`, app.paths.units, "directory");
    if (app.testing !== null) requirePath(`applications.${app.id}.tests`, app.paths.tests, "directory");
    let entries = [];
    try { entries = fs.readdirSync(path.resolve(root, app.paths.units), { withFileTypes: true }); }
    catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
    for (const entry of entries) {
      const relative = `${app.paths.units}/${entry.name}`;
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "__tests__" ||
        config.tooling.ignores.some((pattern) => minimatch(relative, pattern, { dot: true }) || minimatch(`${relative}/`, pattern, { dot: true }))) continue;
      if (!app.units.some((unit) => unit.id === entry.name)) issues.push({
        severity: "error", field: `applications.${app.id}.units`, value: relative, code: "undeclared-unit",
        message: "Business-unit directory has no explicit owner declaration; its architecture cannot be inferred during check.",
        hint: "Declare the unit and its architecture in the owning application, then run check.",
      });
    }
  }
  for (const pkg of model.packages) {
    if (!pkg.policy.enabled) continue;
    for (const [subpath, entry] of Object.entries(pkg.contract?.entries ?? {})) {
      requirePath(`packages.${pkg.id}.contract.entries.${subpath}.source`, `${pkg.root}/${entry.source}`, "file");
    }
  }
  const { tools, typescript } = config.tooling;
  if (tools.eslint.enabled && ["check", "lint"].includes(command)) {
    if (typescript.lintProject) requirePath("tooling.typescript.lintProject", typescript.lintProject, "file");
    typescript.projects.forEach((project, index) => requirePath(`tooling.typescript.projects.${index}`, project, "file"));
  }
  if (tools.typecheck.enabled && ["check", "typecheck"].includes(command)) {
    tools.typecheck.projects.forEach((project, index) => requirePath(`tooling.tools.typecheck.projects.${index}`, project, "file"));
  }
  if (tools.knip.enabled && ["check", "dead-code"].includes(command)) {
    requirePath("tooling.tools.knip.config", tools.knip.config, "file");
    if (tools.knip.directory !== null) requirePath("tooling.tools.knip.directory", tools.knip.directory, "directory");
    if (tools.knip.project !== null && tools.knip.project !== "auto") requirePath("tooling.tools.knip.project", tools.knip.project, "file");
  }
  return issues;
}
