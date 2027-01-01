import { useCallback, useMemo, useState, type ReactElement, type ReactNode } from "react";

import { ExplorerContext } from "@web/features/explorer/ui/providers/ui-state/context.js";
import { initialState, transition } from "@web/features/explorer/ui/state/store/store.js";
import type { ExplorerRuntime } from "@web/features/explorer/ui/state/store/store.types.js";

export function ExplorerProvider({ children, project, repository, onConfigure, onSelect }: {
  repository: ExplorerRuntime["repository"];
  children: ReactNode; project: ExplorerRuntime["project"]; onConfigure: ExplorerRuntime["actions"]["configure"]; onSelect: (path: string) => void;
}): ReactElement {
  const [state, setState] = useState(initialState);
  const update = useCallback<ExplorerRuntime["actions"]["update"]>((patch) => setState((current) => transition(current, patch)), []);
  const actions = useMemo<ExplorerRuntime["actions"]>(() => ({
    update,
    inspect: (path) => { update({ overlay: null }); onSelect(path); },
    configure: (id, owner) => { update({ overlay: null }); onConfigure(id, owner); },
  }), [update, onSelect, onConfigure]);
  const runtime = useMemo(() => ({ state, project, repository, actions }), [state, project, repository, actions]);
  return <ExplorerContext.Provider value={runtime}>{children}</ExplorerContext.Provider>;
}
