import { Studio } from "@web/app/layout/studio.js";
import { mount } from "@web/app/main.js";
import { readSeedPreview } from "@web/app/routes/seed-handoff.js";

import { OperationsFeature } from "@web/features/operations/index.js";

mount("operations", <OperationsFeature readSeedPreview={readSeedPreview}
  renderWorkspace={(slots) => <Studio {...slots} page="operations" />} />);
