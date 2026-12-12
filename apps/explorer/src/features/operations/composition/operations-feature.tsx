
import { OperationsRunner } from "@explorer/features/operations/infrastructure/api/operations-runner.js";
import { OperationsPage } from "@explorer/features/operations/ui/components/operations-page.js";

import type { WorkspaceSlots } from "@explorer/shared/ui/workspace-slots.types.js";
import type { ReactElement } from "react";

const runner = new OperationsRunner();

export function OperationsFeature({ renderWorkspace, readSeedPreview }: { readSeedPreview: () => string; renderWorkspace: (slots: WorkspaceSlots) => ReactElement }): ReactElement {
  return <OperationsPage readSeedPreview={readSeedPreview} renderWorkspace={renderWorkspace} runner={runner} />;
}
