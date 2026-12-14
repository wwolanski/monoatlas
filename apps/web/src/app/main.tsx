import { createRoot } from "react-dom/client";

import { Application } from "@web/app/routes/application.js";
import "@web/shared/ui/styles/globals.css";

import type { ReactElement } from "react";

export function mount(page: "structure" | "rules" | "operations", content: ReactElement): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("Missing application root");
  document.body.dataset.screen = page;
  document.addEventListener("pointerdown", () => document.documentElement.setAttribute("data-pointer-input", ""), true);
  document.addEventListener("keydown", () => document.documentElement.removeAttribute("data-pointer-input"), true);
  createRoot(root).render(<Application>{content}</Application>);
}
