import type { SourceMeasurement } from "#src/features/analysis/domain/source-lint.types.js";

// Oxlint 1.96.0 JSON carries spans and codes, but no structured metric fields.
const formats = new Map([
  ["QUALITY-010", /^(?:async )?(?:function|method)(?: `[^`]+`)? has a complexity of (\d+)\. Maximum allowed is (\d+)\.$/u],
  ["QUALITY-011", /^The (?:async )?(?:function|method)(?: `[^`]+`)? has too many lines \((\d+)\)\. Maximum allowed is (\d+)\.$/u],
  ["QUALITY-012", /^Blocks are nested too deeply \((\d+)\)\. Maximum allowed is (\d+)\.$/u],
  ["QUALITY-013", /^File has too many dependencies \((\d+)\)\. Maximum allowed is (\d+)\.$/u],
]);

export function readSourceMeasurement(version: string, id: string, message: string, max: number): SourceMeasurement {
  const match = version === "1.96.0" ? formats.get(id)?.exec(message) : undefined;
  const value = Number(match?.[1]);
  if (!match || !Number.isSafeInteger(value) || Number(match[2]) !== max || value <= max) {
    return { max, limitation: "The reported measurement could not be verified against this Oxlint version and threshold." };
  }
  return { max, value };
}
