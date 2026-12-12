import { collectCancellableOperation } from "#src/features/analysis/infrastructure/adapters/out/operation-contracts/data-cancellation.js";
import { collectProjection } from "#src/features/analysis/infrastructure/adapters/out/operation-contracts/data-projection.js";
import { collectResponseData } from "#src/features/analysis/infrastructure/adapters/out/operation-contracts/data-response.js";

export function collect(ruleId, entry, context) {
  if (ruleId === "API-013") return collectCancellableOperation(entry, context);
  if (ruleId === "API-014") return collectResponseData(entry, context);
  if (ruleId === "API-016") return collectProjection(entry, context);
  return {};
}
