import { useState, type ReactElement, type ReactNode } from "react";

import { ExplorerContext } from "@explorer/features/explorer/ui/providers/ui-state/context.js";
import { initialState, transition } from "@explorer/features/explorer/ui/state/store/store.js";
import type { ExplorerRuntime } from "@explorer/features/explorer/ui/state/store/store.types.js";

export function ExplorerProvider({ children, project, repository, onConfigure, onSelect }: {
  repository: ExplorerRuntime["repository"];
  children: ReactNode; project: ExplorerRuntime["project"]; onConfigure: ExplorerRuntime["actions"]["configure"]; onSelect: (path: string) => void;
}): ReactElement {
  const [state, setState] = useState(initialState);
  const update: ExplorerRuntime["actions"]["update"] = (patch) => setState((current) => transition(current, patch));
  const actions: ExplorerRuntime["actions"] = {
    update,
    inspect: (path) => { update({ overlay: null }); onSelect(path); },
    configure: (id, owner) => { update({ overlay: null }); onConfigure(id, owner); },
  };
  return <ExplorerContext.Provider value={{ state, project, repository, actions }}>{children}</ExplorerContext.Provider>;
}
