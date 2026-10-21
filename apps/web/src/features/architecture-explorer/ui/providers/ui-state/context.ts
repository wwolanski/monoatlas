import { createContext } from "react";

import type { ArchitectureExplorerUIRuntime } from "@web/features/architecture-explorer/ui/providers/ui-state/provider.types.js";

export const ArchitectureExplorerUIStateContext = createContext<ArchitectureExplorerUIRuntime | null>(null);
