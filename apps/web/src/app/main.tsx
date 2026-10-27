import { Theme } from "@radix-ui/themes";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "@web/shared/ui/styles/globals.css";

import { AppLoading } from "@web/app/layout/app-loading.js";
import { AppShell } from "@web/app/layout/app-shell.js";

const RegistryFeature = lazy(() => import("@web/features/registry/index.js").then(({ RegistryFeature: feature }) => ({ default: feature })));
const StructurePage = lazy(() => import("@web/app/routes/structure-page.js").then(({ StructurePage: page }) => ({ default: page })));

const root = document.getElementById("root");
if (!root) throw new Error("The web application requires a root element.");
const page = root.dataset.page === "structure" ? "structure" : "rules";
createRoot(root).render(
  <Theme appearance="light" accentColor="iris" grayColor="slate" radius="medium" panelBackground="solid">
    <Suspense fallback={<AppLoading page={page} />}>
      {page === "structure"
        ? <StructurePage />
        : <RegistryFeature renderWorkspace={(slots) => <AppShell {...slots} page="rules" />} />}
    </Suspense>
  </Theme>,
);
