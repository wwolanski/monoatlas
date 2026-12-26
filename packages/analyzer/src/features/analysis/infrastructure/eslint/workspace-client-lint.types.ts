import type { SourceLintInput } from "#src/features/analysis/domain/source-lint.types.js";
import type { createConfigSession } from "#src/features/analysis/infrastructure/eslint/create-config.js";

export type LintRequest = Parameters<ReturnType<typeof createConfigSession>>[0] & {
  files: string[];
  syntaxOnly?: boolean;
  sourceLint?: SourceLintInput;
  timeoutMs?: number;
  extensionPath?: string | null;
  fix?: boolean;
  eslintOnly?: boolean;
};
