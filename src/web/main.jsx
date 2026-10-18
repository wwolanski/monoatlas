import { createRoot } from "react-dom/client";
import { Theme } from "@radix-ui/themes";
import "@fontsource-variable/inter";
import "@radix-ui/themes/styles.css";
import "#src/web/globals.css";

import { StructurePage } from "#src/web/structure-page.jsx";
import RegistryPage from "#src/web/registry-page.jsx";

const root = document.getElementById("root");
createRoot(root).render(<Theme appearance="light" accentColor="iris" grayColor="slate" radius="medium" panelBackground="solid">
  {root.dataset.page === "structure" ? <StructurePage /> : <RegistryPage />}
</Theme>);
