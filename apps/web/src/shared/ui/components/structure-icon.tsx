import { structureIconName, structureIconTarget } from "@web/shared/ui/architecture/model/structure-icon-registry.js";
import { StructureIcon } from "@web/shared/ui/components/architecture/structure-icon.js";

import type { ReactElement } from "react";

function WorkspaceStructureIcon({ node }: { node: Parameters<typeof structureIconTarget>[0] }): ReactElement {
  const target = structureIconTarget(node);
  return <StructureIcon name={structureIconName(target)} target={target} size={19} className="structure-icon" />;
}

export { WorkspaceStructureIcon as StructureIcon };
