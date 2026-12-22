import type { StyleIntegrityParser, StyleSourceFacts } from "#src/features/repository/domain/style-integrity-facts.types.js";

/** Validate the source-view request and collect facts using the configured parser. */
export function parseStyleIntegrityFactsWith(
  parse: StyleIntegrityParser,
  contents: string,
  file: string,
  resolveTarget?: (specifier: string) => string | null,
): StyleSourceFacts {
  if (typeof contents !== "string") throw new TypeError("Style source contents must be a string.");
  if (typeof file !== "string" || !file) throw new TypeError("Style source file must be a non-empty path.");
  if (resolveTarget !== undefined && typeof resolveTarget !== "function") throw new TypeError("Style import resolver must be a function.");
  return parse(contents, file, resolveTarget);
}
