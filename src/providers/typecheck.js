import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { createDiagnostic } from "../core/diagnostic.js";
import { getRuleControl, isRuleEnabled } from "../config/rule-controls.js";

export const TYPECHECK_RULE_ID = "TYPECHECK-001";

export function resolveTypeScriptBin() {
  const entry = fileURLToPath(import.meta.resolve("typescript"));
  return path.resolve(path.dirname(entry), "../bin/tsc");
}

function normalizePath(root, fileName) {
  return path.relative(root, fileName).replaceAll(path.sep, "/");
}

function diagnosticMessage(diagnostic) {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
}

export function runTypecheck({
  root = process.cwd(),
  project = "tsconfig.json",
  ruleControls = {},
} = {}) {
  const absoluteRoot = path.resolve(root);
  const control = getRuleControl(ruleControls, TYPECHECK_RULE_ID);
  if (!control.enabled) return [];
  const configPath = path.resolve(absoluteRoot, project);
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) {
    throw new Error(
      `TypeScript project "${project}" could not be loaded from "${configPath}": ${diagnosticMessage(config.error)}`,
    );
  }

  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    path.dirname(configPath),
    { noEmit: true },
    configPath,
  );
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: { ...parsed.options, noEmit: true },
    projectReferences: parsed.projectReferences,
  });
  const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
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
          version: ts.version,
        },
        severity,
        certainty: "deterministic",
        message: diagnosticMessage(diagnostic),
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
