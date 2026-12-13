/** Source extensions map to the runtime extensions emitted by TypeScript. */
export const DEFAULT_EXTENSION_MAP = Object.freeze({
  ".ts": ".js",
  ".tsx": ".js",
  ".mts": ".mjs",
  ".cts": ".cjs",
  ".js": ".js",
  ".jsx": ".jsx",
  ".mjs": ".mjs",
  ".cjs": ".cjs",
});

const RELATIVE_SPECIFIER = /^\.{1,2}(?:\/|$)/;

export function isRelativeSpecifier(value: unknown): boolean {
  return typeof value === "string" && RELATIVE_SPECIFIER.test(value);
}

export function stripSpecifierQueryAndHash(value: unknown): string {
  if (typeof value !== "string") return "";
  const suffixStart = value.search(/[?#]/);
  return suffixStart === -1 ? value : value.slice(0, suffixStart);
}

export function normalizeAlias(alias: unknown): string {
  if (typeof alias !== "string") return "";
  return alias.trim().replace(/\/+$/, "");
}

export function isConfiguredAliasSpecifier(value: unknown, alias?: unknown): boolean {
  const normalizedAlias = normalizeAlias(alias);
  if (!normalizedAlias || typeof value !== "string") return false;
  return (
    value === normalizedAlias || value.startsWith(`${normalizedAlias}/`)
  );
}

export function staticModuleSpecifier(source: { type?: string; value?: unknown } | null | undefined): string | null {
  return source?.type === "Literal" && typeof source.value === "string"
    ? source.value
    : null;
}
