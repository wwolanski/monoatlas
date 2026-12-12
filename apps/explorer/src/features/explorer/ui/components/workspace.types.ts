import type { ExplorerRuntime } from "@explorer/features/explorer/ui/state/store/store.types.js";

import type { LearnWorkspaceSlots } from "@explorer/shared/ui/workspace-slots.types.js";
import type { SeedProject } from "@monoatlas/analyzer/architecture";
import type { ReactNode } from "react";

export interface WorkspaceProps extends LearnWorkspaceSlots {
  projectControls: ReactNode;
  repository: ExplorerRuntime["repository"];
  actions: ReactNode;
  historyControl: ReactNode;
  activeFeatureName: string;
  project: Pick<SeedProject, "entries" | "references">;
  onConfigure: (id: string, owner: string) => void;
}
