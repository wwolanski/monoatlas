import { createContext } from "react";

import type { ArchitectureExplorerUIRuntime } from "@explorer/features/architecture-explorer/ui/providers/ui-state/provider.types.js";

export const ArchitectureExplorerUIStateContext = createContext<ArchitectureExplorerUIRuntime | null>(null);
