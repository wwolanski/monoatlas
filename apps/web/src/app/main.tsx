import { Theme } from "@radix-ui/themes";
import { createRoot } from "react-dom/client";
import "@web/shared/ui/styles/globals.css";

import type { ReactElement } from "react";

export function mountWorkspace(page: ReactElement): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("The web application requires a root element.");
  // Tab triggers can move focus on pointer down before the browser updates :focus-visible.
  document.addEventListener("pointerdown", () => document.documentElement.setAttribute("data-pointer-input", ""), true);
  document.addEventListener("keydown", () => document.documentElement.removeAttribute("data-pointer-input"), true);
  createRoot(root).render(
    <Theme appearance="light" accentColor="iris" grayColor="slate" radius="medium" panelBackground="solid">{page}</Theme>,
  );
}
