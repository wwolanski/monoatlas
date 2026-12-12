import { useContext } from "react";

import { ArchitectureExplorerUIStateContext } from "@explorer/features/architecture-explorer/ui/providers/ui-state/context.js";
import type { ArchitectureExplorerUIRuntime } from "@explorer/features/architecture-explorer/ui/providers/ui-state/provider.types.js";

export function useExplorerState(): ArchitectureExplorerUIRuntime {
  const state = useContext(ArchitectureExplorerUIStateContext);
  if (!state) throw new Error("Architecture explorer UI state is unavailable outside its provider.");
  return state;
}
