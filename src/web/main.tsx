import { Theme } from "@radix-ui/themes";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@radix-ui/themes/styles.css";
import "@web/globals.css";

import RegistryPage from "@web/registry-page.js";
import { StructurePage } from "@web/structure-page.js";

const root = document.getElementById("root");
if (!root) throw new Error("The web application requires a root element.");
createRoot(root).render(<Theme appearance="light" accentColor="iris" grayColor="slate" radius="medium" panelBackground="solid">
  {root.dataset.page === "structure" ? <StructurePage /> : <RegistryPage />}
</Theme>);
