import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

import ts from "typescript";

import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { DEFAULT_REPOATLAS_TSCONFIG } from "#src/domain/configuration/repository-config.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";

export const TYPECHECK_RULE_ID = "TYPECHECK-001";

export function resolveTypeScriptBin() {
  const require = createRequire(import.meta.url);
  const entry = require.resolve("typescript");
  return path.resolve(path.dirname(entry), "../bin/tsc");
}

function normalizePath(root, fileName) {
  return path.relative(root, fileName).replaceAll(path.sep, "/");
}

function diagnosticMessage(typescript, diagnostic) {
  return typescript.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
}

function typescriptForProject(configPath) {
  try {
    const require = createRequire(configPath);
    const candidate = require("typescript");
    if (
      typeof candidate.readConfigFile === "function" &&
      candidate.sys?.readFile
    ) {
      return { api: candidate, version: candidate.version };
    }
    const manifestPath = require.resolve("typescript/package.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.tsc;
    if (bin) {
      return {
        bin: path.resolve(path.dirname(manifestPath), bin),
        version: manifest.version ?? candidate.version ?? "unknown",
      };
    }
  } catch {
    // Fall through to RepoAtlas's bundled compiler API.
  }
  return { api: ts, version: ts.version };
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
  const result = execute(
    process.execPath,
    [runtime.bin, "--pretty", "false", "--noEmit", "-p", project],
    {
      cwd: absoluteRoot,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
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
      "TypeScript checking has no project configured. Run `repoatlas init` to detect frontend projects, or set tools.typecheck.projects explicitly.",
    );
  }
  const configPath = path.resolve(absoluteRoot, project);
  const runtime = typescriptForProject(configPath);
  if (!runtime.api) {
    return runTypecheckCli({
      absoluteRoot,
      project,
      runtime,
      ruleControls,
      control,
      execute,
    });
  }
  const typescript = runtime.api;
  const config = typescript.readConfigFile(configPath, typescript.sys.readFile);
  if (config.error) {
    throw new Error(
      `TypeScript project "${project}" could not be loaded from "${configPath}": ${diagnosticMessage(typescript, config.error)}`,
    );
  }

  const parsed = typescript.parseJsonConfigFileContent(
    config.config,
    typescript.sys,
    path.dirname(configPath),
    { noEmit: true },
    configPath,
  );
  // The generated RepoAtlas project is valid for JavaScript repositories too.
  // TypeScript reports TS18003 when its include globs find no TS files; that
  // means there is simply nothing for this optional layer to check.
  const configDiagnostics = parsed.errors.filter(
    (diagnostic) => diagnostic.code !== 18003,
  );
  const program = typescript.createProgram({
    rootNames: parsed.fileNames,
    options: { ...parsed.options, noEmit: true },
    projectReferences: parsed.projectReferences,
  });
  const diagnostics = [
    ...configDiagnostics,
    ...typescript.getPreEmitDiagnostics(program),
  ];
  const severity = control.severity ?? "error";

  return diagnostics
    .map((diagnostic) => {
      const file = diagnostic.file
        ? normalizePath(absoluteRoot, diagnostic.file.fileName)
        : undefined;
      if (
        file &&
        !isRuleEnabled(ruleControls, TYPECHECK_RULE_ID, file, {
          root: absoluteRoot,
        })
      ) {
        return null;
      }
      const position =
        diagnostic.file && typeof diagnostic.start === "number"
          ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
          : null;
      return createDiagnostic({
        ruleId: TYPECHECK_RULE_ID,
        capability: "code.types.valid",
        provider: {
          id: "typescript",
          rule: `TS${diagnostic.code}`,
          version: typescript.version,
        },
        severity,
        certainty: "deterministic",
        message: diagnosticMessage(typescript, diagnostic),
        ...(file
          ? {
              location: {
                file,
                ...(position
                  ? { line: position.line + 1, column: position.character + 1 }
                  : {}),
              },
            }
          : {}),
        evidence: { code: diagnostic.code, category: diagnostic.category },
        fix: { available: false, automatic: false },
      });
    })
    .filter(Boolean);
}

export function runTypecheck({
  root = process.cwd(),
  project = DEFAULT_REPOATLAS_TSCONFIG,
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
      "TypeScript checking has no projects configured. Run `repoatlas init` to detect frontend tsconfig files, or set tools.typecheck.projects explicitly.",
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
