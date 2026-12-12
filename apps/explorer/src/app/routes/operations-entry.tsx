import { Studio } from "@explorer/app/layout/studio.js";
import { mount } from "@explorer/app/main.js";
import { readSeedPreview } from "@explorer/app/routes/seed-handoff.js";

import { OperationsFeature } from "@explorer/features/operations/index.js";

mount("operations", <OperationsFeature readSeedPreview={readSeedPreview}
  renderWorkspace={(slots) => <Studio {...slots} page="operations" />} />);
