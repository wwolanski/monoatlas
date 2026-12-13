import { isJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";

export interface DependencyFinding {
  kind: string;
  reason: string;
  version?: string | null;
  field?: string;
  fields?: string[];
  range?: string;
}

export function dependencyFindings(ruleIds: readonly string[]): { [k: string]: DependencyFinding[]; } {
  return Object.fromEntries(ruleIds.map((id) => [id, new Array<DependencyFinding>()]));
}

export function missingManifest(error: unknown, allowNonDirectory = false): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || (allowNonDirectory && error.code === "ENOTDIR"));
}

export function declaredRanges(
  manifest: Record<string, unknown>, fields: readonly string[], name: string,
): { field: string; range: string }[] {
  return fields.flatMap((field) => {
    const declarations = manifest[field];
    const range = isJsonObject(declarations) ? declarations[name] : undefined;
    return typeof range === "string" ? [{ field, range }] : [];
  });
}
