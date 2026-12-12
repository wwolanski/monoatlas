import { useContext } from "react";

import { ExplorerContext } from "@explorer/features/explorer/ui/providers/ui-state/context.js";
import type { ExplorerRuntime } from "@explorer/features/explorer/ui/state/store/store.types.js";

export function useExplorer(): ExplorerRuntime {
  const value = useContext(ExplorerContext);
  if (!value) throw new Error("Missing explorer provider");
  return value;
}
