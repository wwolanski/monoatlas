export function selfArchitectureSources(): Record<string, string>;
export function writeSelfRepository(
  files: Record<string, string | null>,
  directories?: readonly string[],
  additionalAnalyzerExports?: Record<string, unknown>,
  additionalAnalyzerImports?: Record<string, unknown>,
  additionalCliImports?: Record<string, unknown>,
): string;
