import { useCallback, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";

import { SearchContext } from "@web/shared/ui/components/use-workspace-search.js";

import type { Page } from "@web/shared/ui/navigation.types.js";

export function SearchShortcut({ page, children }: { page: Page; children: ReactNode }): ReactElement {
  const target = useRef<(() => void) | null>(null);
  const pending = useRef(false);
  const register = useCallback((open: () => void) => {
    target.current = open;
    if (pending.current) {
      pending.current = false;
      open();
    }
    return () => { target.current = null; };
  }, []);
  useLayoutEffect(() => {
    if (page === "operations") return;
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (target.current) target.current();
      else if (document.querySelector('[aria-busy="true"][data-page]')) pending.current = true;
      else return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener("keydown", shortcut, true);
    return () => {
      window.removeEventListener("keydown", shortcut, true);
      pending.current = false;
    };
  }, [page]);
  return <SearchContext value={register}>{children}</SearchContext>;
}
