import path from "node:path";

import type { Execute } from "#src/features/analysis/application/ports/out/types/tool-execution-port.js";
import { TYPECHECK_RULE_ID } from "#src/features/analysis/domain/provider-rules.js";
import { resolveConsumerTypeScript } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.js";
import { runTypecheckProject } from "#src/features/analysis/infrastructure/typescript/typecheck.js";
import { DEFAULT_MONOATLAS_TSCONFIG } from "#src/features/configuration/index.js";
import type { createDiagnostic } from "#src/features/diagnostics/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

export function resolveTypeScriptBin(root = process.cwd(), fromDirectory = root): string {
  return resolveConsumerTypeScript(path.resolve(root), path.resolve(fromDirectory)).binary;
}

export function runTypecheck({
  root = process.cwd(),
  project = DEFAULT_MONOATLAS_TSCONFIG,
  projects,
  ruleControls = {},
  execute,
}: { root?: string; project?: string; projects?: readonly string[]; ruleControls?: object; execute?: Execute } = {}): ReturnType<typeof createDiagnostic>[] {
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
  const seen = new Set<string>();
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
