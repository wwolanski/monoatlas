import type { KeyboardEvent } from "react";

export function navigateTreeRows(event: KeyboardEvent<HTMLUListElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target;
  if (!(target instanceof HTMLButtonElement) || !target.hasAttribute("data-tree-path")) return;

  const keys = ["ArrowDown", "ArrowUp", "Home", "End", "ArrowLeft", "ArrowRight"];
  if (!keys.includes(event.key)) return;
  event.preventDefault();
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-tree-path]:enabled"))
    .filter((button) => !button.closest("[inert]"));
  const index = buttons.indexOf(target);
  if (index < 0) return;
  const path = target.dataset.treePath ?? "";
  const toggle = target.parentElement?.querySelector<HTMLButtonElement>("button[aria-expanded]");
  switch (event.key) {
    case "ArrowDown": buttons[index + 1]?.focus(); break;
    case "ArrowUp": buttons[index - 1]?.focus(); break;
    case "Home": buttons[0]?.focus(); break;
    case "End": buttons.at(-1)?.focus(); break;
    case "ArrowRight": {
      if (toggle?.ariaExpanded === "false" && !toggle.disabled) toggle.click();
      else if (buttons[index + 1]?.dataset.treePath?.startsWith(path + "/")) buttons[index + 1].focus();
      break;
    }
    case "ArrowLeft": {
      if (toggle?.ariaExpanded === "true" && !toggle.disabled) toggle.click();
      else {
        const parentPath = path.split("/").slice(0, -1).join("/");
        buttons.find((button) => button.dataset.treePath === parentPath)?.focus();
      }
      break;
    }
  }
}
