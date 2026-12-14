import type { KeyboardEvent } from "react";

export function navigateTreeRows(event: KeyboardEvent<HTMLUListElement>, paths: readonly string[], focus: (path: string) => void): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target;
  if (!(target instanceof HTMLButtonElement) || !target.hasAttribute("data-tree-path")) return;
  const path = target.dataset.treePath ?? "";
  const toggle = target.parentElement?.querySelector<HTMLButtonElement>("button[aria-expanded]");
  let next: string | undefined;
  switch (event.key) {
    case "ArrowDown": next = paths[paths.indexOf(path) + 1]; break;
    case "ArrowUp": next = paths[paths.indexOf(path) - 1]; break;
    case "Home": next = paths[0]; break;
    case "End": next = paths.at(-1); break;
    case "ArrowRight": {
      if (toggle?.ariaExpanded === "false" && !toggle.disabled) toggle.click();
      else {
        const child = paths[paths.indexOf(path) + 1];
        if (child?.startsWith(path + "/")) next = child;
      }
      break;
    }
    case "ArrowLeft": {
      if (toggle?.ariaExpanded === "true" && !toggle.disabled) toggle.click();
      else next = path.split("/").slice(0, -1).join("/");
      break;
    }
    default: return;
  }
  event.preventDefault();
  if (next) focus(next);
}
