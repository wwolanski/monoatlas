import { AppShell } from "@web/app/layout/app-shell.js";
import { mountWorkspace } from "@web/app/main.js";

import { RegistryFeature } from "@web/features/registry/index.js";

mountWorkspace(<RegistryFeature renderWorkspace={(slots) => <AppShell {...slots} page="rules" />} />);
