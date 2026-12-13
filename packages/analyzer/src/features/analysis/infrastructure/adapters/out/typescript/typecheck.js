import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { resolveConsumerTypeScript } from "#src/features/analysis/infrastructure/adapters/out/typescript/consumer-compiler.js";
import { DEFAULT_MONOATLAS_TSCONFIG } from "#src/features/configuration/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

export const TYPECHECK_RULE_ID = "TYPECHECK-001";

export function resolveTypeScriptBin(root = process.cwd(), fromDirectory = root) {
  return resolveConsumerTypeScript(path.resolve(root), path.resolve(fromDirectory)).binary;
}

function normalizePath(root, fileName) {
  return path.relative(root, fileName).replaceAll(path.sep, "/");
}

function cliDiagnostic({
  absoluteRoot,
  match,
  message,
  version,
  ruleControls,
  control,
}) {
  const [, fileName, line, column, , code] = match;
  const file = fileName
    ? normalizePath(absoluteRoot, path.resolve(absoluteRoot, fileName))
    : undefined;
  if (
    file &&
    !isRuleEnabled(ruleControls, TYPECHECK_RULE_ID, file, { root: absoluteRoot })
  ) {
    return null;
  }
  return createDiagnostic({
    ruleId: TYPECHECK_RULE_ID,
    capability: "code.types.valid",
    provider: { id: "typescript", rule: `TS${code}`, version },
    severity: control.severity ?? "error",
    certainty: "deterministic",
    message,
    ...(file
      ? { location: { file, line: Number(line), column: Number(column) } }
      : {}),
    evidence: { code: Number(code), category: "error" },
    fix: { available: false, automatic: false },
  });
}

function runTypecheckCli({
  absoluteRoot,
  project,
  runtime,
  ruleControls,
  control,
  execute,
}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-tsc-"));
  let result;
  try {
    result = execute(runtime.binary, ["--pretty", "false", "--noEmit", "--incremental",
      "--tsBuildInfoFile", path.join(work, "project.tsbuildinfo"), "-p", project], {
      cwd: absoluteRoot, encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } finally {
    fs.rmSync(work, { force: true, recursive: true });
  }
  if (result.error) throw result.error;
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
  if (result.signal || ![0, 1, 2].includes(result.status)) {
    throw new Error(`TypeScript ${runtime.version} terminated for "${project}" (${result.signal ?? result.status ?? "unknown status"})${output ? `: ${output}` : ""}`);
  }
  if (result.status === 0) return [];
  const diagnostics = [];
  let pending = null;
  const pattern = /^(?:(.+)\((\d+),(\d+)\): )?(error|warning) TS(\d+): (.*)$/;
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(pattern);
    if (match) {
      if (pending) diagnostics.push(pending);
      pending = { match, message: match[6] };
    } else if (pending && line.trim()) {
      pending.message += `\n${line}`;
    }
  }
  if (pending) diagnostics.push(pending);
  const normalized = diagnostics
    .filter(({ match }) => Number(match[5]) !== 18003)
    .map(({ match, message }) =>
      cliDiagnostic({
        absoluteRoot,
        match,
        message,
        version: runtime.version,
        ruleControls,
        control,
      }),
    )
    .filter(Boolean);
  if (diagnostics.length === 0) {
    throw new Error(
      `TypeScript ${runtime.version} failed for "${project}": ${output || "the compiler exited without diagnostic output"}`,
    );
  }
  return normalized;
}

function runTypecheckProject({
  absoluteRoot,
  project,
  ruleControls,
  control,
  execute,
}) {
  if (!project) {
    throw new Error(
      "TypeScript checking has no project configured. Run `matlas init` to detect frontend projects, or set tools.typecheck.projects explicitly.",
    );
  }
  const configPath = path.resolve(absoluteRoot, project);
  const runtime = resolveConsumerTypeScript(absoluteRoot, path.dirname(configPath));
  return runTypecheckCli({ absoluteRoot, project, runtime, ruleControls, control, execute });
}

/**
 * @param {{ root?: string, project?: string, projects?: readonly string[], ruleControls?: object, execute?: typeof import("node:child_process").spawnSync }} [options]
 */
export function runTypecheck({
  root = process.cwd(),
  project = DEFAULT_MONOATLAS_TSCONFIG,
  projects,
  ruleControls = {},
  execute = spawnSync,
} = {}) {
  const absoluteRoot = path.resolve(root);
  const control = getRuleControl(ruleControls, TYPECHECK_RULE_ID);
  if (!control.enabled) return [];
  const configuredProjects = projects ?? [project].filter(Boolean);
  if (configuredProjects.length === 0) {
    throw new Error(
      "TypeScript checking has no projects configured. Run `matlas init` to detect frontend tsconfig files, or set tools.typecheck.projects explicitly.",
    );
  }

  const diagnostics = configuredProjects.flatMap((configuredProject) =>
    runTypecheckProject({
      absoluteRoot,
      project: configuredProject,
      ruleControls,
      control,
      execute,
    }),
  );
  const seen = new Set();
  return diagnostics.filter((diagnostic) => {
    const key = JSON.stringify([
      diagnostic.ruleId,
      diagnostic.provider?.rule,
      diagnostic.location,
      diagnostic.message,
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
