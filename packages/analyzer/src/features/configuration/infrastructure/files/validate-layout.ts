import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";

import { resolveRepositoryModel } from "#src/features/architecture/index.js";
import type { RepositoryModelConfig } from "#src/features/architecture/index.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";

type Expected = "file" | "directory";
interface PathDetails {
  field: string;
  value: string | null;
  absolute: string;
  expected: Expected;
  reason: string;
}
interface LayoutIssue {
  severity: "error";
  field: string;
  value: string | null;
  code?: string;
  hint: string;
  message: string;
}

interface LayoutTooling {
  ignores: readonly string[];
  respectGitignore?: boolean;
  typescript: { lintProject?: string; projects: readonly string[] };
  tools: {
    eslint: { enabled: boolean };
    typecheck: { enabled: boolean; projects: readonly string[] };
    knip: { enabled: boolean; config: string | null; directory: string | null; project: string | null };
  };
}

const absolutePath = (root: string, value: string) => path.resolve(root, value);
function pathIssue({ field, value, absolute, expected, reason }: PathDetails): LayoutIssue {
  return { severity: "error", field, value,
    hint: "Review this path at its owning application, package or tooling declaration.",
    message: `${field} must point to an existing ${expected}. Configured value: "${value}"; resolved path: "${absolute}". ${reason}` };
}

export function inspectPath(issues: LayoutIssue[], root: string, field: string, value: string | null, expected: Expected, { required = false } = {}): void {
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
    const reason = (error as NodeJS.ErrnoException)?.code === "ENOENT"
      ? "The path does not exist."
      : `The path could not be read: ${error instanceof Error ? error.message : String(error)}`;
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
export function validateRepositoryLayoutWith(useInspectPath: typeof inspectPath, config: RepositoryModelConfig & { root?: string; model?: unknown }, { command = "check" } = {}): LayoutIssue[] {
  const configuredRoot = config.root;
  const authored = { ...config };
  delete authored.root;
  delete authored.model;
  const model = resolveRepositoryModel(authored);
  const root = path.resolve(configuredRoot ?? process.cwd());
  const issues: LayoutIssue[] = [];
  const tooling = config.tooling as RepositoryModelConfig["tooling"] & LayoutTooling;
  const selection = observeRepositorySelection(root, { respectGitignore: tooling.respectGitignore, ignores: tooling.ignores });
  const requirePath = (field: string, value: string | null, expected: Expected, required = true) =>
    useInspectPath(issues, root, field, value, expected, { required });
  for (const [id, workspace] of Object.entries(config.workspaces)) {
    requirePath(`workspaces.${id}.root`, workspace.root, "directory");
    requirePath(`workspaces.${id}.manifest`, workspace.manifest, "file");
  }
  const architectureRuns = ["check", "repo", "lint"].includes(command);
  if (architectureRuns) for (const app of model.applications) {
    requirePath(`applications.${app.id}.source`, app.paths.source, "directory");
    requirePath(`applications.${app.id}.units`, app.paths.units, "directory");
    if (app.testing !== null) requirePath(`applications.${app.id}.tests`, app.paths.tests, "directory");
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(path.resolve(root, app.paths.units), { withFileTypes: true }); }
    catch (error) { if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; }
    for (const entry of entries) {
      const relative = `${app.paths.units}/${entry.name}`;
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "__tests__" || !selection.classify(relative, { directory: true }).visible ||
        tooling.ignores.some((pattern) => minimatch(relative, pattern, { dot: true }) || minimatch(`${relative}/`, pattern, { dot: true }))) continue;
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
  const { tools, typescript } = tooling;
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
