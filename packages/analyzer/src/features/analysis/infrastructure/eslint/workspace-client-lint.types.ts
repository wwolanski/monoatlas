import type { createConfigSession } from "#src/features/analysis/infrastructure/eslint/create-config.js";

export type LintRequest = Parameters<ReturnType<typeof createConfigSession>>[0] & {
  files: string[];
  timeoutMs?: number;
  extensionPath?: string | null;
  fix?: boolean;
  eslintOnly?: boolean;
};
