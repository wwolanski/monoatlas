import { createContext } from "react";

import type { ExplorerRuntime } from "@explorer/features/explorer/ui/state/store/store.types.js";

export const ExplorerContext = createContext<ExplorerRuntime | null>(null);
