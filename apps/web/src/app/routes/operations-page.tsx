import { Studio } from "@web/app/layout/studio.js";
import { readSeedPreview } from "@web/app/routes/seed-handoff.js";

import { OperationsFeature } from "@web/features/operations/index.js";

import type { ReactElement } from "react";

export default function OperationsPage(): ReactElement {
  return <OperationsFeature readSeedPreview={readSeedPreview}
    renderWorkspace={(slots) => <Studio {...slots} />} />;
}
