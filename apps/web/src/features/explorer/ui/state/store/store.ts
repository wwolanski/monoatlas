import type { ExplorerState } from "@web/features/explorer/ui/state/store/store.types.js";

export function initialState(): ExplorerState {
  return { overlay: null, query: "" };
}

export function transition(state: ExplorerState, patch: Partial<ExplorerState>): ExplorerState {
  const next = { ...state, ...patch };
  return next.overlay === "search" ? next : { ...next, query: "" };
}
