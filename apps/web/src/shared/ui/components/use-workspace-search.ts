import { createContext, useContext, useLayoutEffect } from "react";

export const SearchContext = createContext<((open: () => void) => () => void) | null>(null);

export function useWorkspaceSearch(open: () => void): void {
  const register = useContext(SearchContext);
  useLayoutEffect(() => register?.(open), [register, open]);
}
