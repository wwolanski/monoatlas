import { useState, type ReactElement } from "react";

import { WorkspaceLayout } from "@web/shared/ui/components/workspace-layout.js";

import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";

export function Studio(slots: WorkspaceSlots): ReactElement {
  const [expanded, setExpanded] = useState(true);
  return <WorkspaceLayout {...slots} page="operations" inspectorVisible={expanded} onInspectorVisibilityChange={setExpanded} />;
}
