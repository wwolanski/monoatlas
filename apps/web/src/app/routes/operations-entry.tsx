import { AppShell } from "@web/app/layout/app-shell.js";
import { mountWorkspace } from "@web/app/main.js";
import { readSeedPreview } from "@web/app/routes/seed-handoff.js";

import { OperationsFeature } from "@web/features/operations/index.js";

mountWorkspace(<OperationsFeature readSeedPreview={readSeedPreview} renderWorkspace={(slots) => <AppShell {...slots} page="operations" />} />);
