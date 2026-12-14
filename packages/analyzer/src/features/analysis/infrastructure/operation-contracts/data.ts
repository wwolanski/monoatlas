import { collectCancellableOperation } from "#src/features/analysis/infrastructure/operation-contracts/data-cancellation.js";
import { collectProjection } from "#src/features/analysis/infrastructure/operation-contracts/data-projection.js";
import { collectResponseData } from "#src/features/analysis/infrastructure/operation-contracts/data-response.js";
import type { CancellationEntry, ProjectionEntry, ResponseEntry } from "#src/features/analysis/infrastructure/operation-contracts/data.types.js";
import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";
type DataEntry = CancellationEntry | ResponseEntry | ProjectionEntry;

export function collectDataFacts(ruleId: string, entry: DataEntry, context: SourceContext): Record<string, unknown> {
  if (ruleId === "API-013" && "implementation" in entry) return collectCancellableOperation(entry, context);
  if (ruleId === "API-014" && "adapter" in entry) return collectResponseData(entry, context);
  if (ruleId === "API-016" && "port" in entry) return collectProjection(entry, context);
  return {};
}
