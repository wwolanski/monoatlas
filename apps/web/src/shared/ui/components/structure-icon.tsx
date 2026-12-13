import { structureIconName, structureIconTarget } from "@web/shared/ui/architecture/model/structure-icon-registry.js";
import { StructureIcon as Artwork } from "@web/shared/ui/components/architecture/structure-icon.js";

import type { ReactElement } from "react";

export function StructureIcon({ node }: { node: Parameters<typeof structureIconTarget>[0] }): ReactElement {
  const target = structureIconTarget(node);
  return <Artwork name={structureIconName(target)} kind={target.kind} size={19} className="structure-icon" />;
}
