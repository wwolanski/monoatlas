import { Theme } from "@radix-ui/themes";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@radix-ui/themes/styles.css";
import "@web/app/global.css";

import { AppShell } from "@web/app/app-shell.js";

const RegistryFeature = lazy(() => import("@web/features/registry/index.js").then(({ RegistryFeature: feature }) => ({ default: feature })));
const StructureFeature = lazy(() => import("@web/features/structure/index.js").then(({ StructureFeature: feature }) => ({ default: feature })));

const root = document.getElementById("root");
if (!root) throw new Error("The web application requires a root element.");
const page = root.dataset.page === "structure" ? "structure" : "rules";
createRoot(root).render(
  <Theme appearance="light" accentColor="iris" grayColor="slate" radius="medium" panelBackground="solid">
    <Suspense fallback={<main className="app-loading" role="status">Loading the {page === "structure" ? "repository structure explorer" : "rule catalog"}…</main>}>
      {page === "structure"
        ? <StructureFeature renderWorkspace={(slots) => <AppShell {...slots} page="structure" />} />
        : <RegistryFeature renderWorkspace={(slots) => <AppShell {...slots} page="rules" />} />}
    </Suspense>
  </Theme>,
);
